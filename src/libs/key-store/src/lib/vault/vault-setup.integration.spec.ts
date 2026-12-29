import { Logger } from '@nestjs/common';
import { sha256Utf8 } from '@pfaas/crypto-core';
import { SERVER_SEED } from '@pfaas/test-vectors';
import { Registry } from '@prometheus-io/client';
import { startVault, type VaultTestServer } from '../../testing/vault-server';
import { VaultClient } from './vault-client';
import { type VaultConfig, type VaultService } from './vault-config';
import { VaultKeyStore } from './vault-key-store';

const INIT = ['sh', '/vault/setup/init.sh'];
const ISSUE = ['sh', '/vault/setup/issue-credentials.sh'];
const KEY = 'platform_A_signing_key_v1';

let vault: VaultTestServer;
const clients: VaultClient[] = [];

async function connect(service: VaultService): Promise<VaultClient> {
  const client = new VaultClient(
    await vault.configFor(service),
    new Registry(),
  );
  clients.push(client);
  await client.connect();
  return client;
}

/** Вхід через AppRole. Повертає лише статус */
async function logIn({ address, roleId, secretId }: VaultConfig) {
  const response = await fetch(`${address}/v1/auth/approle/login`, {
    method: 'POST',
    body: JSON.stringify({ role_id: roleId, secret_id: secretId }),
  });
  return response.status;
}

const pfaasKeys = () =>
  Promise.all(
    ['root_signing_key', 'seed_encryption_key'].map((name) =>
      vault.asRoot('GET', `transit/keys/${name}`),
    ),
  );

beforeAll(async () => {
  Logger.overrideLogger(false);
  vault = await startVault();
}, 180_000);

afterAll(async () => {
  clients.forEach((client) => client.onApplicationShutdown());
  await vault?.stop();
}, 60_000);

