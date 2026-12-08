import { Catch, Logger } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';

@Catch(QueryFailedError)
export class DatabaseErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(DatabaseErrorFilter.name);

  constructor(private readonly adapter: HttpAdapterHost) {}

  catch(error: QueryFailedError, host: ArgumentsHost): void {
    const code = (error.driverError as { code?: string }).code;
    const retryable = ['40001', '40P01', '55P03', '57014'].includes(code ?? '');
    const statusCode = retryable ? 409 : 500;

    if (!retryable) this.logger.error(error.message);

    this.adapter.httpAdapter.reply(
      host.switchToHttp().getResponse(),
      {
        statusCode,
        error: retryable ? 'Conflict' : 'Internal Server Error',
        message: retryable
          ? 'Дані зараз змінюються іншим запитом. Оновіть їх і повторіть дію.'
          : 'Внутрішня помилка сервера.',
      },
      statusCode,
    );
  }
}
