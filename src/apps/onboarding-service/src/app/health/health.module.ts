import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller';

@Module({
  // TerminusModule дає HealthCheckService і готові перевірки (БД, HTTP, пам'ять)
  imports: [TerminusModule],
  controllers: [HealthController],
})
export class HealthModule {}
