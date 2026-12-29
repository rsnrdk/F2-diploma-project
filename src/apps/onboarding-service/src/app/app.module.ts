import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { coreDataSourceOptions, coreDbConnectionFromEnv } from '@pfaas/core-db';
import { VaultModule } from '@pfaas/key-store';
import { createPinoHttpOptions } from '@pfaas/logging';
import { MetricsModule } from '@pfaas/metrics';
import { LoggerModule } from 'nestjs-pino';
import { AdminGuard } from './access/admin.guard';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { HealthModule } from './health/health.module';
import { PlatformsModule } from './platforms/platforms.module';
import { SigningKeysModule } from './signing-keys/signing-keys.module';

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
    MetricsModule,
    VaultModule.forRoot('onboarding-service'),
    PlatformsModule,
    SigningKeysModule,
    ApiKeysModule,
    HealthModule,
  ],
  providers: [
    // На всі маршрути: забутий декоратор дасть 401, а не діру
    { provide: APP_GUARD, useClass: AdminGuard },
    // Перевіряє дані запиту за схемою: @Body({ schema }), @Param(name, { schema })
    { provide: APP_PIPE, useFactory: () => new StandardSchemaValidationPipe() },
  ],
})
export class AppModule {}
