import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Histogram, type Registry } from '@prometheus-io/client';
import { KeyStoreUnavailableError } from '../errors';
import { type VaultConfig } from './vault-config';

/** Vault не відповів – наступна спроба входу у фоні через стільки */
const RETRY_LOGIN_MS = 5_000;

/**
 * Vault відхилив role_id / secret_id – стільки не пробуємо знову: вони прочитані на старті,
 * тож повтор нічого не дасть. А у Vault, де блокування не вимкнено (infra/vault/init.sh це
 * робить), 5 хибних спроб зупинили б і репліки з правильним secret_id
 */
const REJECTED_PAUSE_MS = 5 * 60_000;
const CREDENTIALS_REJECTED =
  'Vault rejected role_id / secret_id, attempts are paused for 5 minutes';

/**
 * 403 на щойно отриманий токен означає, що справа не в токені, а в політиці. Без цієї межі
 * кожен заборонений запит створював би у Vault новий токен
 */
const FRESH_TOKEN_MS = 1_000;

const DAY_MS = 24 * 60 * 60_000;

interface Token {
  readonly value: string;
  readonly ttlMs: number;
  readonly issuedAt: number;
  readonly expiresAt: number;
}

interface VaultReply {
  readonly status: number;
  /** Корисна частина відповіді. Для помилки – порожній об'єкт */
  readonly data: Readonly<Record<string, unknown>>;
  /** Тексти помилок Vault: лише для порівняння, не для логів */
  readonly errors: readonly string[];
  readonly auth?: { readonly client_token: string; lease_duration: number };
}

type Method = 'GET' | 'POST';

/**
 * Зв'язок із Vault: HTTP, вхід через AppRole, поновлення токена, таймаути (10 §9).
 * Про ключі й seed'и не знає нічого, це справа VaultKeyStore.
 *
 * Повторів тут немає, крім одного після 403: запит іде зсередини транзакції roll(), яка
 * тримає блокування пари. Повторює платформа, з тим самим expectedNonce (11 §6)
 */
export class VaultClient implements OnApplicationShutdown {
  private readonly logger = new Logger(VaultClient.name);

