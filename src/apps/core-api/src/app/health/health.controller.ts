import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';

/** Health-check ендпоінти (11 §9) */
@Public()
@SkipThrottle({ public: true }) // балансувальник опитує постійно, з однієї адреси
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

  /**
   * Готовий приймати трафік: 503 – балансувальник не шле запитів.
   * Redis тут немає навмисно: без нього сервіс працює (11 §4)
   */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([() => this.database.pingCheck('postgres')]);
  }
}
