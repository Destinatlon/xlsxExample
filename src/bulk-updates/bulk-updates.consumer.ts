import { Controller, Logger } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';

import { ProductsService } from '../products/products.service';
import { BulkUpdatesService } from './bulk-updates.service';
import {
  BULK_UPDATE_ROW_TOPIC,
  BulkUpdateRowMessage,
  RowStatus,
} from './types/bulk-update.types';

@Controller()
export class BulkUpdatesConsumer {
  private readonly logger = new Logger(BulkUpdatesConsumer.name);

  // The consumer is deliberately thin. It owns the *orchestration* of a row —
  // idempotency, error capture, status refresh — but the actual product write
  // is delegated to ProductsService (which owns the transaction) and the
  // bookkeeping is delegated to BulkUpdatesService. Nothing here knows SQL.
  constructor(
    private readonly bulkUpdatesService: BulkUpdatesService,
    private readonly productsService: ProductsService,
  ) {}

  @EventPattern(BULK_UPDATE_ROW_TOPIC)
  async handleRow(@Payload() message: BulkUpdateRowMessage): Promise<void> {
    const { rowId, sku, rowNumber } = message;

    const row = await this.bulkUpdatesService.findRow(rowId);
    if (!row) {
      // The row record should always exist (we create it before publishing).
      // If it doesn't, log and drop — there's nothing to update or record.
      this.logger.warn(`Row ${rowId} not found; dropping message`);
      return;
    }

    // Idempotency guard. Kafka gives us at-least-once delivery, so the same row
    // can be redelivered after a rebalance or a consumer crash between the DB
    // write and the offset commit. If we've already reached a terminal state
    // for this row, skip — reprocessing a SUCCESS would re-apply a stale write,
    // and reprocessing a FAILED would just churn.
    if (row.status === RowStatus.SUCCESS || row.status === RowStatus.FAILED) {
      this.logger.debug(
        `Row ${rowId} already ${row.status}; skipping (idempotent)`,
      );
      return;
    }

    try {
      await this.productsService.applyBySku(
        {
          sku,
          name: message.name,
          price: message.price,
          quantity: message.quantity,
          unit: message.unit,
        },
        message.mode,
      );
      await this.bulkUpdatesService.markRowSuccess(rowId);
    } catch (error) {
      // One bad row must never break the file. We catch, record a meaningful
      // per-row error, and let the rest of the rows continue. We do NOT rethrow,
      // because rethrowing would prevent the offset commit and Kafka would
      // redeliver this same poison row forever (a real DLQ is noted as out of
      // scope in the README).
      const reason =
        error instanceof Error ? error.message : 'Unknown error during update';
      this.logger.warn(`Row ${rowId} (sku=${sku}, #${rowNumber}) failed: ${reason}`);
      await this.bulkUpdatesService.markRowFailed(rowId, reason);
    } finally {
      // Refresh the aggregate after every row so the status endpoint reflects
      // progress in real time and flips to a terminal status on the last row.
      await this.bulkUpdatesService.refreshJobStatus(message.jobId);
    }
  }
}
