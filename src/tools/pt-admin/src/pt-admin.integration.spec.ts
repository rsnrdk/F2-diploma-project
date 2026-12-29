import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ApiKeyEntity, hashApiKey } from '@pfaas/core-db';
import {
  type CoreTestDatabase,
  startCoreDatabase,
} from '@pfaas/core-db/testing';
import { startVault, type VaultTestServer } from '@pfaas/key-store/testing';
import type { DataSource } from 'typeorm';

// Зібрана програма проти зібраного onboarding-service, без жодної підміни. Розійдуться їхні
// API – побачимо тут

const DIST = join(__dirname, '../../../dist');
const TOKEN = 'test-admin-token-0123456789-0123456789';

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

describe('pt-admin зі справжнім onboarding-service', () => {
  let database: CoreTestDatabase;
  let vault: VaultTestServer;
  let owner: DataSource;
  let service: ChildProcess;
  let port: number;

  /** Окремий процес, як у терміналі. Тека – чужа: справжній infra/compose/.env не читається */
  const run = (...args: string[]) =>
    new Promise<{ exitCode: number; stdout: string; stderr: string }>(
      (resolve) => {
        const child = execFile(
          process.execPath,
          [join(DIST, 'tools/pt-admin/main.js'), ...args],
          {
            cwd: tmpdir(),
            env: {
              ONBOARDING_ADMIN_TOKEN: TOKEN,
              ONBOARDING_SERVICE_PORT: String(port),
            },
          },
          (_, stdout, stderr) =>
            resolve({ exitCode: child.exitCode ?? -1, stdout, stderr }),
        );
      },
    );
  const ok = async (...args: string[]) => {
    const { exitCode, stdout, stderr } = await run(...args);
    expect([exitCode, stderr]).toEqual([0, '']);
    return stdout;
  };
  const json = async (...args: string[]) =>
    JSON.parse(await ok(...args, '--json'));

  beforeAll(async () => {
    [database, vault, port] = await Promise.all([
      startCoreDatabase(),
      startVault(),
      freePort(),
    ]);
    owner = await database.connect('core_owner');
    await owner.runMigrations({ transaction: 'each' });

    const { host, port: dbPort, password } = database.connection('onboarding');
    service = spawn(
      process.execPath,
      [join(DIST, 'apps/onboarding-service/main.js')],
      {
        stdio: 'ignore',
        env: {
          CORE_DB_HOST: host,
          CORE_DB_PORT: String(dbPort),
          ONBOARDING_DB_PASSWORD: password,
          ONBOARDING_ADMIN_TOKEN: TOKEN,
          ONBOARDING_SERVICE_PORT: String(port),
          ONBOARDING_SERVICE_METRICS_PORT: String(await freePort()),
          PFAAS_ROOT_PUBLIC_KEY: Buffer.from(vault.rootPublicKey).toString(
            'hex',
          ),
          ...(await vault.envFor('onboarding-service')),
        },
      },
    );
    const isReady = () =>
      fetch(`http://127.0.0.1:${port}/health/ready`).then(
        ({ ok }) => ok,
        () => false,
      );
    while (!(await isReady())) {
      if (service.exitCode !== null) {
        throw new Error('onboarding-service stopped during start');
      }
      await sleep(100);
    }
  }, 180_000);

  afterAll(async () => {
    if (service?.exitCode === null) {
      service.kill();
      await once(service, 'exit');
    }
    await Promise.all([database?.stop(), vault?.stop()]);
  }, 60_000);

  const isActive = async (apiKey: string) => {
    const keyHash = hashApiKey(apiKey) as string;
    const found = await owner
      .getRepository(ApiKeyEntity)
      .findOneBy({ keyHash });
    return found?.revokedAt === null;
  };

  it('onboard: платформа, чинний ключ підпису і робочий API-ключ', async () => {
    const stdout = await ok(
      'onboard',
      'platform_draws',
      '--name',
      'Розіграші 1',
    );

    expect(stdout).toContain('1. Платформа platform_draws: створено');
    expect(stdout).toContain('2. Ключ підпису platform_draws_signing_key_v1');
    const [apiKey = ''] = /pfaas_\S+/.exec(stdout) ?? [];
    expect(await isActive(apiKey)).toBe(true);
    expect(await json('platforms', 'list')).toMatchObject([
      { platformId: 'platform_draws', name: 'Розіграші 1' },
    ]);
  });

  it('onboard удруге нічого не додає', async () => {
    const stdout = await ok('onboard', 'platform_draws', '--name', 'Інша');

    expect(stdout).toContain('уже була');
    expect(stdout).toContain('уже видано');
    expect(stdout).not.toContain('pfaas_');
    expect(await json('signing-keys', 'list', 'platform_draws')).toHaveLength(
      1,
    );
    expect(await json('api-keys', 'list', 'platform_draws')).toHaveLength(1);
    expect(await json('platforms', 'list')).toMatchObject([
      { name: 'Розіграші 1' },
    ]);
  });

  it('onboard доробляє те, що обірвалося', async () => {
    await vault.asRoot('POST', 'sys/seal');
    const failed = await run('onboard', 'platform_B', '--name', 'B');
    await vault.unseal();

    expect(failed.exitCode).toBe(1);
    expect(failed.stderr).toContain('VAULT_UNAVAILABLE');
    expect(await json('api-keys', 'list', 'platform_B')).toEqual([]);

    expect(await json('onboard', 'platform_B', '--name', 'B')).toMatchObject({
      created: false,
      signingKey: { keyId: 'platform_B_signing_key_v1', status: 'active' },
      apiKey: expect.stringMatching(/^pfaas_/),
    });
  });

  it('межі: змінює лише вказану', async () => {
    const [b, draws] = await json('platforms', 'list');
    await ok('platforms', 'limits', 'platform_draws', '--max-rolls', '200000');

    expect(await json('platforms', 'list')).toEqual([
      b,
      { ...draws, maxRollsLimit: 200_000 },
    ]);
  });

  it('ротація й відкликання ключа підпису', async () => {
    const list = () => ok('signing-keys', 'list', 'platform_draws');
    await ok('signing-keys', 'certify', 'platform_draws', '2');

    const refused = await run('signing-keys', 'revoke', 'platform_draws', '1');
    expect(refused.exitCode).toBe(2);
    expect(refused.stderr).toContain('platform_draws_signing_key_v2');
    expect(await list()).not.toContain('відкликаний');

    await ok('signing-keys', 'revoke', 'platform_draws', '1', '--yes');
    expect(await list()).toMatch(/^1 +відкликаний .*\n2 +чинний .* 36[45] /m);

    const wrong = await run('signing-keys', 'certify', 'platform_draws', '9');
    expect([wrong.exitCode, wrong.stderr]).toEqual([
      1,
      expect.stringContaining('version is 3 (KEY_VERSION_CONFLICT)'),
    ]);
  });

  it('заміна API-ключа: видати новий, відкликати старий', async () => {
    const [old] = await json('api-keys', 'list', 'platform_draws');
    const args = ['platform_draws', '--label', 'сервер 2'];
    const { apiKey } = await json('api-keys', 'issue', ...args);
    await ok('api-keys', 'revoke', 'platform_draws', old.apiKeyId, '--yes');

    expect(await isActive(apiKey)).toBe(true);
    const list = await ok('api-keys', 'list', 'platform_draws');
    expect(list).toMatch(/main .* відкликаний .*\n.* сервер 2 .* чинний$/m);
    expect(list).not.toContain('pfaas_');
  });

  it('хибні дані: пояснення сервісу видно', async () => {
    const { exitCode, stderr } = await run('onboard', 'draws', '--name', 'x');

    expect(exitCode).toBe(1);
    expect(stderr).toContain('platformId');
  });
});
