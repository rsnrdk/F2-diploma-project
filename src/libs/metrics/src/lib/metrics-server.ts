import { once } from 'node:events';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Registry } from '@prometheus-io/client';

/**
 * GET /metrics на окремому порту.
 *
 * Метрики показують назви платформ і навантаження, тож назовні їм не можна. На порту API їх
 * захищало б лише правило в nginx, а Express приймає ще й /METRICS та /metrics/. Порту, який
 * nginx не проксує, з інтернету немає взагалі
 */
@Injectable()
export class MetricsServer implements OnApplicationShutdown {
  private readonly logger = new Logger(MetricsServer.name);
  private readonly server = createServer(
    (request, response) => void this.answer(request, response),
  );

  constructor(private readonly registry: Registry) {}

  /** Викликає main.ts: у тестах застосунків багато, а порт один. Зайнятий порт – виняток */
  async listen(port: number): Promise<void> {
    // У контейнері – 0.0.0.0, а порт назовні не публікують
    const host = process.env['METRICS_HOST'] || '127.0.0.1';
    this.server.listen(port, host);
    await once(this.server, 'listening');
    this.logger.log(`Metrics on http://${host}:${this.port}/metrics`);
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  onApplicationShutdown(): void {
    this.server.close();
  }

  private async answer(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    if (request.method !== 'GET' || request.url !== '/metrics') {
      response.writeHead(404).end();
      return;
    }
    try {
      const metrics = await this.registry.metrics();
      response
        .writeHead(200, { 'Content-Type': this.registry.contentType })
        .end(metrics);
    } catch (error) {
      this.logger.error('Cannot collect metrics', error);
      response.writeHead(500).end();
    }
  }
}
