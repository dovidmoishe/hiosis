import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  Injectable,
  Logger,
  ValidationPipe,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { raw } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { appConfig } from '../../lib/config';

export type PlatformRequest = Request & { requestId: string };

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host.switchToHttp().getRequest<PlatformRequest>();
    const parserType =
      error && typeof error === 'object' && 'type' in error
        ? error.type
        : undefined;
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : parserType === 'entity.too.large'
          ? 413
          : parserType === 'entity.parse.failed'
            ? 400
            : 500;
    const body = error instanceof HttpException ? error.getResponse() : null;
    const details =
      body && typeof body === 'object' && 'message' in body
        ? body.message
        : undefined;
    response.status(status).json({
      error: {
        code: `HTTP_${status}`,
        message:
          status >= 500
            ? 'The service could not complete this request'
            : typeof details === 'string' || Array.isArray(details)
              ? details
              : 'Request rejected',
        requestId: request.requestId ?? randomUUID(),
        timestamp: new Date().toISOString(),
      },
    });
  }
}

export function configureHttp(app: INestApplication): void {
  const config = appConfig();
  const logger = new Logger('HTTP');
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allowed?: boolean) => void,
    ) => {
      callback(null, origin === config.webOrigin);
    },
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'X-Request-Id',
    ],
    exposedHeaders: ['X-Request-Id'],
  });
  app.use(
    (request: PlatformRequest, response: Response, next: NextFunction) => {
      // Never trust arbitrary client IDs or log headers, query strings, bodies, or secrets.
      const supplied = request.header('x-request-id');
      request.requestId =
        supplied && /^[a-zA-Z0-9_-]{8,80}$/.test(supplied)
          ? supplied
          : randomUUID();
      response.setHeader('x-request-id', request.requestId);
      response.setHeader('x-content-type-options', 'nosniff');
      response.setHeader('cache-control', 'no-store');
      const started = Date.now();
      response.on('finish', () =>
        logger.log(
          JSON.stringify({
            requestId: request.requestId,
            method: request.method,
            status: response.statusCode,
            elapsedMs: Date.now() - started,
          }),
        ),
      );
      next();
    },
  );
  app.use(
    '/api/v1/broadcast/webhook',
    raw({
      type: ['application/webhook+json', 'application/json'],
      limit: '64kb',
    }),
  );
  app.use(
    '/api/v1/media',
    raw({ type: ['image/png', 'image/jpeg', 'application/pdf'], limit: '5mb' }),
  );
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      validationError: { target: false, value: false },
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();
}

@Injectable()
export class PaginationPipe {
  transform(value: Record<string, unknown>) {
    const { limit = '20', offset = '0', ...extra } = value;
    if (
      Object.keys(extra).length ||
      typeof limit !== 'string' ||
      !/^\d+$/.test(limit) ||
      typeof offset !== 'string' ||
      !/^\d+$/.test(offset)
    )
      throw new BadRequestException('Invalid pagination');
    const parsed = { limit: Number(limit), offset: Number(offset) };
    if (
      parsed.limit < 1 ||
      parsed.limit > 100 ||
      !Number.isSafeInteger(parsed.offset) ||
      parsed.offset > 1_000_000
    )
      throw new BadRequestException('Pagination is outside permitted bounds');
    return parsed;
  }
}
