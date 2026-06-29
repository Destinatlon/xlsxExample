import {
  Column,
  DataType,
  Default,
  HasMany,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

import { BulkUpdateMode, JobStatus } from '../types/bulk-update.types';
import { BulkUpdateRow } from './bulk-update-row.model';

@Table({ tableName: 'bulk_update_jobs', timestamps: true })
export class BulkUpdateJob extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  id: string;

  // Original upload filename. Used to reject a re-upload of the same file while
  // a prior job for it is still in flight (see BulkUpdatesService.createJob).
  @Column({ type: DataType.STRING, allowNull: false })
  fileName: string;

  @Default(JobStatus.PROCESSING)
  @Column({
    type: DataType.ENUM(...Object.values(JobStatus)),
    allowNull: false,
  })
  status: JobStatus;

  // How this file was processed. Persisted so the job is self-describing after
  // the fact ("did this run create products or only update them?").
  @Default(BulkUpdateMode.UPDATE)
  @Column({
    type: DataType.ENUM(...Object.values(BulkUpdateMode)),
    allowNull: false,
  })
  mode: BulkUpdateMode;

  // Denormalised counters. We keep them on the job row and refresh them after
  // every processed row so the status endpoint is a single cheap read rather
  // than an aggregate COUNT over potentially thousands of row records.
  @Default(0)
  @Column({ type: DataType.INTEGER, allowNull: false })
  totalRows: number;

  @Default(0)
  @Column({ type: DataType.INTEGER, allowNull: false })
  successRows: number;

  @Default(0)
  @Column({ type: DataType.INTEGER, allowNull: false })
  failedRows: number;

  @HasMany(() => BulkUpdateRow)
  rows: BulkUpdateRow[];
}
