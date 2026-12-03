import { Module } from '@nestjs/common';
import { createPinoHttpOptions } from '@provatrace/logging';
import { LoggerModule } from 'nestjs-pino';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    // pino замість стандартного логера Nest. Реєструється ОДИН раз - тут
    LoggerModule.forRoot({
      pinoHttp: createPinoHttpOptions('onboarding-service'),
    }),
    HealthModule,
  ],
})
export class AppModule {}
