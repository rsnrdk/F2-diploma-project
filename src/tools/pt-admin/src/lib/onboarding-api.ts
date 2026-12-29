import type { ApiKeyEntity, PlatformEntity } from '@pfaas/core-db';
import type { CertifiedKey } from '@pfaas/crypto-core';
import { ApiError } from './errors';

/** Сертифікація – це кілька звернень до Vault, кожне до 2 с */
const TIMEOUT_MS = 15_000;

/** Об'єкт після JSON: дати стають рядками */
type AsJson<T> = {
  readonly [K in keyof T]: T[K] extends Date
    ? string
    : T[K] extends Date | null
      ? string | null
      : T[K];
};

// Типи – від сутностей бази: змінилася сутність – tsc покаже, що змінити тут
export type Platform = AsJson<PlatformEntity>;
export type ApiKeyInfo = AsJson<Omit<ApiKeyEntity, 'keyHash'>>;
export type IssuedApiKey = ApiKeyInfo & { readonly apiKey: string };
export type Limits = Pick<
  Platform,
  'maxRollsLimit' | 'maxAgeSecondsLimit' | 'requestsPerSecond'
>;

/**
 * HTTP API onboarding-service. Іншого шляху CLI не має: ні до бази, ні до Vault. Тому всі
 * правила й перевірки – в одному місці, на сервері
 */
export class OnboardingApi {
  // # – щоб токен не потрапив у console.log разом з об'єктом
  readonly #token: string;

  constructor(
    private readonly baseUrl: string,
    token: string,
  ) {
    this.#token = token;
  }

  platforms(): Promise<Platform[]> {
    return this.request('GET', ['platforms']);
  }

  createPlatform(platformId: string, name: string): Promise<Platform> {
    return this.request('POST', ['platforms'], { platformId, name });
  }

  setLimits(platformId: string, limits: Limits): Promise<Platform> {
    return this.request('PUT', ['platforms', platformId, 'limits'], limits);
  }

  signingKeys(platformId: string): Promise<CertifiedKey[]> {
    return this.request('GET', ['platforms', platformId, 'signing-keys']);
  }

  certify(platformId: string, version: string): Promise<CertifiedKey> {
    const path = ['platforms', platformId, 'signing-keys', version];
    return this.request('PUT', path);
  }

  revokeSigningKey(platformId: string, version: string): Promise<CertifiedKey> {
    const path = ['platforms', platformId, 'signing-keys', version, 'revoke'];
    return this.request('POST', path);
  }

  apiKeys(platformId: string): Promise<ApiKeyInfo[]> {
    return this.request('GET', ['platforms', platformId, 'api-keys']);
  }

  issueApiKey(platformId: string, label: string): Promise<IssuedApiKey> {
    const path = ['platforms', platformId, 'api-keys'];
    return this.request('POST', path, { label });
  }

  revokeApiKey(platformId: string, apiKeyId: string): Promise<ApiKeyInfo> {
    const path = ['platforms', platformId, 'api-keys', apiKeyId, 'revoke'];
    return this.request('POST', path);
  }

  private async request<T>(
    method: string,
    path: readonly string[],
    body?: object,
  ): Promise<T> {
    let response: Response;
    let text: string;
    try {
      // encodeURIComponent: «/» чи «..» в аргументі не перетворить адресу на іншу
      const url = `${this.baseUrl}/${path.map(encodeURIComponent).join('/')}`;
      response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.#token}`,
          'Content-Type': 'application/json',
        },
        body: body && JSON.stringify(body),
        redirect: 'error', // токен не піде на чужу адресу
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      throw new ApiError(
        `onboarding-service не відповідає на ${this.baseUrl} (${reasonOf(error)}). Запустити його: npx nx serve onboarding-service`,
      );
    }

    const answer = parseJson(text);
    if (!response.ok || answer === undefined) {
      throw toApiError(response.status, answer);
    }
    return answer as T;
  }
}

function toApiError(status: number, answer: unknown): ApiError {
  if (status === 401) {
    return new ApiError(
      'onboarding-service не прийняв ONBOARDING_ADMIN_TOKEN: у нього інший токен',
    );
  }
  const { code, message } = (answer ?? {}) as {
    code?: string;
    message?: string | string[];
  };
  // Хибні дані сервіс описує списком, по рядку на кожне поле
  const text = [message ?? 'неочікувана відповідь'].flat().join('; ');
  return new ApiError(`${text} (${code ?? `HTTP ${status}`})`, code);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // на цьому порту відповів хтось інший
  }
}

function reasonOf(error: unknown): string {
  const { name, cause } = error as { name: string; cause?: { code?: string } };
  return name === 'TimeoutError' ? 'timeout' : (cause?.code ?? 'network error');
}
