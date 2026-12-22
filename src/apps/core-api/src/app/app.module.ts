import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { coreDataSourceOptions, coreDbConnectionFromEnv } from '@pfaas/core-db';
import { createPinoHttpOptions } from '@pfaas/logging';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    LoggerModule.forRoot({ pinoHttp: createPinoHttpOptions('core-api') }),
    // useFactory: змінні оточення читаються на старті застосунку, а не під час імпорту файлу
    TypeOrmModule.forRootAsync({
      useFactory: () =>
        coreDataSourceOptions(coreDbConnectionFromEnv('core_api', 'core-api')),
    }),
    AuthModule,
    HealthModule,
  ],
})
export class AppModule {}
