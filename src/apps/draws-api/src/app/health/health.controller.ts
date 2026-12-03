import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';

/**
 * Health-check ендпоінти (11 §9).
 *
 * Відповідь: 200 { status: 'ok', ... }, якщо всі перевірки пройшли,
 * інакше 503 { status: 'error', ... } зі списком того, що впало.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthCheckService) {}

  /** Процес живий. Використовує оркестратор: не відповідає - перезапустити. */
  @Get('live')
  @HealthCheck() // + заголовок Cache-Control: no-cache, no-store
  live() {
    // Навмисно без перевірок залежностей: якщо впаде БД, live мав би
    // перезапустити ВСІ репліки, хоча з ними все гаразд.
    return this.health.check([]);
  }

  /** Готовий приймати трафік. Використовує балансувальник: 503 - не слати запити. */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      // Ф4: перевірити PostgreSQL (база draws) і redis-draws (черга).
      // Саме ядро (core-api) тут НЕ перевіряємо: якщо воно впаде,
      // не треба знімати з трафіку ще й draws-api. Приклад:
      //   () => this.db.pingCheck('postgres'),
    ]);
  }
}
