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
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';

import { BulkUpdatesService } from './bulk-updates.service';
import {
  JobStatusResponseDto,
  UploadResponseDto,
} from './dto/job-response.dto';
import { UploadQueryDto } from './dto/upload-query.dto';
import { FileUploadExceptionFilter } from './filters/file-upload-exception.filter';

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

@ApiTags('products/bulk-update')
@Controller('products/bulk-update')
export class BulkUpdatesController {
  // The controller is intentionally thin: it deals only with HTTP concerns —
  // receiving the multipart upload and shaping the response. All parsing,
  // validation, persistence and messaging live in the service so they can be
  // tested and reused without an HTTP context.
  constructor(private readonly bulkUpdatesService: BulkUpdatesService) {}

  @Post()
  @ApiOperation({
    summary: 'Upload an XLSX file to bulk-update products',
    description:
      'Parses and validates every row synchronously, then queues valid rows for ' +
      'async processing. Returns a jobId to poll. Use ?mode=upsert to create ' +
      'unknown SKUs instead of failing them.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'The .xlsx file (max 10 MB, exactly one file).',
        },
      },
    },
  })
  @ApiCreatedResponse({
    description: 'File accepted; rows queued for processing.',
    type: UploadResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'No file, wrong file type/size, too many files, an invalid mode, or an empty/unparseable sheet.',
  })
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
    // Validated by the global ValidationPipe via UploadQueryDto.
    @Query() query: UploadQueryDto,
  ) {
    // file type/size/count are already enforced by the interceptor above; here we
    // only need to guard the case where no file was sent at all.
    if (!file) {
      throw new BadRequestException('No file uploaded under field "file"');
    }

    const job = await this.bulkUpdatesService.createJob(file, query.mode);

    // 202-style semantics: the rows are accepted and queued. We hand back the
    // jobId so the client can poll the status endpoint.
    return {
      jobId: job.id,
      status: job.status,
      mode: job.mode,
      totalRows: job.totalRows,
    };
  }

  @Get(':jobId')
  @ApiOperation({
    summary: 'Get the status and progress of a bulk-update job',
  })
  @ApiParam({
    name: 'jobId',
    format: 'uuid',
    description: 'The jobId returned by the upload endpoint.',
  })
  @ApiOkResponse({ type: JobStatusResponseDto })
  @ApiBadRequestResponse({ description: 'jobId is not a valid UUID.' })
  @ApiNotFoundResponse({ description: 'No job exists with that id.' })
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
