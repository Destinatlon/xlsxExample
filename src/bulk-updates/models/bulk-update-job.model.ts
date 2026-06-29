import {
  Column,
  DataType,
  Default,
  HasMany,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';

import { JobStatus } from '../types/bulk-update.types';
import { BulkUpdateRow } from './bulk-update-row.model';

@Table({ tableName: 'bulk_update_jobs', timestamps: true })
export class BulkUpdateJob extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  id: string;

  @Default(JobStatus.PROCESSING)
  @Column({
    type: DataType.ENUM(...Object.values(JobStatus)),
    allowNull: false,
  })
  status: JobStatus;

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
