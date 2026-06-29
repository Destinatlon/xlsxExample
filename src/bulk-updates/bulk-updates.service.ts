import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ClientKafka } from '@nestjs/microservices';
import { InjectModel } from '@nestjs/sequelize';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { lastValueFrom } from 'rxjs';
import * as XLSX from 'xlsx';

import { BulkUpdateRowDto } from './dto/bulk-update-row.dto';
import { BulkUpdateJob } from './models/bulk-update-job.model';
import { BulkUpdateRow } from './models/bulk-update-row.model';
import {
  BULK_UPDATE_ROW_TOPIC,
  BulkUpdateMode,
  BulkUpdateRowMessage,
  JobStatus,
  KAFKA_CLIENT,
  RowStatus,
} from './types/bulk-update.types';

// The columns we expect in the sheet, in no particular order — we read by
// header name so the admin can reorder columns without breaking the import.
const EXPECTED_COLUMNS = ['sku', 'name', 'price', 'quantity', 'unit'] as const;

// The sheet has a single header row. We report 1-based row numbers that line up
// with what the admin sees in Excel, so a data row's number is its 0-based array
// index + this offset (1 for the header + 1 to make it 1-based).
const HEADER_ROWS = 1;
const FIRST_DATA_ROW = HEADER_ROWS + 1;

// How many rows we insert / publish per round-trip. Bounds DB and Kafka-producer
// load (and memory) so a 50k-row file doesn't become one giant INSERT or a
// 50k-wide Promise.all — we stream through it in fixed-size chunks instead.
const BATCH_SIZE = 500;

interface ParsedRow {
  rowNumber: number;
  raw: Record<string, unknown>;
}

@Injectable()
export class BulkUpdatesService {
  private readonly logger = new Logger(BulkUpdatesService.name);

  constructor(
    @InjectModel(BulkUpdateJob)
    private readonly jobModel: typeof BulkUpdateJob,
    @InjectModel(BulkUpdateRow)
    private readonly rowModel: typeof BulkUpdateRow,
    @Inject(KAFKA_CLIENT) private readonly kafka: ClientKafka,
  ) {}

  /**
   * Entry point for an uploaded file.
   *
   * The design choice here is the heart of the feature: we validate *synchronously*
   * and process *asynchronously*.
   *  - Validation is cheap and the admin wants immediate feedback on a malformed
   *    file, so it happens in the request and bad rows are marked FAILED on the spot —
   *    no need to round-trip through Kafka just to reject a blank price.
   *  - The actual product writes are I/O-bound and potentially thousands of rows,
   *    so we hand each valid row to Kafka and return the jobId immediately. The HTTP
   *    request stays fast and the work is processed by consumers that can scale and
   *    retry independently of the web tier.
   */
  async createJob(
    file: Express.Multer.File,
    mode: BulkUpdateMode = BulkUpdateMode.UPDATE,
  ): Promise<BulkUpdateJob> {
    const fileName = file.originalname;

    // Reject a re-upload of the same file while a prior job for it is still
    // in flight. Re-running a file that's mid-processing would double-apply its
    // rows and race the two jobs against each other on the same SKUs. Once the
    // earlier job reaches a terminal status, the same file may be uploaded again.
    // NOTE: this check-then-create has a small race window under simultaneous
    // uploads; a partial unique index on (fileName) WHERE status = 'PROCESSING'
    // would close it at the DB level — deliberately omitted in this sample.
    const inFlight = await this.jobModel.findOne({
      where: { fileName, status: JobStatus.PROCESSING },
    });
    if (inFlight) {
      throw new ConflictException(
        `A job for "${fileName}" is already processing (jobId: ${inFlight.id})`,
      );
    }

    const parsedRows = this.parseWorkbook(file);

    const job = await this.jobModel.create({
      fileName,
      status: JobStatus.PROCESSING,
      mode,
      totalRows: parsedRows.length,
      successRows: 0,
      failedRows: 0,
    });

    // 1. Validate every row in memory first (cheap, no I/O) and split into
    //    rejected rows and accepted rows. Doing the split up front lets us write
    //    each group with batched bulk inserts instead of a row-at-a-time loop.
    const invalidRows: Array<{
      rowNumber: number;
      sku: string | null;
      error: string;
    }> = [];
    const validRows: Array<{ rowNumber: number; dto: BulkUpdateRowDto }> = [];

    for (const { rowNumber, raw } of parsedRows) {
      const dto = plainToInstance(BulkUpdateRowDto, raw);
      const errors = await validate(dto);

      if (errors.length > 0) {
        const message = errors
          .flatMap((e) => Object.values(e.constraints ?? {}))
          .join('; ');
        invalidRows.push({
          rowNumber,
          sku: typeof raw.sku === 'string' ? raw.sku : null,
          error: message || 'Row failed validation',
        });
      } else {
        validRows.push({ rowNumber, dto });
      }
    }

    // 2. Persist invalid rows as FAILED in batches. They never reach Kafka, so a
    //    typo in the spreadsheet costs us nothing downstream.
    for (const batch of this.chunk(invalidRows, BATCH_SIZE)) {
      await this.rowModel.bulkCreate(
        batch.map((r) => ({
          jobId: job.id,
          rowNumber: r.rowNumber,
          sku: r.sku,
          status: RowStatus.FAILED,
          error: r.error,
        })),
      );
    }

    // 3. Persist valid rows as PENDING and publish them — one batch at a time.
    //    We insert and emit per chunk (rather than building the whole message
    //    list and firing one giant Promise.all) so DB and producer load stay
    //    bounded regardless of file size. bulkCreate returns the rows in input
    //    order with their generated ids, which we need on the Kafka message.
    for (const batch of this.chunk(validRows, BATCH_SIZE)) {
      const created = await this.rowModel.bulkCreate(
        batch.map((r) => ({
          jobId: job.id,
          rowNumber: r.rowNumber,
          sku: r.dto.sku,
          status: RowStatus.PENDING,
        })),
      );

      const messages: BulkUpdateRowMessage[] = created.map((row, i) => ({
        jobId: job.id,
        rowId: row.id,
        rowNumber: batch[i].rowNumber,
        mode,
        sku: batch[i].dto.sku,
        name: batch[i].dto.name,
        price: batch[i].dto.price,
        quantity: batch[i].dto.quantity,
        unit: batch[i].dto.unit,
      }));

      await this.publishRows(messages);
    }

    // Recompute up front: if every row failed validation there is nothing for the
    // consumer to do, so the job is already in its terminal state.
    await this.refreshJobStatus(job.id);

    return this.getJob(job.id);
  }

