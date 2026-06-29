import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  PayloadTooLargeException,
} from '@nestjs/common';

/**
 * Multer reports upload-limit violations with terse messages ("Unexpected
 * field", "File too large"). Nest's built-in handling already maps them to the
 * right HTTP status (400 / 413) — see @nestjs/platform-express transformException —
 * but the wording leaks multer internals and doesn't tell the caller what we
 * actually expect. This filter rewrites those specific messages into something
 * actionable, and passes every other error through untouched (so our own
 * BadRequestExceptions — bad mode, wrong file type — keep their messages).
 */
@Catch(BadRequestException, PayloadTooLargeException)
export class FileUploadExceptionFilter implements ExceptionFilter {
  private static readonly REMAP: Record<string, string> = {
    'Unexpected field':
      'Exactly one file must be uploaded, under the field name "file"',
    'Too many files':
      'Exactly one file must be uploaded, under the field name "file"',
    'File too large': 'File exceeds the maximum allowed size of 10 MB',
  };

  catch(exception: HttpException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse();
    const status = exception.getStatus();
    const message =
      FileUploadExceptionFilter.REMAP[exception.message] ?? exception.message;

    response.status(status).json({
      statusCode: status,
      error: status === 413 ? 'Payload Too Large' : 'Bad Request',
      message,
    });
  }
}
