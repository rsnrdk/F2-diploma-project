import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Histogram, Registry } from '@prometheus-io/client';

/** Межі кошиків у секундах. Серед них – усі цілі з 11 §13: частку, що вклалася в ціль, видно точно */
const BUCKETS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.6, 1, 2, 4,
];

/** Клієнт розірвав з'єднання, не дочекавшись відповіді. Код узято з nginx */
const CLIENT_CLOSED_REQUEST = 499;

/** Тривалість і код відповіді кожного запиту */
@Injectable()
export class HttpMetrics implements OnModuleInit {
  private readonly duration: Histogram<'method' | 'route' | 'status'>;

  constructor(
    registry: Registry,
    private readonly adapterHost: HttpAdapterHost,
  ) {
    this.duration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration by route template and status code',
      labelNames: ['method', 'route', 'status'],
      buckets: BUCKETS,
      registers: [registry],
    });
  }

  /**
   * Слухаємо сам HTTP-сервер, а не додаємо middleware чи interceptor: ті не бачать запитів,
   * які відхилено раніше, – guard'ом (401, 429) або під час читання тіла (400, 413)
   */
  onModuleInit(): void {
    const server = this.adapterHost.httpAdapter.getHttpServer() as Server;
    server.prependListener('request', (request, response) =>
      this.measure(request, response),
    );
  }

  private measure(request: IncomingMessage, response: ServerResponse): void {
    const stopTimer = this.duration.startTimer({ method: request.method });
    response.once('close', () => {
      const route = routeOf(request);
      // Їх постійно опитують машини: вони розмили б і затримку, і частку помилок
      if (!route.startsWith('/health/')) {
        const status = response.writableFinished
          ? response.statusCode
          : CLIENT_CLOSED_REQUEST;
        stopTimer({ route, status });
      }
    });
  }
}

/**
 * Шаблон маршруту: /keys/:keyId, а не /keys/abc. Кожне нове значення мітки – це ще один ряд
 * чисел у пам'яті, тож зі справжніми адресами її вичерпав би будь-хто, просто перебираючи їх
 */
function routeOf(request: IncomingMessage): string {
  const { route } = request as { route?: { path: string } }; // додає Express
  // Невідома адреса потрапляє в маршрут-пастку /{*splat}, а зламане тіло – в жоден
  return route === undefined || route.path.includes('*')
    ? 'unmatched'
    : route.path;
}
