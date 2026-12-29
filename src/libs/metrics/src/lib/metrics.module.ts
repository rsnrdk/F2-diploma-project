import { Global, Module } from '@nestjs/common';
import { collectDefaultMetrics, Registry } from '@prometheus-io/client';
import { DatabasePoolMetrics } from './database-pool-metrics';
import { HttpMetrics } from './http-metrics';
import { MetricsServer } from './metrics-server';

/**
 * Метрики Prometheus для застосунку NestJS (11 §9).
 *
 * Registry – список усіх метрик застосунку. Модуль глобальний, тож свою метрику додає будь-який
 * сервіс: просить Registry у конструкторі й передає його в registers. Спільний register самої
 * бібліотеки не підходить: він один на процес, і другий застосунок у тестах не створив би метрик
 */
@Global()
@Module({
  providers: [
    { provide: Registry, useFactory: createRegistry },
    HttpMetrics,
    DatabasePoolMetrics,
    MetricsServer,
  ],
  exports: [Registry, MetricsServer],
})
export class MetricsModule {}

/** Одразу з метриками самого процесу: процесор, пам'ять, затримка event loop */
function createRegistry(): Registry {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  return registry;
}
