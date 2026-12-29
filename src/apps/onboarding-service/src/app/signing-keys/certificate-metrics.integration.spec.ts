import { Logger } from '@nestjs/common';
import { Registry } from '@prometheus-io/client';
import {
  type OnboardingTestApp,
  startOnboarding,
} from '../../testing/onboarding-test-app';

const NAME = 'signing_certificate_valid_until_timestamp_seconds';

describe('метрики onboarding-service (11 §9)', () => {
  let onboarding: OnboardingTestApp;

  beforeAll(async () => {
    onboarding = await startOnboarding();
  }, 180_000);

  afterAll(async () => {
    await onboarding?.stop();
  }, 60_000);

  const scrape = () => onboarding.app.get(Registry).metrics();
  const request = async (method: string, path: string, body?: unknown) => {
    const reply = await onboarding.request(method, path, body);
    expect(reply.status).toBeLessThan(300);
    return reply.body;
  };
  const create = (platformId: string) =>
    request('POST', '/platforms', { platformId, name: 'Test' });
  const certify = async (platformId: string, version: number) =>
    (await request('PUT', `/platforms/${platformId}/signing-keys/${version}`))
      .validUntil as string;
  const revoke = (platformId: string, version: number) =>
    request('POST', `/platforms/${platformId}/signing-keys/${version}/revoke`);

  /** Час із метрики, у мілісекундах. undefined – такої платформи в метриках немає */
  const validUntil = async (platformId: string) => {
    const line = (await scrape())
      .split('\n')
      .find((l) => l.startsWith(`${NAME}{platform_id="${platformId}"}`));
    return line === undefined ? undefined : Number(line.split(' ')[1]) * 1000;
  };

  it('сертифікат: кінець дії найновішого невідкликаного ключа', async () => {
    await create('platform_A');
    expect(await validUntil('platform_A')).toBeUndefined(); // ще не підключено

    const first = await certify('platform_A', 1);
    expect(await validUntil('platform_A')).toBe(Date.parse(first));

    const second = await certify('platform_A', 2);
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first));
    expect(await validUntil('platform_A')).toBe(Date.parse(second));

    await revoke('platform_A', 2); // знову підписує перший
    expect(await validUntil('platform_A')).toBe(Date.parse(first));

    await revoke('platform_A', 1); // підписувати нічим
    expect(await validUntil('platform_A')).toBe(0);
  });

  it('у кожної платформи – своє значення', async () => {
    await create('platform_B');
    await create('platform_C');
    const b = await certify('platform_B', 1);
    await certify('platform_C', 1);
    await revoke('platform_C', 1);

    expect(await validUntil('platform_B')).toBe(Date.parse(b));
    expect(await validUntil('platform_C')).toBe(0);
  });

  it('запити, Vault і справжній пул бази – теж у метриках', async () => {
    const metrics = await scrape();

    expect(metrics).toMatch(
      /http_request_duration_seconds_count\{method="PUT",route="\/platforms\/:platformId\/signing-keys\/:version",status="200"\} \d/,
    );
    expect(metrics).toMatch(
      /vault_request_duration_seconds_count\{operation="transit\/sign",status="200"\} \d/,
    );
    expect(metrics).toMatch(/^db_pool_max_connections 10$/m);
    expect(metrics).toMatch(/^db_pool_used_connections \d/m);
    // Назви платформ – лише там, де вони потрібні
    expect(metrics.replaceAll(new RegExp(`^${NAME}.*$`, 'gm'), '')).not.toMatch(
      /platform_[ABC]/,
    );
  });

  describe('база не відповідає: решта метрик є, значення старі', () => {
    let before: number | undefined;
    let warn: jest.SpyInstance;

    beforeEach(async () => {
      before = await validUntil('platform_B');
      expect(before).toBeGreaterThan(0);
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => {
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Certificate metrics are not updated'),
      );
      warn.mockRestore();
    });

    it('зависла', async () => {
      const blocker = onboarding.owner.createQueryRunner();
      await blocker.startTransaction();
      await blocker.query('LOCK TABLE certified_keys IN ACCESS EXCLUSIVE MODE');

      const startedAt = Date.now();
      const during = await validUntil('platform_B');
      const elapsedMs = Date.now() - startedAt;
      await blocker.rollbackTransaction();
      await blocker.release();

      expect(during).toBe(before);
      expect(elapsedMs).toBeLessThan(4_000); // Prometheus чекає 10 с
    });

    // Останнім: зупиняє базу
    it('зупинена', async () => {
      await onboarding.database.stop();

      expect(await validUntil('platform_B')).toBe(before);
    });
  });
});
