import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { ObserveInstrument } from './observe.js';
import { setupApp } from './setup.js';

const app = setupApp(
  await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, instrument: ObserveInstrument }),
);
const document = SwaggerModule.createDocument(
  app,
  new DocumentBuilder().setTitle('Cinema').setVersion('1.0').addBearerAuth().build(),
);
SwaggerModule.setup('api/docs', app, document);
await app.listen(process.env.PORT ?? 4000);
