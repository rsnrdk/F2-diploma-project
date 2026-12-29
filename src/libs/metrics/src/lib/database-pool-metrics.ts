import { Injectable } from '@nestjs/common';
import { Gauge, Registry } from '@prometheus-io/client';
import { DataSource } from 'typeorm';

/** Те, що нам потрібно від пулу pg */
interface Pool {
  readonly totalCount: number;
  readonly idleCount: number;
  readonly waitingCount: number;
  readonly options: { readonly max: number };
}

/**
 * Заповненість пулу з'єднань із базою (11 §9). Коли зайняті всі, запити стають у чергу й
 * затримка росте, хоча сама база може бути вільна
 */
@Injectable()
export class DatabasePoolMetrics {
  constructor(registry: Registry, dataSource: DataSource) {
    const gauge = (name: string, help: string, read: (pool: Pool) => number) =>
      new Gauge({
        name,
        help,
        registers: [registry],
        // Значення читається тоді, коли по нього приходить Prometheus
        collect() {
          this.set(
            read((dataSource.driver as unknown as { master: Pool }).master),
          );
        },
      });

    gauge(
      'db_pool_used_connections',
      'Database connections in use',
      (pool) => pool.totalCount - pool.idleCount,
    );
    gauge(
      'db_pool_max_connections',
      'Most database connections the pool can open',
      (pool) => pool.options.max,
    );
    gauge(
      'db_pool_waiting_requests',
      'Requests waiting for a free database connection',
      (pool) => pool.waitingCount,
    );
  }
}
