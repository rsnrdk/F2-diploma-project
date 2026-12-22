import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { Public } from '../auth/public.decorator';

/** Health-check ендпоінти (11 §9) */
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: TypeOrmHealthIndicator,
  ) {}

  /** Процес живий. Без перевірок залежностей: перезапуск не полагодить базу */
  @Get('live')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  /** Готовий приймати трафік: 503 – балансувальник не шле запитів */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([() => this.database.pingCheck('postgres')]);
  }
}
