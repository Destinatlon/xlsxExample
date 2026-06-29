import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';

import { BulkUpdatesService } from './bulk-updates.service';

const XLSX_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream', // some clients send this for .xlsx
];

@Controller('products/bulk-update')
export class BulkUpdatesController {
  // The controller is intentionally thin: it deals only with HTTP concerns —
  // receiving the multipart upload and shaping the response. All parsing,
  // validation, persistence and messaging live in the service so they can be
  // tested and reused without an HTTP context.
  constructor(private readonly bulkUpdatesService: BulkUpdatesService) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      // Keep the upload in memory — we parse the buffer immediately and never
      // need it on disk. A real deployment would also cap this via a limit.
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async upload(@UploadedFile() file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('No file uploaded under field "file"');
    }
    if (!XLSX_MIME_TYPES.includes(file.mimetype)) {
      throw new BadRequestException(
        `Unsupported file type "${file.mimetype}"; expected an .xlsx file`,
      );
    }

    const job = await this.bulkUpdatesService.createJob(file);

    // 202-style semantics: the rows are accepted and queued. We hand back the
    // jobId so the client can poll the status endpoint.
    return {
      jobId: job.id,
      status: job.status,
      totalRows: job.totalRows,
    };
  }

  @Get(':jobId')
  async getStatus(@Param('jobId', new ParseUUIDPipe()) jobId: string) {
    const job = await this.bulkUpdatesService.getJob(jobId);
    return {
      jobId: job.id,
      status: job.status,
      totalRows: job.totalRows,
      successRows: job.successRows,
      failedRows: job.failedRows,
    };
  }
}
