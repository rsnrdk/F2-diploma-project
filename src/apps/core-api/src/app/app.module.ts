import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { coreDataSourceOptions, coreDbConnectionFromEnv } from '@pfaas/core-db';
import { VaultModule } from '@pfaas/key-store';
import { createPinoHttpOptions } from '@pfaas/logging';
import { MetricsModule } from '@pfaas/metrics';
import { LoggerModule } from 'nestjs-pino';
import { ApiKeyGuard } from './auth/api-key.guard';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { PlatformKeysModule } from './platform-keys/platform-keys.module';
import { PolicyModule } from './policy/policy.module';
import { PrizeTablesModule } from './prize-tables/prize-tables.module';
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
    MetricsModule,
    VaultModule.forRoot('core-api'),
    AuthModule,
    RateLimitModule,
    PolicyModule,
    PlatformKeysModule,
    PrizeTablesModule,
    HealthModule,
  ],
  // APP_GUARD діє на всі маршрути: забутий декоратор дасть 401, а не діру.
  // Порядок важливий: ліміт запитів береться з платформи, яку визначає ApiKeyGuard
  providers: [
    { provide: APP_GUARD, useExisting: ApiKeyGuard },
    { provide: APP_GUARD, useExisting: RateLimitGuard },
    // Перевіряє дані запиту за схемою: @Body({ schema })
    { provide: APP_PIPE, useFactory: () => new StandardSchemaValidationPipe() },
  ],
})
export class AppModule {}
