import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { coreDataSourceOptions, coreDbConnectionFromEnv } from '@pfaas/core-db';
import { VaultModule } from '@pfaas/key-store';
import { createPinoHttpOptions } from '@pfaas/logging';
import { LoggerModule } from 'nestjs-pino';
import { ApiKeyGuard } from './auth/api-key.guard';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { RateLimitGuard } from './rate-limit/rate-limit.guard';
import { RateLimitModule } from './rate-limit/rate-limit.module';

@Module({
  imports: [
    LoggerModule.forRoot({ pinoHttp: createPinoHttpOptions('core-api') }),
    // useFactory: змінні оточення читаються на старті застосунку, а не під час імпорту файлу
    TypeOrmModule.forRootAsync({
      useFactory: () =>
        coreDataSourceOptions(coreDbConnectionFromEnv('core_api', 'core-api')),
    }),
    VaultModule.forRoot('core-api'),
    AuthModule,
    RateLimitModule,
    HealthModule,
  ],
  // APP_GUARD діє на всі маршрути: забутий декоратор дасть 401, а не діру.
  // Порядок важливий: ліміт платформи рахується за platformId, який визначає ApiKeyGuard
  providers: [
    { provide: APP_GUARD, useExisting: ApiKeyGuard },
    { provide: APP_GUARD, useExisting: RateLimitGuard },
  ],
})
export class AppModule {}
