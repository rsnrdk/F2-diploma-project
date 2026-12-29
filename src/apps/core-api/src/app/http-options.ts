import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Стандартних 100 КБ замало: 1000 призів (08 §10) з назвами на 200 символів – це до 1 МБ.
 * Стільки ж за замовчуванням пропускає nginx
 */
const BODY_LIMIT = '1mb';

/** Налаштування HTTP, які треба задати до старту застосунку. Спільні для main.ts і тестів */
export function configureHttp(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: BODY_LIMIT });
}
