import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { json } from 'node:stream/consumers';
import type { CertifiedKey } from '@pfaas/crypto-core';
import { runCli } from './cli';
import { COMMANDS } from './commands';

// Тут замість сервісу – заготовлені відповіді. Зі справжнім – pt-admin.integration.spec.ts

const TOKEN = 'secret-admin-token';
const DAY_MS = 24 * 60 * 60_000;

const signingKey = (
  version: number,
  days: number,
  changes: Partial<CertifiedKey> = {},
): CertifiedKey => ({
  platformId: 'platform_A',
  public_key: '00',
  keyId: `platform_A_signing_key_v${version}`,
  issuedAt: '2026-01-01T00:00:00.000Z',
  // + година: інакше за час тесту «10 днів» стали б дев'ятьма
  validUntil: new Date(Date.now() + days * DAY_MS + 3_600_000).toISOString(),
  root_signature: '',
  status: 'active',
  revokedAt: null,
  ...changes,
});

describe('pt-admin', () => {
  let server: Server;
  let env: NodeJS.ProcessEnv;
  let calls: { call: string; body: unknown; authorization?: string }[];
  let replies: Record<
    string,
    { status?: number; body?: unknown; text?: string; location?: string }
  >;

  const run = (...argv: string[]) => runCli(argv, env);
  const called = () => calls.map(({ call }) => call);

  beforeEach(async () => {
    calls = [];
    replies = {};
    server = createServer((request, response) => {
      void (async () => {
        const body =
          request.headers['content-length'] === undefined
            ? undefined
            : await json(request);
        const call = `${request.method} ${request.url}`;
        const { authorization } = request.headers;
        calls.push({ call, body, authorization });
        const reply = replies[call] ?? { status: 404, body: {} };
        response.writeHead(
          reply.status ?? 200,
          reply.location ? { location: reply.location } : {},
        );
        response.end(reply.text ?? JSON.stringify(reply.body));
      })();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    env = {
      ONBOARDING_ADMIN_TOKEN: TOKEN,
      ONBOARDING_URL: `http://127.0.0.1:${port}/`,
    };
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  describe('розбір команди', () => {
    it.each([[[]], [['--help']], [['platforms', 'list', '--help']]])(
      '%j – довідка з усіма командами',
      async (argv) => {
        const { exitCode, stdout } = await run(...argv);

        expect(exitCode).toBe(0);
        for (const name of Object.keys(COMMANDS)) {
          expect(stdout).toContain(`  ${name}`);
        }
      },
    );

    it.each([
      ['невідома команда', ['platforms', 'delete', 'platform_A']],
      ['лише група', ['platforms']],
      ['бракує аргументу', ['signing-keys', 'certify', 'platform_A']],
      ['зайвий аргумент', ['platforms', 'list', 'platform_A']],
      ["бракує обов'язкового --name", ['onboard', 'platform_A']],
      ['порожня назва', ['onboard', 'platform_A', '--name', '']],
      ['параметр іншої команди', ['onboard', 'p', '--name', 'A', '--rps', '5']],
      [
        '--yes там, де нема чого підтверджувати',
        ['platforms', 'list', '--yes'],
      ],
      ['одруківка в параметрі', ['platforms', 'list', '--jsno']],
      ['ліміти без жодного числа', ['platforms', 'limits', 'platform_A']],
      ['не число', ['platforms', 'limits', 'platform_A', '--rps', '1e3']],
      ["від'ємне", ['platforms', 'limits', 'platform_A', '--rps=-1']],
    ])('%s – код 2, до сервісу не дійшло', async (_, argv) => {
      const { exitCode, stdout, stderr } = await run(...argv);

      expect([exitCode, stdout]).toEqual([2, '']);
      expect(stderr).toMatch(/^Помилка: ./);
      expect(called()).toEqual([]);
    });

    it('показує, як правильно', async () => {
      const { stderr } = await run('onboard', 'platform_A');

      expect(stderr).toContain('onboard <platformId> --name <назва>');
    });

    it('без токена не працює', async () => {
      delete env['ONBOARDING_ADMIN_TOKEN'];
      const { exitCode, stderr } = await run('platforms', 'list');

      expect(exitCode).toBe(2);
      expect(stderr).toContain('ONBOARDING_ADMIN_TOKEN');
    });
  });

  describe('запити', () => {
    it('з токеном, на ONBOARDING_URL', async () => {
      replies['GET /platforms'] = { body: [] };

      expect((await run('platforms', 'list')).exitCode).toBe(0);
      expect(calls).toEqual([
        {
          call: 'GET /platforms',
          body: undefined,
          authorization: `Bearer ${TOKEN}`,
        },
      ]);
    });

    it('аргумент не змінює адресу', async () => {
      await run('signing-keys', 'list', '../api-keys/x?y#z');

      expect(called()).toEqual([
        'GET /platforms/..%2Fapi-keys%2Fx%3Fy%23z/signing-keys',
      ]);
    });

    it('--json – відповідь сервісу без змін', async () => {
      const body = [signingKey(1, 10)];
      replies['GET /platforms/platform_A/signing-keys'] = { body };
      const { stdout } = await run(
        'signing-keys',
        'list',
        'platform_A',
        '--json',
      );

      expect(JSON.parse(stdout)).toEqual(body);
    });
  });

  describe('відмови – код 1 і зрозумілий текст', () => {
    const fail = async () => {
      const { exitCode, stdout, stderr } = await run('platforms', 'list');
      expect([exitCode, stdout]).toEqual([1, '']);
      expect(stderr).not.toContain(TOKEN);
      return stderr;
    };

    it.each([
      [
        'код сервісу',
        { status: 409, body: { code: 'PLATFORM_EXISTS', message: 'exists' } },
        'exists (PLATFORM_EXISTS)',
      ],
      [
        'список хибних полів',
        { status: 400, body: { message: ['name: x', 'platformId: y'] } },
        'name: x; platformId: y (HTTP 400)',
      ],
      ['чужий токен', { status: 401, body: {} }, 'ONBOARDING_ADMIN_TOKEN'],
      ['відповів хтось інший', { text: '<html>' }, 'неочікувана відповідь'],
      ['помилка без JSON', { status: 502, text: 'Bad Gateway' }, 'HTTP 502'],
    ])('%s', async (_, reply, expected) => {
      replies['GET /platforms'] = reply;

      expect(await fail()).toContain(expected);
    });

    it('перенаправлення не виконується: токен не йде на чужу адресу', async () => {
      replies['GET /platforms'] = { status: 307, location: '/stolen' };

      await fail();
      expect(called()).toEqual(['GET /platforms']);
    });

    it('сервіс не запущено – підказує, як запустити', async () => {
      await new Promise((resolve) => server.close(resolve));

      const stderr = await fail();
      expect(stderr).toContain('ECONNREFUSED');
      expect(stderr).toContain('npx nx serve onboarding-service');
    });
  });

  it('platforms limits: незгадані межі лишаються', async () => {
    const limits = {
      maxRollsLimit: 10_000,
      maxAgeSecondsLimit: 604_800,
      requestsPerSecond: 100,
    };
    replies['GET /platforms'] = {
      body: [
        { platformId: 'platform_B', ...limits, requestsPerSecond: 7 },
        { platformId: 'platform_A', ...limits },
      ],
    };
    replies['PUT /platforms/platform_A/limits'] = { body: {} };
    await run('platforms', 'limits', 'platform_A', '--max-rolls', '200000');

    expect(calls.at(-1)?.body).toEqual({ ...limits, maxRollsLimit: 200_000 });

    const { exitCode, stderr } = await run(
      'platforms',
      'limits',
      'x',
      '--rps=1',
    );
    expect([exitCode, stderr]).toEqual([1, 'Помилка: платформи x немає']);
  });

  it('signing-keys list: стан і скільки днів лишилося', async () => {
    replies['GET /platforms/platform_A/signing-keys'] = {
      body: [
        signingKey(1, -5),
        signingKey(2, 200, { status: 'revoked', revokedAt: 'x' }),
        signingKey(3, 29),
      ],
    };
    const { stdout } = await run('signing-keys', 'list', 'platform_A');

    expect(
      stdout.split('\n').map((line) => {
        const [version, state, , days, keyId] = line.split(/ {2,}/);
        return [version, state, days, keyId];
      }),
    ).toEqual([
      ['ВЕРСІЯ', 'СТАН', 'ЛИШИЛОСЯ ДНІВ', 'KEYID'],
      ['1', 'прострочений', '0', 'platform_A_signing_key_v1'],
      ['2', 'відкликаний', '0', 'platform_A_signing_key_v2'],
      ['3', 'чинний', '29', 'platform_A_signing_key_v3'],
    ]);
  });

  describe('відкликання без --yes нічого не змінює', () => {
    const LIST = 'GET /platforms/platform_A/signing-keys';
    const revoke = (version: string) =>
      run('signing-keys', 'revoke', 'platform_A', version);

    it('єдиний чинний ключ: попереджає, що платформа зупиниться', async () => {
      replies[LIST] = {
        body: [
          signingKey(1, -5),
          signingKey(2, 200, { status: 'revoked', revokedAt: 'x' }),
          signingKey(3, 29),
        ],
      };
      const { exitCode, stderr } = await revoke('3');

      expect(exitCode).toBe(2);
      expect(stderr).toContain('платформа зупиниться');
      expect(stderr).toContain('signing-keys certify platform_A 4');
      expect(stderr).toContain('--yes');
      expect(called()).toEqual([LIST]);
    });

    it('є інший чинний: каже, хто підписуватиме далі', async () => {
      replies[LIST] = {
        body: [signingKey(1, 100), signingKey(2, 200), signingKey(3, 300)],
      };

      expect((await revoke('3')).stderr).toContain('platform_A_signing_key_v2');
      expect((await revoke('1')).stderr).toContain('platform_A_signing_key_v3');
      expect(called()).toEqual([LIST, LIST]);
    });

    it('API-ключ', async () => {
      const { exitCode, stderr } = await run(
        ...['api-keys', 'revoke', 'platform_A', 'some-id'],
      );

      expect(exitCode).toBe(2);
      expect(stderr).toContain('some-id');
      expect(called()).toEqual([]);
    });
  });
});
