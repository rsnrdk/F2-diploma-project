import { vaultConfigFromEnv } from './vault-config';

describe('vaultConfigFromEnv', () => {
  const original = process.env;

  beforeEach(() => {
    process.env = {
      CORE_API_VAULT_ROLE_ID: 'api-role',
      CORE_API_VAULT_SECRET_ID: 'api-secret',
      ONBOARDING_VAULT_ROLE_ID: 'onboarding-role',
      ONBOARDING_VAULT_SECRET_ID: 'onboarding-secret',
    };
  });

  afterAll(() => {
    process.env = original;
  });

  it('без налаштувань – локальний Vault з compose, 2 секунди, у кожного сервісу своя роль', () => {
    expect(vaultConfigFromEnv('core-api')).toEqual({
      address: 'http://127.0.0.1:8200',
      roleId: 'api-role',
      secretId: 'api-secret',
      timeoutMs: 2000,
    });
    expect(vaultConfigFromEnv('onboarding-service')).toMatchObject({
      roleId: 'onboarding-role',
      secretId: 'onboarding-secret',
    });
  });

  it('адресу й таймаут можна змінити', () => {
    process.env['VAULT_ADDR'] = 'https://vault.internal:8200/';
    process.env['VAULT_TIMEOUT_MS'] = '500';

    expect(vaultConfigFromEnv('core-api')).toMatchObject({
      address: 'https://vault.internal:8200',
      timeoutMs: 500,
    });
  });

  it.each(['CORE_API_VAULT_ROLE_ID', 'CORE_API_VAULT_SECRET_ID'])(
    'немає %s – помилка з назвою змінної',
    (variable) => {
      process.env[variable] = '';

      expect(() => vaultConfigFromEnv('core-api')).toThrow(
        `${variable} is not set`,
      );
    },
  );

  it.each(['vault:8200', 'vault.internal', 'ftp://vault'])(
    'VAULT_ADDR=%s – помилка',
    (address) => {
      process.env['VAULT_ADDR'] = address;

      expect(() => vaultConfigFromEnv('core-api')).toThrow('VAULT_ADDR');
    },
  );

  it.each(['0', '-1', '1.5', 'abc', '60001'])(
    'VAULT_TIMEOUT_MS=%s – помилка, а не запит без таймауту',
    (timeout) => {
      process.env['VAULT_TIMEOUT_MS'] = timeout;

      expect(() => vaultConfigFromEnv('core-api')).toThrow('VAULT_TIMEOUT_MS');
    },
  );
});
