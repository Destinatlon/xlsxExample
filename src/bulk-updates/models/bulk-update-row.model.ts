import {
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

import { RowStatus } from '../types/bulk-update.types';
import { BulkUpdateJob } from './bulk-update-job.model';

@Table({ tableName: 'bulk_update_rows', timestamps: true })
export class BulkUpdateRow extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  id: string;

  @ForeignKey(() => BulkUpdateJob)
  @Column({ type: DataType.UUID, allowNull: false })
  jobId: string;

  // 1-based position in the file. Stored so error messages can point the admin
  // at the exact spreadsheet row that failed.
  @Column({ type: DataType.INTEGER, allowNull: false })
  rowNumber: number;

  // Nullable: a row can fail sync validation before we ever resolve a SKU
  // (e.g. the sku cell was blank).
  @Column({ type: DataType.STRING, allowNull: true })
  sku: string | null;

  @Default(RowStatus.PENDING)
  @Column({
    type: DataType.ENUM(...Object.values(RowStatus)),
    allowNull: false,
  })
  status: RowStatus;

  // Human-readable reason this row failed. Null while pending or on success.
  @Column({ type: DataType.TEXT, allowNull: true })
  error: string | null;

  @BelongsTo(() => BulkUpdateJob)
  job: BulkUpdateJob;
}
