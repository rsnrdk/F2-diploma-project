import { coreDbConnectionFromEnv } from './connection-from-env';

describe('coreDbConnectionFromEnv', () => {
  const original = process.env;

  beforeEach(() => {
    process.env = {}; // тест не залежить від змінних цієї машини
  });

  afterAll(() => {
    process.env = original;
  });

  it('без налаштувань – локальний PostgreSQL з compose, роль і пароль свої', () => {
    process.env['CORE_API_DB_PASSWORD'] = 'api-secret';
    process.env['ONBOARDING_DB_PASSWORD'] = 'onboarding-secret';

    expect(coreDbConnectionFromEnv('core_api', 'core-api')).toEqual({
      host: '127.0.0.1',
      port: 5433,
      database: 'core',
      username: 'core_api',
      password: 'api-secret',
      applicationName: 'core-api',
    });
    expect(coreDbConnectionFromEnv('onboarding', 'x').password).toBe(
      'onboarding-secret',
    );
  });

  it('адресу бази можна змінити', () => {
    process.env['CORE_OWNER_DB_PASSWORD'] = 'x';
    process.env['CORE_DB_HOST'] = 'db.internal';
    process.env['CORE_DB_PORT'] = '6000';
    process.env['CORE_DB_NAME'] = 'core_test';

    expect(coreDbConnectionFromEnv('core_owner', 'x')).toMatchObject({
      host: 'db.internal',
      port: 6000,
      database: 'core_test',
    });
  });

  it.each([undefined, ''])(
    'пароль %j – помилка з назвою змінної, а не спроба без пароля',
    (password) => {
      if (password !== undefined) {
        process.env['CORE_API_DB_PASSWORD'] = password;
      }

      expect(() => coreDbConnectionFromEnv('core_api', 'x')).toThrow(
        'CORE_API_DB_PASSWORD is not set',
      );
    },
  );
});
