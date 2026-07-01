import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum } from 'class-validator';

import { BulkUpdateMode } from '../types/bulk-update.types';

/**
 * Query params for the upload endpoint. Validated by the global ValidationPipe,
 * so `mode` is checked the same declarative way as the row DTO — no hand-rolled
 * parsing in the controller.
 *
 * The @Transform normalises case (so `?mode=upsert` works) and supplies the
 * default when the param is absent; @IsEnum then rejects anything else with a
 * clear 400.
 */
export class UploadQueryDto {
  @ApiPropertyOptional({
    enum: BulkUpdateMode,
    default: BulkUpdateMode.UPDATE,
    description:
      'update (default): unknown SKUs fail. upsert: unknown SKUs are created. Case-insensitive.',
  })
  @Transform(({ value }) =>
    value === undefined ? BulkUpdateMode.UPDATE : String(value).toUpperCase(),
  )
  @IsEnum(BulkUpdateMode, { message: 'mode must be one of: update, upsert' })
  mode: BulkUpdateMode = BulkUpdateMode.UPDATE;
}
