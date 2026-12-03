import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { createPinoHttpOptions } from '@provatrace/logging';
import { LoggerModule } from 'nestjs-pino';

@Module({
  imports: [
    LoggerModule.forRoot({ pinoHttp: createPinoHttpOptions('core-api') }),
    HealthModule,
  ],
})
export class AppModule {}