// startVault() уже один раз виконав init.sh: далі перевіряється його результат
describe('infra/vault', () => {
  describe('init.sh', () => {
    it('створює обидва ключі, які не можна ні вивантажити, ні видалити (10 §3)', async () => {
      const locked = {
        exportable: false,
        allow_plaintext_backup: false,
        deletion_allowed: false,
      };
      await expect(pfaasKeys()).resolves.toMatchObject([
        { name: 'root_signing_key', type: 'ed25519', ...locked },
        { name: 'seed_encryption_key', type: 'aes256-gcm96', ...locked },
      ]);
    });

    it('повторний запуск: ключі ті самі, видані облікові дані діють', async () => {
      const config = await vault.configFor('core-api');
      const keys = await pfaasKeys();

      await vault.exec(...INIT);

      await expect(pfaasKeys()).resolves.toEqual(keys);
      await expect(logIn(config)).resolves.toBe(200);
    });

    it('політики й ролі, змінені вручну, повертає до стану репозиторію', async () => {
      const policyPath = 'sys/policies/acl/core-api';
      const rolePath = 'auth/approle/role/core-api';
      const { policy } = await vault.asRoot('GET', policyPath);
      await vault.asRoot('POST', policyPath, {
        policy: 'path "*" { capabilities = ["read", "update"] }',
      });
      await vault.asRoot('POST', rolePath, {
        token_policies: ['core-api', 'onboarding-service'],
        token_ttl: '30h',
        token_max_ttl: '300h',
      });

      await vault.exec(...INIT);

      await expect(vault.asRoot('GET', policyPath)).resolves.toMatchObject({
        policy,
      });
      await expect(vault.asRoot('GET', rolePath)).resolves.toMatchObject({
        token_policies: ['core-api'],
        token_ttl: 60 * 60,
        token_max_ttl: 4 * 60 * 60,
      });
    });
  });

  // Дозволене перевіряє контракт у vault-key-store.integration.spec.ts
  describe('onboarding-service не може', () => {
    let onboarding: VaultClient;

    beforeAll(async () => {
      onboarding = await connect('onboarding-service');
      await new VaultKeyStore(onboarding).createSigningKey(KEY);
    });

    const newKey = 'transit/keys/platform_B_signing_key_v1';
    it.each<[string, string, object]>([
      [
        'створити ключ, який можна вивантажити',
        newKey,
        { type: 'ed25519', exportable: true },
      ],
      ['створити ключ підпису іншого типу', newKey, { type: 'aes256-gcm96' }],
      [
        'імпортувати ключ, відомий комусь поза Vault',
        `${newKey}/import`,
        { type: 'ed25519', ciphertext: 'x' },
      ],
      [
        'дозволити вивантаження наявного ключа',
        `transit/keys/${KEY}/config`,
        { exportable: true },
      ],
      ['ротувати ключ усередині Vault', `transit/keys/${KEY}/rotate`, {}],
      [
        'дозволити видалення root-ключа',
        'transit/keys/root_signing_key/config',
        { deletion_allowed: true },
      ],
    ])('%s', async (_, path, body) => {
      await expect(onboarding.request('POST', path, body)).rejects.toThrow(
        'check the policy',
      );
    });
  });

  describe('облікові дані сервісів', () => {
    it('новий secret_id не скасовує попереднього: заміна без зупинки', async () => {
      const previous = await vault.configFor('core-api');
      const next = await vault.configFor('core-api');

      expect(next.roleId).toBe(previous.roleId);
      expect(next.secretId).not.toBe(previous.secretId);
      expect([await logIn(previous), await logIn(next)]).toEqual([200, 200]);
    });

    it('друкує лише рядки для .env, для кожного названого сервісу', async () => {
      const output = await vault.exec(
        ...ISSUE,
        'core-api',
        'onboarding-service',
      );

      const uuid = '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}';
      const names = [
        'CORE_API_VAULT_ROLE_ID',
        'CORE_API_VAULT_SECRET_ID',
        'ONBOARDING_VAULT_ROLE_ID',
        'ONBOARDING_VAULT_SECRET_ID',
      ];
      expect(output).toMatch(
        new RegExp(`^${names.map((name) => `${name}=${uuid}\\n`).join('')}$`),
      );
    });

    it.each([
      ['невідомий сервіс', ['draws-api'], 'unknown service draws-api'],
      ['без назви сервісу', [], 'Usage'],
    ])('%s – помилка', async (_, args, message) => {
      await expect(vault.exec(...ISSUE, ...args)).rejects.toThrow(message);
    });

    it('хибні secret_id не блокують роль: правильний далі діє', async () => {
      const config = await vault.configFor('core-api');
      for (let i = 0; i < 10; i += 1) {
        await expect(
          logIn({ ...config, secretId: `wrong-${i}` }),
        ).resolves.toBe(400);
      }

      await expect(logIn(config)).resolves.toBe(200);
    });
  });

  it('аудит-лог: видно хто, чим і скільки підписав, а секретів немає (10 §11)', async () => {
    await new VaultKeyStore(
      await connect('onboarding-service'),
    ).createSigningKey(KEY);
    const config = await vault.configFor('core-api');
    const client = new VaultClient(config, new Registry());
    clients.push(client);
    const coreApi = new VaultKeyStore(client);
    await coreApi.signBatch(KEY, ['a', 'b', 'c'].map(sha256Utf8));
    await coreApi.decryptSeed(await coreApi.encryptSeed(SERVER_SEED));

    const log = await vault.exec('cat', '/vault/logs/audit.log');
    const entries = log
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const responsesTo = (path: string) =>
      entries.filter(
        ({ type, request }) => type === 'response' && request.path === path,
      );

    const signed = responsesTo(`transit/sign/${KEY}`);
    expect(signed).toHaveLength(1);
    expect(signed[0].auth.metadata).toMatchObject({ role_name: 'core-api' });
    expect(signed[0].request.data.batch_input).toHaveLength(3);

    // Аудит увімкнено раніше, ніж створено ключі: перший запис про root-ключ – не читання
    expect(responsesTo('transit/keys/root_signing_key')[0]).toMatchObject({
      request: { operation: 'update' },
    });

    expect(responsesTo('transit/decrypt/seed_encryption_key')).toHaveLength(1);
    const seedInBase64 = Buffer.from(SERVER_SEED).toString('base64');
    for (const secret of [SERVER_SEED, seedInBase64, config.secretId]) {
      expect(log).not.toContain(secret);
    }
  });

  it('після перезапуску Vault розпечатується сам, ключі й облікові дані ті самі', async () => {
    const config = await vault.configFor('core-api');
    const keys = await pfaasKeys();

    await vault.restart();

    await expect(pfaasKeys()).resolves.toEqual(keys);
    const { address } = await vault.configFor('core-api');
    await expect(logIn({ ...config, address })).resolves.toBe(200);
  }, 60_000);

  it('init.sh друкує публічний root-ключ у hex, і після rotate – той самий', async () => {
    const [rootKey] = await pfaasKeys();
    const hex = Buffer.from(rootKey.keys['1'].public_key, 'base64').toString(
      'hex',
    );
    const lastLine = `\nPFAAS_ROOT_PUBLIC_KEY=${hex}\n`;
    expect((await vault.exec(...INIT)).endsWith(lastLine)).toBe(true);

    await vault.asRoot('POST', 'transit/keys/root_signing_key/rotate');
    expect((await vault.exec(...INIT)).endsWith(lastLine)).toBe(true);
  });

  // Останнім: дозвіл на вивантаження у Vault уже не забрати
  it('root-ключ можна вивантажити – init.sh зупиняється з помилкою', async () => {
    await vault.asRoot('POST', 'transit/keys/root_signing_key/config', {
      exportable: true,
    });

    await expect(vault.exec(...INIT)).rejects.toThrow(
      'key root_signing_key must have exportable=false, but it is true',
    );
  });
});
