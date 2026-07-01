import { ApiProperty } from '@nestjs/swagger';

import {
  BulkUpdateMode,
  JobStatus,
} from '../types/bulk-update.types';

/**
 * Shape returned by POST /products/bulk-update. The rows are accepted and
 * queued; the caller polls the status endpoint with `jobId`.
 */
export class UploadResponseDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Identifier to poll the job status with.',
    example: 'c1a0f5b2-9d3e-4a7c-8b1f-2e6d4c8a1f90',
  })
  jobId: string;

  @ApiProperty({
    enum: JobStatus,
    description: 'Always PROCESSING immediately after upload.',
    example: JobStatus.PROCESSING,
  })
  status: JobStatus;

  @ApiProperty({ enum: BulkUpdateMode, example: BulkUpdateMode.UPDATE })
  mode: BulkUpdateMode;

  @ApiProperty({
    description: 'Number of rows parsed from the sheet (valid + invalid).',
    example: 25,
  })
  totalRows: number;
}

/**
 * Shape returned by GET /products/bulk-update/:jobId — the aggregate progress,
 * recomputed from the rows table each time the consumer processes a row.
 */
export class JobStatusResponseDto extends UploadResponseDto {
  @ApiProperty({
    enum: JobStatus,
    description:
      'PROCESSING while rows are in flight; COMPLETED or COMPLETED_WITH_ERRORS once done.',
    example: JobStatus.COMPLETED_WITH_ERRORS,
  })
  status: JobStatus;

  @ApiProperty({ description: 'Rows applied successfully.', example: 23 })
  successRows: number;

  @ApiProperty({
    description: 'Rows that failed validation or the DB write.',
    example: 2,
  })
  failedRows: number;
}
