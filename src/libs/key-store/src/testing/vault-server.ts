import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { GenericContainer, Wait } from 'testcontainers';
import { ROOT_SIGNING_KEY_ID } from '../lib/key-ids';
import { type VaultConfig, type VaultService } from '../lib/vault/vault-config';

// Та сама версія, що й в infra/compose/compose.yaml
const IMAGE = 'hashicorp/vault:2.2';
const POLICIES = join(__dirname, '../../../../infra/vault/policies');

// Звичайний сервер, а не dev-режим: ключ розпечатування віддає sys/init, а не лог
const SERVER_CONFIG = {
  storage: { inmem: {} },
  listener: { tcp: { address: '0.0.0.0:8200', tls_disable: true } },
  disable_mlock: true,
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type VaultJson = any; // відповіді Vault у тестах читаємо без опису типів

export interface VaultTestServer {
  /** Публічна частина root-ключа PFaaS, 32 байти */
  readonly rootPublicKey: Uint8Array;
  /** Новий secret_id для сервісу. Права – зі справжньої політики з infra/vault */
  configFor(service: VaultService): Promise<VaultConfig>;
  /** Дія адміністратора Vault */
  asRoot(method: string, path: string, body?: object): Promise<VaultJson>;
  /** Після sys/seal. Чекає, поки Vault знову прийматиме запити */
  unseal(): Promise<void>;
  stop(): Promise<void>;
}

/** Справжній Vault у тимчасовому контейнері: ключі, політики й AppRole за 10 §5 і §8 */
export async function startVault(): Promise<VaultTestServer> {
  const container = await new GenericContainer(IMAGE)
    .withCommand(['server'])
    .withAddedCapabilities('IPC_LOCK')
    .withEnvironment({ VAULT_LOCAL_CONFIG: JSON.stringify(SERVER_CONFIG) })
    .withExposedPorts(8200)
    .withWaitStrategy(Wait.forHttp('/v1/sys/seal-status', 8200))
    .start();
  const address = `http://${container.getHost()}:${container.getMappedPort(8200)}`;

  const call = async (
    method: string,
    path: string,
    body?: object,
    token = '',
  ): Promise<VaultJson> => {
    const response = await fetch(`${address}/v1/${path}`, {
      method,
      headers: { 'X-Vault-Token': token },
      body: body && JSON.stringify(body),
    });
    const reply = await response.text();
    if (!response.ok) {
      throw new Error(`Vault ${method} ${path}: ${response.status} ${reply}`);
    }
    return reply === '' ? {} : JSON.parse(reply);
  };

  const init = await call('POST', 'sys/init', {
    secret_shares: 1,
    secret_threshold: 1,
  });
  const asRoot: VaultTestServer['asRoot'] = async (method, path, body) =>
    (await call(method, path, body, init.root_token)).data;

  const unseal = async () => {
    await call('POST', 'sys/unseal', { key: init.keys[0] });
    // Одразу після розпечатування вузол іще кілька миттєвостей не лідер
    for (;;) {
      const { status } = await fetch(`${address}/v1/sys/health`);
      if (status === 200) {
        return;
      }
      await sleep(50);
    }
  };

  await unseal();
  await asRoot('POST', 'sys/mounts/transit', { type: 'transit' });
  await asRoot('POST', 'sys/auth/approle', { type: 'approle' });
  await asRoot('POST', 'transit/keys/seed_encryption_key', {
    type: 'aes256-gcm96',
  });
  const rootKey = await asRoot('POST', `transit/keys/${ROOT_SIGNING_KEY_ID}`, {
    type: 'ed25519',
  });

  return {
    rootPublicKey: Buffer.from(rootKey.keys['1'].public_key, 'base64'),
    asRoot,
    unseal,
    async configFor(service) {
      const policy = await readFile(join(POLICIES, `${service}.hcl`), 'utf8');
      await asRoot('POST', `sys/policies/acl/${service}`, { policy });

      const role = `auth/approle/role/${service}`;
      await asRoot('POST', role, {
        token_policies: [service],
        token_ttl: '1h',
        token_max_ttl: '4h',
      });
      const { role_id } = await asRoot('GET', `${role}/role-id`);
      const { secret_id } = await asRoot('POST', `${role}/secret-id`);
      return { address, roleId: role_id, secretId: secret_id, timeoutMs: 2000 };
    },
    async stop() {
      await container.stop();
    },
  };
}
