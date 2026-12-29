import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import { sha256Utf8 } from '@pfaas/crypto-core';
import { SERVER_SEED } from '@pfaas/test-vectors';
import { Registry } from '@prometheus-io/client';
import { KeyStoreUnavailableError } from '../errors';
import { VaultClient } from './vault-client';
import { VaultKeyStore } from './vault-key-store';

// Тут замість Vault – маленький HTTP-сервер: він рахує входи, мовчить і ламає відповіді
// тоді, коли треба тесту. Зі справжнім Vault – vault-key-store.integration.spec.ts

interface Reply {
  status?: number;
  body?: unknown;
  /** Відповідь як є, замість JSON */
  text?: string;
  headers?: Record<string, string>;
}
type Handler = (
  token: string | undefined,
  body: string,
) => Reply | 'silence' | Promise<Reply>;

const LOGIN = 'POST auth/approle/login';
const RENEW = 'POST auth/token/renew-self';
const SIGN = 'POST transit/sign/platform_A_signing_key_v1';
const HEALTH = 'GET sys/health?standbyok=true&perfstandbyok=true';
const HOUR_S = 3600;

const denied: Reply = { status: 403, body: { errors: ['permission denied'] } };

/** 'Date' і setTimeout керовані, решта справжня: інакше завис би й сам HTTP */
function useFakeClock(): void {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'performance'],
  });
}