  // # – справжня приватність JavaScript: secret_id і токена не видно в console.log
  readonly #config: VaultConfig;
  readonly #duration: Histogram<'operation' | 'status'>;
  #token: Token | undefined;
  #loginInProgress: Promise<Token> | undefined;
  #loginPausedUntil = 0;
  /** Причина останньої невдачі входу. Та сама вдруге в лог не пишеться */
  #loginProblem: string | undefined;
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(config: VaultConfig, registry: Registry) {
    this.#config = config;
    // Окремо від тривалості запитів: видно, хто повільний – Vault чи ми (11 §9)
    this.#duration = new Histogram({
      name: 'vault_request_duration_seconds',
      help: 'Vault request duration by operation and status code or failure reason',
      labelNames: ['operation', 'status'],
      buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2],
      registers: [registry],
    });
  }

  /**
   * Перший вхід. Якщо Vault недоступний, сервіс однаково стартує: /verify і публічний реєстр
   * мають працювати без нього (11 §7), а вхід далі повторюється у фоні
   */
  async connect(): Promise<void> {
    try {
      await this.#logIn();
    } catch {
      // Про причину вже написав #logIn
      this.#schedule(RETRY_LOGIN_MS, () => this.connect());
    }
  }

  /**
   * Запит до Vault від імені сервісу. Відповіді 4xx повертає: що вони означають, залежить
   * від операції. Решта невдач – KeyStoreUnavailableError
   */
  async request(
    method: Method,
    path: string,
    body?: object,
  ): Promise<VaultReply> {
    // Один відлік на запит і його повтор
    const signal = AbortSignal.timeout(this.#config.timeoutMs);
    const token = this.#token ?? (await this.#logIn());

    let reply = await this.#send(method, path, { body, token, signal });
    if (reply.status === 403) {
      const newToken = await this.#replace(token);
      if (newToken !== undefined) {
        reply = await this.#send(method, path, {
          body,
          token: newToken,
          signal,
        });
      }
    }

    if (reply.status === 403) {
      throw new KeyStoreUnavailableError(
        `Vault denied ${method} ${path}: check the policy of this service`,
      );
    }
    if (reply.status === 429 || reply.status >= 500) {
      throw new KeyStoreUnavailableError(
        `Vault answered ${reply.status} to ${method} ${path}`,
      );
    }
    return reply;
  }

  /** Vault розпечатаний, а в нас є дійсний токен: інакше перший же roll() отримав би 503 */
  async isHealthy(): Promise<boolean> {
    if (this.#token === undefined || this.#token.expiresAt <= Date.now()) {
      return false;
    }
    try {
      // Резервний вузол кластера теж придатний: він сам передає запити лідеру
      const { status } = await this.#send(
        'GET',
        'sys/health?standbyok=true&perfstandbyok=true',
        { signal: AbortSignal.timeout(this.#config.timeoutMs) },
      );
      return status === 200;
    } catch {
      return false;
    }
  }

  onApplicationShutdown(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  /** Новий токен замість відхиленого, або undefined, якщо новий вхід нічого не дасть */
  async #replace(rejected: Token): Promise<Token | undefined> {
    if (this.#token !== undefined && this.#token.value !== rejected.value) {
      return this.#token; // паралельний запит уже ввійшов
    }
    if (Date.now() - rejected.issuedAt < FRESH_TOKEN_MS) {
      return undefined;
    }
    return this.#logIn();
  }

  /** Скільки б запитів не чекало на вхід, він один */
  #logIn(): Promise<Token> {
    this.#loginInProgress ??= this.#requestToken()
      .then((token) => {
        if (this.#loginProblem !== undefined) {
          this.#loginProblem = undefined;
          this.logger.log('Logged in to Vault again');
        }
        return token;
      })
      .catch((error: unknown) => {
        const problem = error instanceof Error ? error.message : 'unknown';
        if (problem !== this.#loginProblem) {
          this.#loginProblem = problem;
          this.logger.warn(`Cannot log in to Vault: ${problem}`);
        }
        throw error;
      })
      .finally(() => {
        this.#loginInProgress = undefined;
      });
    return this.#loginInProgress;
  }

  async #requestToken(): Promise<Token> {
    if (Date.now() < this.#loginPausedUntil) {
      throw new KeyStoreUnavailableError(CREDENTIALS_REJECTED);
    }

    const { roleId, secretId, timeoutMs } = this.#config;
    const { status, auth } = await this.#send('POST', 'auth/approle/login', {
      body: { role_id: roleId, secret_id: secretId },
      // Свій відлік: на цей вхід можуть чекати кілька запитів
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (status === 400 || status === 403) {
      this.#loginPausedUntil = Date.now() + REJECTED_PAUSE_MS;
      throw new KeyStoreUnavailableError(CREDENTIALS_REJECTED);
    }
    if (auth === undefined) {
      throw new KeyStoreUnavailableError(`Vault answered ${status} to login`);
    }

    const issuedAt = Date.now();
    const ttlMs = auth.lease_duration * 1000;
    const token = {
      value: auth.client_token,
      ttlMs,
      issuedAt,
      expiresAt: issuedAt + ttlMs,
    };
    this.#use(token);
    return token;
  }

  #use(token: Token): void {
    this.#token = token;
    // Нижня межа – від безперервних поновлень, верхня – бо setTimeout не вміє понад 24 дні
    const delay = Math.min(Math.max((token.ttlMs * 2) / 3, 1_000), DAY_MS);
    this.#schedule(delay, () => this.#renew(token));
  }

  async #renew(token: Token): Promise<void> {
    const reply = await this.#send('POST', 'auth/token/renew-self', {
      token,
      signal: AbortSignal.timeout(this.#config.timeoutMs),
    }).catch(() => undefined);

    // Біля token_max_ttl Vault поновлює на дедалі коротший час. Тоді, як і після невдалого
    // поновлення, входимо заново. Старий токен працює, поки не з'явиться новий
    const ttlMs = (reply?.auth?.lease_duration ?? 0) * 1000;
    if (ttlMs < token.ttlMs) {
      await this.connect();
      return;
    }
    // За час поновлення інший запит міг увійти заново – тоді цей токен уже не потрібен
    if (this.#token?.value === token.value) {
      this.#use({ ...token, expiresAt: Date.now() + ttlMs });
    }
  }

  #schedule(delayMs: number, action: () => Promise<void>): void {
    clearTimeout(this.#timer);
    if (!this.#stopped) {
      // unref: таймер не заважає процесу завершитися
      this.#timer = setTimeout(() => void action(), delayMs).unref();
    }
  }

  async #send(
    method: Method,
    path: string,
    options: { body?: object; token?: Token; signal: AbortSignal },
  ): Promise<VaultReply> {
    const { body, token, signal } = options;
    const stopTimer = this.#duration.startTimer({
      operation: operationOf(path),
    });
    try {
      const response = await fetch(`${this.#config.address}/v1/${path}`, {
        method,
        headers: token && { 'X-Vault-Token': token.value },
        body: body && JSON.stringify(body),
        signal,
        // Токен і seed не підуть на адресу з чужого Location
        redirect: 'error',
      });
      const text = await response.text();
      const { data, errors, auth } = text === '' ? {} : JSON.parse(text);
      stopTimer({ status: response.status });
      return {
        status: response.status,
        data: data ?? {},
        errors: errors ?? [],
        auth: auth ?? undefined,
      };
    } catch (error) {
      const reason = failureReason(error);
      stopTimer({ status: reason });
      throw new KeyStoreUnavailableError(
        `Vault ${method} ${path} failed: ${reason}`,
      );
    }
  }
}

/**
 * transit/sign/platform_A_signing_key_v1 → transit/sign. Назви ключа в мітці немає: інакше
 * метрик було б стільки, скільки ключів
 */
function operationOf(path: string): string {
  return path.split(/[/?]/, 2).join('/');
}

/**
 * Лише код, без тексту помилки: JSON.parse цитує в ньому шматок відповіді, а там може бути
 * розшифрований seed
 */
function failureReason(error: unknown): string {
  const { name, cause } = error as { name: string; cause?: { code?: string } };
  if (name === 'TimeoutError') {
    return 'timeout';
  }
  return cause?.code ?? 'unexpected response'; // ECONNREFUSED, ENOTFOUND, код помилки TLS…
}
