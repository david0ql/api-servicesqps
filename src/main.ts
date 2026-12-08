process.env.TZ = 'America/New_York';

import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ClassSerializerInterceptor, ValidationPipe } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import * as express from 'express';
import moment from 'moment-timezone';

import { AppModule } from './app.module';

import envVars from './config/env';
import { AccessCodesInterceptor } from './api/services/access-codes.interceptor';

moment.tz.setDefault('America/New_York');

async function bootstrap() {
  // rawBody: el webhook de TextBee verifica la firma HMAC sobre el body crudo.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Firmas dibujadas (PNG en data URL, hasta ~500KB) y HTML de documentos legales.
  app.useBodyParser('json', { limit: '2mb' });

  app.useGlobalPipes(new ValidationPipe({ forbidNonWhitelisted: true, whitelist: true, transform: true }));
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));
  // Claves de acceso (portón/edificio/apartamento): solo staff, cleaner asignada y QA.
  app.useGlobalInterceptors(new AccessCodesInterceptor());

  const config = new DocumentBuilder()
    .setTitle('Services QPS API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  app.enableCors({
    origin: "*"
  });

  app.use('/uploads', express.static(join(process.cwd(), 'uploads')));

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, documentFactory);

  await app.listen(envVars.PORT);
}

bootstrap();
