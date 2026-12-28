import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { KeyStoreHealth } from '@pfaas/key-store';
import { Public } from '../access/public.decorator';

const HEALTH_TIMEOUT_MS = 1_000;

/**
 * Health-check ендпоінти (11 §9).
 *
 * Відповідь: 200 { status: 'ok', ... }, якщо всі перевірки пройшли,
 * інакше 503 { status: 'error', ... } зі списком того, що впало.
 */
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: TypeOrmHealthIndicator,
    private readonly indicators: HealthIndicatorService,
    private readonly keyStore: KeyStoreHealth,
  ) {}

  /** Процес живий. Використовує оркестратор: не відповідає - перезапустити. */
  @Get('live')
  @HealthCheck() // + заголовок Cache-Control: no-cache, no-store
  live() {
    // Навмисно без перевірок залежностей: якщо впаде БД, live мав би
    // перезапустити ВСІ репліки, хоча з ними все гаразд.
    return this.health.check([]);
  }

  /**
   * Готовий до роботи. На відміну від core-api, без Vault – 503: створити чи
   * сертифікувати ключ платформи тоді неможливо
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
          .withTimeout(HEALTH_TIMEOUT_MS),
    ]);
  }

  private async assertVaultIsHealthy(): Promise<void> {
    if (!(await this.keyStore.isHealthy())) {
      throw new Error('unavailable');
    }
  }
}
