import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { GenericContainer, Wait } from 'testcontainers';
import { ROOT_SIGNING_KEY_ID } from '../lib/key-ids';
import { type VaultConfig, type VaultService } from '../lib/vault/vault-config';

// Та сама версія, що й в infra/compose/compose.yaml
const IMAGE = 'hashicorp/vault:2.2';
const SETUP = join(__dirname, '../../../../infra/vault');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type VaultJson = any; // відповіді Vault у тестах читаємо без опису типів

export interface VaultTestServer {
  /** Публічна частина root-ключа PFaaS, 32 байти */
  readonly rootPublicKey: Uint8Array;
  /** Змінні оточення, з якими сервіс під'єднається до цього Vault. secret_id щоразу новий */
  envFor(service: VaultService): Promise<Record<string, string>>;
  /** Те саме для VaultClient без NestJS */
  configFor(service: VaultService): Promise<VaultConfig>;
  /** Дія адміністратора Vault */
  asRoot(method: string, path: string, body?: object): Promise<VaultJson>;
  /** Команда в контейнері. Код виходу не 0 – виняток із виводом команди */
  exec(...command: string[]): Promise<string>;
  /** Після sys/seal. Чекає, поки Vault знову прийматиме запити */
  unseal(): Promise<void>;
  /** Перезапуск контейнера. Порт може змінитися: старі VaultConfig уже не дійсні */
  restart(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Справжній Vault у тимчасовому контейнері. Запускають і налаштовують його ті самі скрипти
 * з infra/vault, що й у compose, тож тести перевіряють і їх
 */
export async function startVault(): Promise<VaultTestServer> {
  const adminToken = randomUUID();
  const container = await new GenericContainer(IMAGE)
    .withCopyDirectoriesToContainer([{ source: SETUP, target: '/vault/setup' }])
    .withCommand(['sh', '/vault/setup/local/server.sh'])
    .withEnvironment({
      VAULT_ADDR: 'http://127.0.0.1:8200',
      VAULT_TOKEN: adminToken,
    })
    .withExposedPorts(8200)
    .withWaitStrategy(Wait.forLogMessage('Local Vault is ready'))
    .start();
  const address = () =>
    `http://${container.getHost()}:${container.getMappedPort(8200)}`;

  const exec: VaultTestServer['exec'] = async (...command) => {
    const { exitCode, output } = await container.exec(command);
    if (exitCode !== 0) {
      throw new Error(`${command.join(' ')}: exit code ${exitCode}\n${output}`);
    }
    return output;
  };

  const asRoot: VaultTestServer['asRoot'] = async (method, path, body) => {
    const response = await fetch(`${address()}/v1/${path}`, {
      method,
      headers: { 'X-Vault-Token': adminToken },
      body: body && JSON.stringify(body),
    });
    const reply = await response.text();
    if (!response.ok) {
      throw new Error(`Vault ${method} ${path}: ${response.status} ${reply}`);
    }
    return reply === '' ? undefined : JSON.parse(reply).data;
  };

  const credentialsFor = async (service: VaultService) =>
    parseEnv(
      await exec('sh', '/vault/setup/issue-credentials.sh', service),
    ) as Record<string, string>;

  await exec('sh', '/vault/setup/init.sh');
  const rootKey = await asRoot('GET', `transit/keys/${ROOT_SIGNING_KEY_ID}`);

  return {
    rootPublicKey: Buffer.from(rootKey.keys['1'].public_key, 'base64'),
    asRoot,
    exec,
    envFor: async (service) => ({
      VAULT_ADDR: address(),
      ...(await credentialsFor(service)),
    }),
    async configFor(service) {
      const [roleId, secretId] = Object.values(await credentialsFor(service));
      return {
        address: address(),
        roleId: roleId as string,
        secretId: secretId as string,
        timeoutMs: 2000,
      };
    },
    async unseal() {
      await exec(
        'sh',
        '-c',
        'vault operator unseal "$(sed -n "s/^Unseal Key 1: //p" /vault/file/local-init.txt)"',
      );
      // Одразу після розпечатування вузол іще кілька миттєвостей не лідер
      while ((await fetch(`${address()}/v1/sys/health`)).status !== 200) {
        await sleep(50);
      }
    },
    async restart() {
      await container.restart();
    },
    async stop() {
      await container.stop();
    },
  };
}
