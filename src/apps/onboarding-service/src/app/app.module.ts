import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { coreDataSourceOptions, coreDbConnectionFromEnv } from '@pfaas/core-db';
import { VaultModule } from '@pfaas/key-store';
import { createPinoHttpOptions } from '@pfaas/logging';
import { LoggerModule } from 'nestjs-pino';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    // pino замість стандартного логера Nest. Реєструється ОДИН раз - тут
    LoggerModule.forRoot({
      pinoHttp: createPinoHttpOptions('onboarding-service'),
    }),
    // useFactory: змінні оточення читаються на старті застосунку, а не під час імпорту файлу
    TypeOrmModule.forRootAsync({
      useFactory: () =>
        coreDataSourceOptions(
          coreDbConnectionFromEnv('onboarding', 'onboarding-service'),
        ),
    }),
    VaultModule.forRoot('onboarding-service'),
    ApiKeysModule,
    HealthModule,
  ],
})
export class AppModule {}
