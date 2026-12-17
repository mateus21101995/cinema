import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { appUrl, requireSecret } from './common/env.js';
import { UPLOAD_PREFIX, uploadDir } from './admin/catalog/uploads.js';
import { ErrorFilter } from './common/errors.js';

/** Configuração HTTP comum ao servidor e aos testes. */
export function setupApp(app: NestExpressApplication) {
  requireSecret('TICKET_SIGNING_SECRET');
  requireSecret('JWT_SECRET');
  requireSecret('JWT_REFRESH_SECRET');
  const https = appUrl().startsWith('https');
  app.set('trust proxy', 1); // o nginx define X-Forwarded-For
  app.use(
    helmet({
      hsts: https,
      contentSecurityPolicy: {
        directives: {
          'script-src': ["'self'", "'unsafe-inline'"], // Swagger
          'upgrade-insecure-requests': https ? [] : null,
        },
      },
    }),
  );
  // Imagens enviadas no backoffice. Nomes aleatórios e nunca reescritos: cache longa.
  app.useStaticAssets(uploadDir(), { prefix: `${UPLOAD_PREFIX}/`, index: false, maxAge: '365d', immutable: true });
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  return app;
}
