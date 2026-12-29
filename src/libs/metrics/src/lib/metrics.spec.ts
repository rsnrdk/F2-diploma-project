import { once } from 'node:events';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Global,
  type INestApplication,
  Logger,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  Param,
  Post,
  RequestMethod,
  UseGuards,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Gauge, Registry } from '@prometheus-io/client';
import { DataSource } from 'typeorm';
import { MetricsServer } from './metrics-server';
import { MetricsModule } from './metrics.module';

const forbid = {
  canActivate: () => {
    throw new ForbiddenException();
  },
};

@Controller()
class TestController {
  @Get('keys/:keyId')
  key(@Param('keyId') keyId: string) {
    return { keyId };
  }

  @Post('keys')
  create(@Body() body: unknown) {
    return body;
  }

  @UseGuards(forbid)
  @Get('forbidden')
  forbidden() {
    return {};
  }

  @Get('slow')
  async slow() {
    await sleep(120);
    return {};
  }

  @Get('health/live')
  health() {
    return {};
  }
}

// Справжній пул перевіряють інтеграційні тести сервісів
const pool = {
  totalCount: 7,
  idleCount: 3,
  waitingCount: 2,
  options: { max: 10 },
};

@Global()
@Module({
  providers: [{ provide: DataSource, useValue: { driver: { master: pool } } }],
  exports: [DataSource],
})
class DatabaseModule {}

/** Middleware на всі маршрути, як у nestjs-pino: через нього невідома адреса теж має маршрут */
@Module({})
class MiddlewareModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply((_request: unknown, _response: unknown, next: () => void) =>
        next(),
      )
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}

describe('MetricsModule', () => {
  let app: INestApplication;
  let address: string;

  const open = async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, MiddlewareModule, MetricsModule],
      controllers: [TestController],
    }).compile();
    const opened = moduleRef.createNestApplication({ logger: false });
    await opened.listen(0, '127.0.0.1');
    return opened;
  };
  const get = (path: string) => fetch(address + path);
  const text = () => app.get(Registry).metrics();

  /** method route status → скільки запитів */
  const measured = async () =>
    [
      ...(await text()).matchAll(
        /^http_request_duration_seconds_count\{method="(.+)",route="(.+)",status="(.+)"\} (\d+)$/gm,
      ),
    ].map(([, ...values]) => values.join(' '));

  beforeEach(async () => {
    app = await open();
    address = await app.getUrl();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  describe('HTTP-запити', () => {
    it('маршрут – шаблоном: різні адреси не створюють нових рядів', async () => {
      await get('/keys/one?x=1');
      await get('/keys/two');
      for (let i = 0; i < 20; i++) {
        await get(`/unknown-${i}`);
      }

      expect(await measured()).toEqual([
        'GET /keys/:keyId 200 2',
        'GET unmatched 404 20',
      ]);
    });

    it('видно й відмови до контролера: guard, зламане й завелике тіло', async () => {
      const post = (body: string) =>
        fetch(`${address}/keys`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        });
      await get('/forbidden');
      await post('{broken');
      await post(JSON.stringify('x'.repeat(200_000)));

      expect(await measured()).toEqual([
        'GET /forbidden 403 1',
        'POST unmatched 400 1',
        'POST unmatched 413 1',
      ]);
    });

    it('health не рахується', async () => {
      expect((await get('/health/live')).status).toBe(200);

      expect(await measured()).toEqual([]);
    });

    it('тривалість потрапляє у свій кошик, у секундах', async () => {
      await get('/slow');

      const metrics = await text();
      const bucket = (le: string) =>
        metrics.match(
          new RegExp(
            `bucket\\{le="${le}",method="GET",route="/slow".*\\} (\\d)`,
          ),
        )?.[1];
      expect([bucket('0.1'), bucket('4')]).toEqual(['0', '1']);
    });

    it('клієнт не дочекався відповіді – 499, а не 200', async () => {
      const { port, hostname } = new URL(address);
      const socket = connect(Number(port), hostname);
      await once(socket, 'connect');
      socket.write('GET /slow HTTP/1.1\r\nHost: x\r\n\r\n');
      await sleep(50);
      socket.destroy();
      await sleep(150);

      expect(await measured()).toEqual(['GET /slow 499 1']);
    });
  });

  it("пул бази: зайняті з'єднання, межа, черга – на момент запиту", async () => {
    expect(await text()).toMatch(/^db_pool_used_connections 4$/m);
    pool.idleCount = 0;
    const metrics = await text();
    pool.idleCount = 3;

    expect(metrics).toMatch(/^db_pool_used_connections 7$/m);
    expect(metrics).toMatch(/^db_pool_max_connections 10$/m);
    expect(metrics).toMatch(/^db_pool_waiting_requests 2$/m);
  });

  it('два застосунки в одному процесі: у кожного свої метрики', async () => {
    const second = await open();
    await get('/keys/one');

    expect(await measured()).toHaveLength(1);
    expect(await second.get(Registry).metrics()).not.toContain('/keys/:keyId');
    await second.close();
  });

  describe('окремий порт', () => {
    let server: MetricsServer;
    const scrape = (path = '/metrics', init?: RequestInit) =>
      fetch(`http://127.0.0.1:${server.port}${path}`, init);

    beforeEach(async () => {
      server = app.get(MetricsServer);
      await server.listen(0);
    });

    it('віддає метрики у форматі Prometheus', async () => {
      const response = await scrape();

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(
        'text/plain; version=0.0.4; charset=utf-8',
      );
      const body = await response.text();
      expect(body).toMatch(/^process_cpu_seconds_total \d/m);
      expect(body).toMatch(/^nodejs_eventloop_lag_seconds \d/m);
    });

    it('на порту самого застосунку їх немає', async () => {
      for (const path of ['/metrics', '/METRICS', '/metrics/']) {
        expect((await get(path)).status).toBe(404);
      }
    });

    it('інша адреса чи метод – 404', async () => {
      expect((await scrape('/')).status).toBe(404);
      expect((await scrape('/metrics', { method: 'POST' })).status).toBe(404);
    });

    it('метрику не вдалося зібрати: 500 і запис у лог, а сервер працює далі', async () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const registers = [app.get(Registry)];
      new Gauge({
        name: 'broken',
        help: 'x',
        registers,
        collect: () => Promise.reject(new Error('no value')),
      });

      expect((await scrape()).status).toBe(500);
      expect(error).toHaveBeenCalledTimes(1);
      registers[0]?.removeSingleMetric('broken');
      expect((await scrape()).status).toBe(200);
    });

    it('зайнятий порт – помилка на старті', async () => {
      const second = await open();

      await expect(
        second.get(MetricsServer).listen(server.port),
      ).rejects.toMatchObject({ code: 'EADDRINUSE' });
      await second.close();
    });

    it("слухає лише цей комп'ютер, порт звільняється разом із застосунком", async () => {
      const { address: host } = (
        server as unknown as { server: { address(): { address: string } } }
      ).server.address();
      expect(host).toBe('127.0.0.1');

      const { port } = server;
      await app.close();
      await expect(fetch(`http://127.0.0.1:${port}/metrics`)).rejects.toThrow();
    });
  });
});
