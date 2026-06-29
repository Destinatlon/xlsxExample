import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { BulkUpdatesService } from './bulk-updates.service';
import { FileUploadExceptionFilter } from './filters/file-upload-exception.filter';
import { BulkUpdateMode } from './types/bulk-update.types';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

// .xlsx is a zip container; clients label it inconsistently, so we accept the
// canonical type plus the generic ones browsers/curl fall back to.
const XLSX_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream',
];

// Accept exactly one .xlsx. We require BOTH a .xlsx extension AND a known
// spreadsheet MIME type: the extension check rejects e.g. a .csv mislabelled as
// octet-stream, while the MIME check rejects a renamed binary. Throwing a
// BadRequestException (an HttpException) means Nest passes our message straight
// through instead of substituting a generic multer one.
const xlsxFileFilter = (
  _req: unknown,
  file: Express.Multer.File,
  cb: (error: Error | null, acceptFile: boolean) => void,
): void => {
  const hasXlsxExtension = /\.xlsx$/i.test(file.originalname);
  const hasXlsxMime = XLSX_MIME_TYPES.includes(file.mimetype);
  if (hasXlsxExtension && hasXlsxMime) {
    cb(null, true);
    return;
  }
  cb(
    new BadRequestException(
      `Only .xlsx files are accepted (received "${file.originalname}", type "${file.mimetype}")`,
    ),
    false,
  );
};

@Controller('products/bulk-update')
export class BulkUpdatesController {
  // The controller is intentionally thin: it deals only with HTTP concerns —
  // receiving the multipart upload and shaping the response. All parsing,
  // validation, persistence and messaging live in the service so they can be
  // tested and reused without an HTTP context.
  constructor(private readonly bulkUpdatesService: BulkUpdatesService) {}

  @Post()
  // Translates multer's limit errors (too many files, too large) into clear
  // messages; leaves our own validation errors untouched.
  @UseFilters(FileUploadExceptionFilter)
  @UseInterceptors(
    FileInterceptor('file', {
      // Keep the upload in memory — we parse the buffer immediately and never
      // need it on disk.
      // files: 1 makes a second file a hard 400 rather than silently ignored,
      // so "exactly one file" is enforced at the transport layer.
      limits: { files: 1, fileSize: MAX_FILE_SIZE },
      fileFilter: xlsxFileFilter,
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File,
    // ?mode=upsert to also create unknown SKUs; defaults to update-only.
    @Query('mode') modeParam?: string,
  ) {
    // file type/size/count are already enforced by the interceptor above; here we
    // only need to guard the case where no file was sent at all.
    if (!file) {
      throw new BadRequestException('No file uploaded under field "file"');
    }

    const mode = this.parseMode(modeParam);
    const job = await this.bulkUpdatesService.createJob(file, mode);

    // 202-style semantics: the rows are accepted and queued. We hand back the
    // jobId so the client can poll the status endpoint.
    return {
      jobId: job.id,
      status: job.status,
      mode: job.mode,
      totalRows: job.totalRows,
    };
  }

  // Normalise the query param into the enum, rejecting anything unexpected so a
  // typo (?mode=upsrt) fails loudly instead of silently defaulting.
  private parseMode(raw?: string): BulkUpdateMode {
    if (raw === undefined) {
      return BulkUpdateMode.UPDATE;
    }
    const normalized = raw.toUpperCase();
    if (
      normalized !== BulkUpdateMode.UPDATE &&
      normalized !== BulkUpdateMode.UPSERT
    ) {
      throw new BadRequestException(
        `Invalid mode "${raw}"; expected "update" or "upsert"`,
      );
    }
    return normalized as BulkUpdateMode;
  }

  @Get(':jobId')
  async getStatus(@Param('jobId', new ParseUUIDPipe()) jobId: string) {
    const job = await this.bulkUpdatesService.getJob(jobId);
    return {
      jobId: job.id,
      status: job.status,
      mode: job.mode,
      totalRows: job.totalRows,
      successRows: job.successRows,
      failedRows: job.failedRows,
    };
  }
}
