import { rateLimitsFromEnv } from './rate-limits';

describe('rateLimitsFromEnv', () => {
  const original = process.env;

  beforeEach(() => {
    process.env = {};
  });

  afterAll(() => {
    process.env = original;
  });

  it('без налаштувань – стандартні ліміти', () => {
    expect(rateLimitsFromEnv()).toEqual({
      platformPerSecond: 100,
      publicPerMinute: 60,
      badKeyPerMinute: 20,
    });
  });

  it('кожен ліміт змінює своя змінна', () => {
    process.env['RATE_LIMIT_PLATFORM_PER_SECOND'] = '500';
    process.env['RATE_LIMIT_PUBLIC_PER_MINUTE'] = '7';
    process.env['RATE_LIMIT_BAD_KEY_PER_MINUTE'] = '3';

    expect(rateLimitsFromEnv()).toEqual({
      platformPerSecond: 500,
      publicPerMinute: 7,
      badKeyPerMinute: 3,
    });
  });

  it.each(['0', '-5', '1.5', 'сто', '100/s', 'Infinity'])(
    'значення "%s" зупиняє запуск',
    (value) => {
      process.env['RATE_LIMIT_PLATFORM_PER_SECOND'] = value;

      expect(rateLimitsFromEnv).toThrow('RATE_LIMIT_PLATFORM_PER_SECOND');
    },
  );
});
