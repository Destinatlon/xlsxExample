/**
 * Shared enums and message contracts for the bulk-update feature.
 *
 * Kept in one place so the HTTP layer, the persistence models and the Kafka
 * consumer all agree on the exact same string values — these strings end up in
 * the DB and on the wire, so a single source of truth avoids drift between them.
 */

export enum JobStatus {
  // Rows are still being processed by the consumer.
  PROCESSING = 'PROCESSING',
  // Every row succeeded.
  COMPLETED = 'COMPLETED',
  // Job finished, but at least one row failed. Distinct from COMPLETED so an
  // operator can tell at a glance that the file needs a second look.
  COMPLETED_WITH_ERRORS = 'COMPLETED_WITH_ERRORS',
}

export enum BulkUpdateMode {
  // Only update products that already exist; an unknown SKU fails the row.
  UPDATE = 'UPDATE',
  // Update if the SKU exists, otherwise create it. Lets a file seed new products.
  UPSERT = 'UPSERT',
}

export enum RowStatus {
  // Accepted by sync validation, published to Kafka, awaiting the consumer.
  PENDING = 'PENDING',
  // Product was updated successfully.
  SUCCESS = 'SUCCESS',
  // Either failed sync validation or failed during the DB update.
  FAILED = 'FAILED',
}

/**
 * Kafka topic name. Centralised so the producer and the @EventPattern consumer
 * can never disagree on the topic string.
 */
export const BULK_UPDATE_ROW_TOPIC = 'products.bulk-update.row';

/**
 * Injection token for the Kafka ClientProxy. Using a const token (rather than a
 * magic string scattered around) keeps the @Inject() calls type-safe-ish.
 */
export const KAFKA_CLIENT = 'KAFKA_CLIENT';

/**
 * The message we publish per valid row. We deliberately send the already-parsed
 * and validated values plus the identifiers the consumer needs to record its
 * result — the consumer should never have to re-parse the spreadsheet.
 */
export interface BulkUpdateRowMessage {
  jobId: string;
  rowId: string;
  rowNumber: number;
  // Carried per-message so the consumer is self-contained and doesn't have to
  // load the job just to learn whether to upsert.
  mode: BulkUpdateMode;
  sku: string;
  name: string;
  price: number;
  quantity: number;
  unit: string;
}
