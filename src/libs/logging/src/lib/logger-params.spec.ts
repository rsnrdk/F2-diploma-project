import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pinoHttp } from 'pino-http';
import { createPinoHttpOptions } from './logger-params';

const SECRET = 'do-not-log-me';

// Справжній HTTP-сервер з pino-http: перевіряємо те, що реально потрапляє в лог
describe('createPinoHttpOptions', () => {
  let lines: string[] = [];
  let finished: Promise<unknown> = Promise.resolve();
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const httpLogger = pinoHttp(
      { ...createPinoHttpOptions('test-service'), level: 'info' },
      { write: (line: string) => lines.push(line) }, // лог у масив, а не в stdout
    );
    server = createServer((req, res) => {
      httpLogger(req, res);
      // "request completed" pino-http пише на подію finish - чекаємо на неї в тесті
      finished = new Promise((resolve) => res.on('finish', resolve));
      req.log.info({ serverSeed: SECRET, vault: { token: SECRET } }, 'handler');
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    lines = [];
  });

  async function get(path: string, headers: Record<string, string> = {}) {
    const response = await fetch(baseUrl + path, { headers });
    await response.text();
    await finished;
    return response;
  }

  it('hides secrets and does not log headers', async () => {
    await get('/roll', {
      authorization: `Bearer ${SECRET}`,
      'x-api-key': SECRET,
    });

    const output = lines.join('');
    expect(output).not.toContain(SECRET);
    expect(output).toContain('"serverSeed":"[Redacted]"');
    expect(output).toContain('"req":{"id":');
    expect(output).toContain('"name":"test-service"');
  });

  it('returns X-Request-Id: valid one from the client, otherwise a new UUID', async () => {
    const own = await get('/roll', { 'x-request-id': 'abc-123' });
    expect(own.headers.get('x-request-id')).toBe('abc-123');

    const invalid = await get('/roll', { 'x-request-id': 'x'.repeat(65) });
    expect(invalid.headers.get('x-request-id')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it('does not log health checks', async () => {
    await get('/health/live');

    expect(lines.join('')).not.toContain('request completed');
  });
});
