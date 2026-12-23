import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { KeyStoreHealth } from '@pfaas/key-store';
import { Public } from '../auth/public.decorator';

const HEALTH_TIMEOUT_MS = 1_000;

/** Health-check ендпоінти (11 §9) */
@Public()
@SkipThrottle({ public: true }) // балансувальник опитує постійно, з однієї адреси
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: TypeOrmHealthIndicator,
    private readonly indicators: HealthIndicatorService,
    private readonly keyStore: KeyStoreHealth,
  ) {}

  /** Процес живий. Без перевірок залежностей: перезапуск не полагодить базу */
  @Get('live')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  /**
   * Готовий приймати трафік: 503 – балансувальник не шле запитів.
   *
   * Без Vault – 200 зі статусом degraded. Він один на всі репліки, тож 503 прибрав би з
   * трафіку їх усі, разом із /verify і реєстром, яким Vault не потрібен (11 §7).
   * Redis тут немає навмисно: без нього сервіс працює (11 §4)
   */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.database.pingCheck('postgres'),
      () =>
        this.indicators
          .check('vault')
          .attempt(() => this.assertVaultIsHealthy())
          // Балансувальник чекає недовго: завислий Vault не має затримати відповідь
          .withTimeout(HEALTH_TIMEOUT_MS)
          .degradedOnFailure(),
    ]);
  }

  private async assertVaultIsHealthy(): Promise<void> {
    if (!(await this.keyStore.isHealthy())) {
      throw new Error('unavailable');
    }
  }
}