  // Split an array into fixed-size chunks. Small local helper so the batching
  // intent reads clearly at the call sites above.
  private chunk<T>(items: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      chunks.push(items.slice(i, i + size));
    }
    return chunks;
  }

  /**
   * Parse the uploaded buffer into raw row objects keyed by header name.
   * Throws BadRequestException (→ HTTP 400) for anything structurally wrong with
   * the file, since that's a client error, not a server fault.
   */
  private parseWorkbook(file: Express.Multer.File): ParsedRow[] {
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(file.buffer, { type: 'buffer' });
    } catch {
      throw new BadRequestException('Uploaded file is not a valid XLSX workbook');
    }

    const sheetName = workbook.SheetNames[0];
    if (!sheetName) {
      throw new BadRequestException('Workbook contains no sheets');
    }

    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: null,
      raw: true,
    });

    if (rows.length === 0) {
      throw new BadRequestException('Sheet contains no data rows');
    }

    const headers = Object.keys(rows[0]).map((h) => h.trim().toLowerCase());
    const missing = EXPECTED_COLUMNS.filter((c) => !headers.includes(c));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Missing required column(s): ${missing.join(', ')}`,
      );
    }

    return rows.map((raw, index) => ({
      rowNumber: index + FIRST_DATA_ROW,
      raw: this.normalizeKeys(raw),
    }));
  }

  private normalizeKeys(raw: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      out[key.trim().toLowerCase()] = value;
    }
    return out;
  }

  private async publishRows(messages: BulkUpdateRowMessage[]): Promise<void> {
    // We key each message by SKU so all updates for the same product land on the
    // same partition and are therefore processed in order — important since two
    // rows touching one SKU must not be reordered.
    await Promise.all(
      messages.map((message) =>
        lastValueFrom(
          this.kafka.emit(BULK_UPDATE_ROW_TOPIC, {
            key: message.sku,
            value: message,
          }),
        ),
      ),
    );
  }

  // --- Methods the consumer delegates to -----------------------------------

  findRow(rowId: string): Promise<BulkUpdateRow | null> {
    return this.rowModel.findByPk(rowId);
  }

  async markRowSuccess(rowId: string): Promise<void> {
    await this.rowModel.update(
      { status: RowStatus.SUCCESS, error: null },
      { where: { id: rowId } },
    );
  }

  async markRowFailed(rowId: string, error: string): Promise<void> {
    await this.rowModel.update(
      { status: RowStatus.FAILED, error },
      { where: { id: rowId } },
    );
  }

  /**
   * Recompute the job's aggregate counters and status from the row table.
   *
   * We recompute from source-of-truth counts rather than incrementing a counter
   * per row. Counters are tempting but fragile under Kafka's at-least-once
   * delivery — a redelivered row could double-increment. A recompute is naturally
   * idempotent: running it twice yields the same numbers.
   */
  async refreshJobStatus(jobId: string): Promise<void> {
    const job = await this.jobModel.findByPk(jobId);
    if (!job) return;

    const [successRows, failedRows] = await Promise.all([
      this.rowModel.count({ where: { jobId, status: RowStatus.SUCCESS } }),
      this.rowModel.count({ where: { jobId, status: RowStatus.FAILED } }),
    ]);

    const processed = successRows + failedRows;
    let status = JobStatus.PROCESSING;
    if (processed >= job.totalRows) {
      status =
        failedRows > 0
          ? JobStatus.COMPLETED_WITH_ERRORS
          : JobStatus.COMPLETED;
    }

    await job.update({ successRows, failedRows, status });
  }

  // --- Read model for the status endpoint ----------------------------------

  async getJob(jobId: string): Promise<BulkUpdateJob> {
    const job = await this.jobModel.findByPk(jobId);
    if (!job) {
      throw new NotFoundException(`Bulk update job "${jobId}" not found`);
    }
    return job;
  }
}
