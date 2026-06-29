import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsString,
  Min,
} from 'class-validator';

/**
 * Validation contract for a single spreadsheet row.
 *
 * We validate each row through the same class-validator pipeline the rest of the
 * app uses for request bodies, rather than hand-rolling `if` checks. That keeps
 * the rules declarative and easy to extend, and it gives us structured,
 * per-field error messages we can persist against the failed row.
 *
 * @Type(() => Number) is important: values coming out of the XLSX parser may be
 * strings (e.g. a cell formatted as text), so we coerce before the numeric
 * validators run.
 */
export class BulkUpdateRowDto {
  @IsString()
  @IsNotEmpty({ message: 'sku is required' })
  sku: string;

  @IsString()
  @IsNotEmpty({ message: 'name is required' })
  name: string;

  @Type(() => Number)
  @IsNumber({}, { message: 'price must be a number' })
  @Min(0, { message: 'price must be >= 0' })
  price: number;

  @Type(() => Number)
  @IsInt({ message: 'quantity must be an integer' })
  @Min(0, { message: 'quantity must be >= 0' })
  quantity: number;

  @IsString()
  @IsNotEmpty({ message: 'unit is required' })
  unit: string;
}
