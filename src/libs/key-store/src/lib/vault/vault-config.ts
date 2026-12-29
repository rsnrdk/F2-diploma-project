/** Сервіс ядра. Назва збігається з його політикою у Vault (10 §8, infra/vault/policies) */
export type VaultService = 'core-api' | 'onboarding-service';

export interface VaultConfig {
  /** Напр. https://vault.internal:8200, без скісної риски в кінці */
  readonly address: string;
  readonly roleId: string;
  readonly secretId: string;
  /** Скільки чекати на Vault. Увесь цей час roll() тримає блокування пари (10 §9) */
  readonly timeoutMs: number;
}

// Vault з infra/compose. 127.0.0.1, а не localhost: на Windows localhost спершу означає ::1
const DEFAULT_ADDRESS = 'http://127.0.0.1:8200';
const DEFAULT_TIMEOUT_MS = '2000';

// Імена різні, як і в паролів ролей бази: локально обидва сервіси читають один .env
const VARIABLE_PREFIXES: Record<VaultService, string> = {
  'core-api': 'CORE_API',
  'onboarding-service': 'ONBOARDING',
};

/** Помилка в налаштуваннях зупиняє запуск, а не чекає на перший roll() */
export function vaultConfigFromEnv(service: VaultService): VaultConfig {
  const prefix = VARIABLE_PREFIXES[service];
  return {
    address: addressFromEnv(),
    roleId: required(`${prefix}_VAULT_ROLE_ID`),
    secretId: required(`${prefix}_VAULT_SECRET_ID`),
    timeoutMs: timeoutFromEnv(),
  };
}

function required(variable: string): string {
  const value = process.env[variable];
  if (!value) {
    throw new Error(`${variable} is not set`);
  }
  return value;
}

function addressFromEnv(): string {
  const text = process.env['VAULT_ADDR'] || DEFAULT_ADDRESS;
  // Без схеми ("vault:8200") URL теж «правильний», але зі схемою vault:
  if (!URL.canParse(text) || !/^https?:$/.test(new URL(text).protocol)) {
    throw new Error('VAULT_ADDR must be an http:// or https:// URL');
  }
  return text.replace(/\/+$/, '');
}

function timeoutFromEnv(): number {
  const text = process.env['VAULT_TIMEOUT_MS'] || DEFAULT_TIMEOUT_MS;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1 || value > 60_000) {
    throw new Error(`VAULT_TIMEOUT_MS must be 1..60000, got "${text}"`);
  }
  return value;
}