/** Відповідь, яку сервер притримує, доки тест її не відпустить */
function heldReply(): { promise: Promise<Reply>; release(reply: Reply): void } {
  let release: (reply: Reply) => void = () => undefined;
  const promise = new Promise<Reply>((resolve) => (release = resolve));
  return { promise, release };
}

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = performance.now() + 3000;
  while (!condition()) {
    if (performance.now() > deadline) {
      throw new Error('condition was not met in 3 s');
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('VaultClient', () => {
  let server: Server;
  let address: string;
  let calls: string[];
  let handlers: Record<string, Handler>;
  let warn: jest.SpyInstance;
  let registry: Registry;
  const clients: VaultClient[] = [];

  const count = (call: string) => calls.filter((c) => c === call).length;

  /** Кожен вхід видає новий токен: token-1, token-2… */
  const loginWith = (ttlSeconds: number): Handler => {
    let issued = 0;
    return () => ({
      body: {
        auth: {
          client_token: `token-${(issued += 1)}`,
          lease_duration: ttlSeconds,
        },
      },
    });
  };

  const createClient = (timeoutMs = 2000) => {
    registry = new Registry();
    const client = new VaultClient(
      { address, roleId: 'role', secretId: 'top-secret-id', timeoutMs },
      registry,
    );
    clients.push(client);
    return client;
  };

  beforeEach(async () => {
    calls = [];
    handlers = {
      [LOGIN]: loginWith(HOUR_S),
      [SIGN]: () => ({ body: { data: { ok: true } } }),
      [HEALTH]: () => ({ body: {} }),
    };
    server = createServer((request, response) => {
      void text(request).then(async (body) => {
        const call = `${request.method} ${request.url?.replace('/v1/', '')}`;
        calls.push(call);
        const reply = (await handlers[call]?.(
          request.headers['x-vault-token'] as string | undefined,
          body,
        )) ?? { status: 404, body: { errors: [] } };
        if (reply !== 'silence') {
          response.writeHead(reply.status ?? 200, reply.headers);
          response.end(reply.text ?? JSON.stringify(reply.body ?? {}));
        }
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(async () => {
    clients.splice(0).forEach((client) => client.onApplicationShutdown());
    jest.useRealTimers();
    jest.restoreAllMocks();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  const sign = (client: VaultClient) =>
    client.request('POST', 'transit/sign/platform_A_signing_key_v1', {});

  describe('вхід', () => {
    it('role_id і secret_id – лише у вході, далі йде токен', async () => {
      const seen: [string | undefined, string][] = [];
      const login = handlers[LOGIN] as Handler;
      handlers[LOGIN] = (token, body) => {
        seen.push([token, body]);
        return login(token, body);
      };
      handlers[SIGN] = (token, body) => {
        seen.push([token, body]);
        return {};
      };
      await sign(createClient());

      expect(seen).toEqual([
        [undefined, '{"role_id":"role","secret_id":"top-secret-id"}'],
        ['token-1', '{}'],
      ]);
    });

    it('30 одночасних запитів без токена – один вхід', async () => {
      const client = createClient();
      await Promise.all(Array.from({ length: 30 }, () => sign(client)));

      expect(count(LOGIN)).toBe(1);
      expect(count(SIGN)).toBe(30);
    });

    it('Vault недоступний на старті: сервіс стартує, входить у фоні через 5 с', async () => {
      useFakeClock();
      const login = handlers[LOGIN] as Handler;
      handlers[LOGIN] = () => ({ status: 503 });
      const client = createClient();
      await client.connect(); // не кидає

      await expect(client.isHealthy()).resolves.toBe(false);
      jest.advanceTimersByTime(4_999);
      expect(count(LOGIN)).toBe(1);

      // Друга невдача: попередження в лозі однаково одне
      jest.advanceTimersByTime(1);
      await waitFor(() => count(LOGIN) === 2);
      await waitFor(() => jest.getTimerCount() === 1);
      expect(warn).toHaveBeenCalledTimes(1);

      handlers[LOGIN] = login;
      jest.advanceTimersByTime(5_000);
      await waitFor(() => count(LOGIN) === 3);
      await expect(sign(client)).resolves.toMatchObject({ status: 200 });
      await expect(client.isHealthy()).resolves.toBe(true);
      expect(count(LOGIN)).toBe(3);
    });

    it.each([400, 403])(
      'secret_id відхилено (%d): 5 хвилин без нових спроб, щоб Vault не заблокував роль',
      async (status) => {
        useFakeClock();
        handlers[LOGIN] = () => ({ status, body: { errors: ['invalid'] } });
        const client = createClient();
        await client.connect();

        for (let second = 0; second < 295; second += 5) {
          jest.advanceTimersByTime(5_000);
          await expect(sign(client)).rejects.toBeInstanceOf(
            KeyStoreUnavailableError,
          );
        }
        expect(count(LOGIN)).toBe(1);
        expect(warn).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(5_000);
        await waitFor(() => count(LOGIN) === 2);
      },
    );
  });

  it('причина невдачі змінилася – у лозі видно обидві', async () => {
    const client = createClient();
    handlers[LOGIN] = () => ({ status: 503 });
    await client.connect();
    handlers[LOGIN] = () => ({ status: 400 });
    await client.connect();

    expect(warn.mock.calls.flat()).toEqual([
      expect.stringContaining('answered 503'),
      expect.stringContaining('rejected role_id'),
    ]);
  });

  describe('403 на запит', () => {
    // Токен token-1 «протермінувався», новіші діють
    const rejectFirstToken: Handler = (token) =>
      token === 'token-1' ? denied : { body: { data: { ok: true } } };

    it('один новий вхід і одна повторна спроба, решта запитів беруть той самий токен', async () => {
      useFakeClock();
      const client = createClient();
      await client.connect();
      handlers[SIGN] = rejectFirstToken;
      jest.advanceTimersByTime(1_000);

      const replies = await Promise.all(
        Array.from({ length: 30 }, () => sign(client)),
      );

      expect(replies.map((reply) => reply.data)).toEqual(
        Array(30).fill({ ok: true }),
      );
      expect(count(LOGIN)).toBe(2);
    });

    it('403 прийшов, коли новий токен уже є, – ще одного входу немає', async () => {
      useFakeClock();
      const client = createClient();
      await client.connect();
      jest.advanceTimersByTime(1_000);

      const late = heldReply();
      handlers[SIGN] = () => late.promise;
      const slow = sign(client);
      await waitFor(() => count(SIGN) === 1);

      handlers[SIGN] = rejectFirstToken;
      await sign(client); // вхід token-2
      jest.advanceTimersByTime(1_000);
      late.release(denied);

      await expect(slow).resolves.toMatchObject({ data: { ok: true } });
      expect(count(LOGIN)).toBe(2);
    });

    it('403 і на новий токен – справа в політиці: помилка, без третьої спроби', async () => {
      useFakeClock();
      const client = createClient();
      await client.connect();
      handlers[SIGN] = () => denied;
      jest.advanceTimersByTime(1_000);

      await expect(sign(client)).rejects.toThrow('check the policy');
      expect([count(LOGIN), count(SIGN)]).toEqual([2, 2]);

      // Токен щойно отримано: нові входи нічого не дадуть
      await expect(sign(client)).rejects.toThrow('check the policy');
      expect([count(LOGIN), count(SIGN)]).toEqual([2, 3]);
    });
  });

  describe('поновлення токена', () => {
    const renewTo =
      (ttlSeconds: number): Handler =>
      (token) => ({
        body: { auth: { client_token: token, lease_duration: ttlSeconds } },
      });

    it('на 2/3 терміну, знову й знову, без нового входу', async () => {
      useFakeClock();
      handlers[RENEW] = renewTo(HOUR_S);
      const client = createClient();
      await client.connect();

      jest.advanceTimersByTime(40 * 60_000 - 1);
      expect(count(RENEW)).toBe(0);
      for (let renewals = 1; renewals <= 3; renewals += 1) {
        jest.advanceTimersByTime(renewals === 1 ? 1 : 40 * 60_000);
        await waitFor(() => count(RENEW) === renewals);
        await waitFor(() => jest.getTimerCount() === 1);
      }

      // Минуло 2 години при терміні в 1: токен дійсний лише завдяки поновленню
      await expect(client.isHealthy()).resolves.toBe(true);
      expect(count(LOGIN)).toBe(1);
    });

    it.each([
      ['скоротив термін: близько token_max_ttl', renewTo(HOUR_S - 1)],
      ['відмовив', () => denied],
      ['не відповів', () => ({ status: 503 })],
    ] as [string, Handler][])('Vault %s – новий вхід', async (_, handler) => {
      useFakeClock();
      handlers[RENEW] = handler;
      const client = createClient();
      await client.connect();
      jest.advanceTimersByTime(40 * 60_000);
      await waitFor(() => count(LOGIN) === 2);
      await waitFor(() => jest.getTimerCount() === 1);

      let used: string | undefined;
      handlers[SIGN] = (token) => {
        used = token;
        return {};
      };
      await sign(client);
      expect(used).toBe('token-2');
    });

    it('Vault лежить довше, ніж живе токен: не готовий, а потім відновлюється сам', async () => {
      useFakeClock();
      const login = handlers[LOGIN] as Handler;
      const client = createClient();
      await client.connect();
      handlers[LOGIN] = () => ({ status: 503 });
      handlers[RENEW] = () => ({ status: 503 });

      jest.advanceTimersByTime(40 * 60_000);
      await waitFor(() => count(LOGIN) === 2);
      await waitFor(() => jest.getTimerCount() === 1);
      // Старий токен ще діє, тож сервіс працює
      await expect(sign(client)).resolves.toMatchObject({ status: 200 });
      await expect(client.isHealthy()).resolves.toBe(true);

      jest.setSystemTime(Date.now() + 20 * 60_000);
      await expect(client.isHealthy()).resolves.toBe(false);

      handlers[LOGIN] = login;
      jest.advanceTimersByTime(5_000);
      await waitFor(() => count(LOGIN) === 3);
      await waitFor(() => jest.getTimerCount() === 1);
      await expect(client.isHealthy()).resolves.toBe(true);
    });

    it('поновлений старий токен не витісняє новішого', async () => {
      useFakeClock();
      const client = createClient();
      await client.connect();
      const renewal = heldReply();
      handlers[RENEW] = () => renewal.promise;
      jest.advanceTimersByTime(40 * 60_000);
      await waitFor(() => count(RENEW) === 1);

      // Поки Vault поновлює token-1, запит отримує 403 і входить заново
      const used: (string | undefined)[] = [];
      handlers[SIGN] = (token) => {
        used.push(token);
        return token === 'token-1' ? denied : {};
      };
      await sign(client);
      renewal.release({
        body: { auth: { client_token: 'token-1', lease_duration: HOUR_S } },
      });
      // Два запити туди й назад – досить, щоб клієнт обробив відповідь на поновлення
      await client.isHealthy();
      await client.isHealthy();
      await sign(client);

      expect(used).toEqual(['token-1', 'token-2', 'token-2']);
    });

    it('термін понад 24 дні не перетворюється на безперервні поновлення', async () => {
      const timer = jest.spyOn(global, 'setTimeout');
      handlers[LOGIN] = loginWith(90 * 24 * HOUR_S);
      await createClient().connect();

      expect(timer).toHaveBeenCalledWith(expect.any(Function), 86_400_000);
    });

    it('після зупинки застосунку таймерів немає', async () => {
      useFakeClock();
      const client = createClient();
      await client.connect();
      client.onApplicationShutdown();

      expect(jest.getTimerCount()).toBe(0);
    });

    it('зупинка посеред входу теж не лишає таймера', async () => {
      useFakeClock();
      const login = heldReply();
      handlers[LOGIN] = () => login.promise;
      const client = createClient();
      const connecting = client.connect();
      await waitFor(() => count(LOGIN) === 1);
      client.onApplicationShutdown();
      login.release({
        body: { auth: { client_token: 'token-1', lease_duration: HOUR_S } },
      });
      await connecting;

      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('збої', () => {
    it('Vault мовчить – помилка після таймауту, без повтору', async () => {
      const client = createClient(200);
      await client.connect();
      handlers[SIGN] = () => 'silence';

      const started = performance.now();
      await expect(sign(client)).rejects.toThrow('failed: timeout');
      const elapsed = performance.now() - started;

      expect(elapsed).toBeGreaterThan(150);
      expect(elapsed).toBeLessThan(1000);
      expect(count(SIGN)).toBe(1);
    });

    it('повтор після 403 не отримує нових 400 мс: відлік спільний', async () => {
      const client = createClient(400);
      await client.connect();
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 1_000);
      handlers[SIGN] = async (token) => {
        await sleep(token === 'token-1' ? 300 : 2_000);
        return denied;
      };

      const started = performance.now();
      await expect(sign(client)).rejects.toThrow('failed: timeout');

      expect(performance.now() - started).toBeLessThan(600);
      expect(count(SIGN)).toBe(2);
    });

    it('Vault мовчить на вхід – старт сервісу не зависає', async () => {
      handlers[LOGIN] = () => 'silence';

      const started = performance.now();
      await createClient(200).connect();

      expect(performance.now() - started).toBeLessThan(1000);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('timeout'));
    });

    it('Vault вимкнено – KeyStoreUnavailableError з кодом причини', async () => {
      const client = createClient();
      await client.connect();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));

      const error: unknown = await sign(client).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KeyStoreUnavailableError);
      expect(String(error)).toMatch(/ECONNREFUSED|ECONNRESET|UND_ERR_SOCKET/);
      await expect(client.isHealthy()).resolves.toBe(false);
    });

    it.each([429, 500, 503])(
      '%d – KeyStoreUnavailableError без повтору',
      async (status) => {
        const client = createClient();
        await client.connect();
        handlers[SIGN] = () => ({ status, body: { errors: ['x'] } });

        await expect(sign(client)).rejects.toBeInstanceOf(
          KeyStoreUnavailableError,
        );
        expect(count(SIGN)).toBe(1);
      },
    );

    // На другу JSON.parse каже: Unexpected token 'x', ..."laintext":xa3f1c9e2b… – зі шматком seed'а
    it.each([
      ['обірвана', `{"data":{"plaintext":"${SERVER_SEED}`],
      ['зіпсована', `{"data":{"plaintext":x${SERVER_SEED}}}`],
    ])(
      '%s відповідь із seed: у помилці й лозі його немає',
      async (_, broken) => {
        expect(() => JSON.parse(broken)).toThrow();
        const client = createClient();
        handlers['POST transit/decrypt/seed_encryption_key'] = () => ({
          text: broken,
        });

        const error: unknown = await new VaultKeyStore(client)
          .decryptSeed('vault:v1:AAAA')
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(KeyStoreUnavailableError);
        expect(inspect(error, { depth: null })).not.toContain(
          SERVER_SEED.slice(0, 4),
        );
      },
    );

    it('перенаправлення не виконується: токен не йде на чужу адресу', async () => {
      const client = createClient();
      await client.connect();
      handlers[SIGN] = () => ({
        status: 307,
        headers: { Location: `${address}/v1/stolen` },
      });

      await expect(sign(client)).rejects.toBeInstanceOf(
        KeyStoreUnavailableError,
      );
      expect(count('POST stolen')).toBe(0);
    });

    it('console.log клієнта не показує secret_id і токена', async () => {
      const client = createClient();
      await client.connect();

      expect(inspect(client, { depth: null, showHidden: true })).not.toMatch(
        /top-secret-id|token-1/,
      );
    });
  });

  describe('метрики (11 §9)', () => {
    /** operation status → скільки запитів */
    const measured = async () => {
      const text = await registry.metrics();
      return [
        ...text.matchAll(
          /^vault_request_duration_seconds_count\{operation="(.+)",status="(.+)"\} (\d+)$/gm,
        ),
      ].map(([, operation, status, count]) => [operation, status, count]);
    };

    it('рахує запити за операцією і кодом, без назв ключів', async () => {
      const client = createClient();
      handlers['POST transit/sign/platform_B_signing_key_v1'] = () => ({});
      await sign(client);
      await client.request('POST', 'transit/sign/platform_B_signing_key_v1');
      await client.request('GET', 'transit/keys/platform_ghost');
      await client.isHealthy();

      expect(await measured()).toEqual([
        ['auth/approle', '200', '1'],
        ['transit/sign', '200', '2'],
        ['transit/keys', '404', '1'],
        ['sys/health', '200', '1'],
      ]);
    });

    it('відмову теж рахує, з причиною замість коду', async () => {
      const client = createClient(100);
      await client.connect();
      handlers[SIGN] = () => 'silence';
      await expect(sign(client)).rejects.toThrow('timeout');
      handlers[SIGN] = () => ({ text: '{' });
      await expect(sign(client)).rejects.toThrow('unexpected response');
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await expect(sign(client)).rejects.toThrow('ECONNREFUSED');

      expect((await measured()).slice(1)).toEqual([
        ['transit/sign', 'timeout', '1'],
        ['transit/sign', 'unexpected response', '1'],
        ['transit/sign', 'ECONNREFUSED', '1'],
      ]);
    });
  });

  it('порожній пакет не турбує Vault', async () => {
    const store = new VaultKeyStore(createClient());

    await expect(
      store.signBatch('platform_A_signing_key_v1', []),
    ).resolves.toEqual([]);
    expect(calls).toEqual([]);
  });

  describe('signBatch: усе або нічого', () => {
    const signature = `vault:v1:${Buffer.alloc(64, 7).toString('base64')}`;
    const hashes = ['a', 'b'].map(sha256Utf8);

    it.each([
      ['помилка в елементі при статусі 200', [{ signature }, { error: 'x' }]],
      ['підписів менше, ніж хешів', [{ signature }]],
      [
        'підпис іншої версії ключа',
        [{ signature }, { signature: signature.replace('v1', 'v2') }],
      ],
      ['підпис не 64 байти', [{ signature }, { signature: 'vault:v1:AAAA' }]],
      ['немає batch_results', undefined],
    ])('%s – помилка всього пакета', async (_, batch_results) => {
      handlers[SIGN] = () => ({ body: { data: { batch_results } } });

      await expect(
        new VaultKeyStore(createClient()).signBatch(
          'platform_A_signing_key_v1',
          hashes,
        ),
      ).rejects.toBeInstanceOf(KeyStoreUnavailableError);
    });
  });
});
