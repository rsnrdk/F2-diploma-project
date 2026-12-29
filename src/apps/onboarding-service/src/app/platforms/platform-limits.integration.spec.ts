import { PlatformEntity } from '@pfaas/core-db';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type OnboardingTestApp,
  startOnboarding,
} from '../../testing/onboarding-test-app';

const DEFAULTS = {
  maxRolls: 1000,
  maxAgeSeconds: 86_400,
  maxRollsLimit: 10_000,
  maxAgeSecondsLimit: 604_800,
  requestsPerSecond: 100,
};
const DEFAULT_LIMITS = {
  maxRollsLimit: 10_000,
  maxAgeSecondsLimit: 604_800,
  requestsPerSecond: 100,
};

describe('PUT /platforms/{platformId}/limits (04, крок 5; 11 §8)', () => {
  let onboarding: OnboardingTestApp;

  beforeAll(async () => {
    onboarding = await startOnboarding();
    for (const name of ['A', 'B']) {
      await onboarding.request('POST', '/platforms', {
        platformId: `platform_${name}`,
        name,
      });
    }
  }, 180_000);

  afterAll(async () => {
    await onboarding?.stop();
  }, 60_000);

  const platforms = () => onboarding.owner.getRepository(PlatformEntity);
  const stored = (platformId: string) =>
    platforms().findOneByOrFail({ platformId });
  const setLimits = (body: unknown, platformId = 'platform_A') =>
    onboarding.request('PUT', `/platforms/${platformId}/limits`, body);

  beforeEach(async () => {
    await platforms().update({ platformId: 'platform_A' }, DEFAULTS);
  });

  it('розширення: стелі нові, політика та сама, інша платформа не зачеплена', async () => {
    const limits = {
      maxRollsLimit: 200_000,
      maxAgeSecondsLimit: 1_209_600,
      requestsPerSecond: 500,
    };
    const { status, body } = await setLimits(limits);

    expect(status).toBe(200);
    expect(body).toEqual({
      platformId: 'platform_A',
      name: 'A',
      ...DEFAULTS,
      ...limits,
      createdAt: expect.any(String),
    });
    expect((await setLimits(limits)).body).toEqual(body); // повтор нічого не змінює
    expect(await stored('platform_A')).toMatchObject(limits);
    expect(await stored('platform_B')).toMatchObject(DEFAULTS);
  });

  it('нижча стеля опускає політику разом із собою', async () => {
    const { body } = await setLimits({
      ...DEFAULT_LIMITS,
      maxRollsLimit: 400,
      maxAgeSecondsLimit: 3600,
    });

    expect(body).toMatchObject({
      maxRolls: 400,
      maxRollsLimit: 400,
      maxAgeSeconds: 3600,
      maxAgeSecondsLimit: 3600,
    });
  });

  it('політику, нижчу за нову стелю, не чіпає', async () => {
    const { body } = await setLimits({
      ...DEFAULT_LIMITS,
      maxRollsLimit: 5000,
    });

    expect(body).toMatchObject({ maxRolls: 1000, maxAgeSeconds: 86_400 });
  });

  it('політику щойно змінила платформа: стеля рахується від нового значення', async () => {
    // Платформа вже змінила рядок, але її транзакція ще відкрита
    const platform = onboarding.owner.createQueryRunner();
    await platform.startTransaction();
    try {
      await platform.manager.update(
        PlatformEntity,
        { platformId: 'platform_A' },
        { maxRolls: 9000 },
      );
      const reply = setLimits({ ...DEFAULT_LIMITS, maxRollsLimit: 5000 });
      await waitForBlockedUpdate();
      await platform.commitTransaction();

      expect(await reply).toMatchObject({
        status: 200,
        body: { maxRolls: 5000, maxRollsLimit: 5000 },
      });
    } finally {
      await platform.release();
    }
  });

  it.each([
    [
      'найменші',
      { maxRollsLimit: 1, maxAgeSecondsLimit: 3600, requestsPerSecond: 1 },
    ],
    [
      'найбільші',
      {
        maxRollsLimit: 1_000_000,
        maxAgeSecondsLimit: 2_592_000,
        requestsPerSecond: 10_000,
      },
    ],
  ])('граничні значення приймаються: %s', async (_, limits) => {
    expect(await setLimits(limits)).toMatchObject({
      status: 200,
      body: limits,
    });
  });

  it.each<[string, unknown]>([
    ['без тіла', undefined],
    ['не всі поля', { maxRollsLimit: 200_000 }],
    ['maxRollsLimit 0', { ...DEFAULT_LIMITS, maxRollsLimit: 0 }],
    ['зайвий нуль', { ...DEFAULT_LIMITS, maxRollsLimit: 2_000_000 }],
    ['менше години', { ...DEFAULT_LIMITS, maxAgeSecondsLimit: 3599 }],
    ['понад 30 днів', { ...DEFAULT_LIMITS, maxAgeSecondsLimit: 2_592_001 }],
    ['0 запитів', { ...DEFAULT_LIMITS, requestsPerSecond: 0 }],
    ['забагато запитів', { ...DEFAULT_LIMITS, requestsPerSecond: 10_001 }],
    ['дробове', { ...DEFAULT_LIMITS, requestsPerSecond: 1.5 }],
    ['рядок', { ...DEFAULT_LIMITS, requestsPerSecond: '100' }],
    ['політика замість стель', { ...DEFAULT_LIMITS, maxRolls: 5 }],
  ])('%s – 400, не змінюється нічого', async (_, body) => {
    expect((await setLimits(body)).status).toBe(400);
    expect(await stored('platform_A')).toMatchObject(DEFAULTS);
  });

  it('невідома платформа – 404', async () => {
    expect(await setLimits(DEFAULT_LIMITS, 'platform_ghost')).toMatchObject({
      status: 404,
      body: { code: 'PLATFORM_NOT_FOUND' },
    });
  });

  /** Чекає, поки запит сервісу справді стане в чергу за рядком */
  async function waitForBlockedUpdate(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const waiting = await onboarding.owner.query<object[]>(
        'SELECT 1 FROM pg_locks WHERE NOT granted',
      );
      if (waiting.length > 0) {
        return;
      }
      await sleep(50);
    }
    throw new Error('setLimits is not waiting for the platform row');
  }
});
