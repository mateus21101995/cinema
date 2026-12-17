import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

/** Erro de regra de negócio, no formato `{ code, message, details }` (cap. 9). */
export class BusinessError extends HttpException {
  constructor(
    readonly code: string,
    message: string,
    status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
    readonly details: Record<string, unknown> = {},
  ) {
    super({ code, message, details }, status);
  }
}

export const notFound = (what: string) =>
  new BusinessError('NOT_FOUND', `${what} não encontrado.`, HttpStatus.NOT_FOUND);

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof BusinessError) {
      res.status(error.getStatus()).json(error.getResponse());
      return;
    }
    if (error instanceof HttpException) {
      const body = error.getResponse();
      const raw = typeof body === 'object' ? (body as { message?: unknown }).message : body;
      const status = error.getStatus();
      res.status(status).json({
        code: status === 400 ? 'VALIDATION_ERROR' : `HTTP_${status}`,
        message: status === 400 ? 'Dados inválidos.' : error.message,
        details: Array.isArray(raw) ? { errors: raw } : {},
      });
      return;
    }
    this.logger.error(error instanceof Error ? error.stack : error);
    res.status(500).json({
      code: 'INTERNAL_ERROR',
      message: 'Ocorreu um erro. Tenta novamente.',
      details: {},
    });
  }
}
