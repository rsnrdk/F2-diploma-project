import {
  type CoreApiTestApp,
  startCoreApi,
} from '../../testing/core-api-test-app';

const DEFAULTS = {
  maxRolls: 1000,
  maxAgeSeconds: 86_400,
  maxRollsLimit: 10_000,
  maxAgeSecondsLimit: 604_800,
  requestsPerSecond: 1000,
};

describe('GET і PUT /policy (04, крок 5)', () => {
  let core: CoreApiTestApp;
  let a: string;
  let b: string;

  beforeAll(async () => {
    core = await startCoreApi({
      controllers: [],
      limits: { platform: 1000, public: 1000, badKey: 1000 },
    });
    a = await core.issue('platform_A');
    b = await core.issue('platform_B');
  }, 180_000);

  afterAll(async () => {
    await core?.stop();
  }, 60_000);

  beforeEach(async () => {
    await core.updatePlatform('platform_A', DEFAULTS);
  });

  const get = async (apiKey: string) => {
    const response = await core.get('/policy', bearer(apiKey));
    return [response.status, await response.json()];
  };
  const put = async (apiKey: string, body?: unknown) => {
    const response = await core.put('/policy', body, bearer(apiKey));
    return [response.status, await response.json()];
  };

  it('платформа бачить свою політику, стелі й ліміт запитів – і нічого зайвого', async () => {
    expect(await get(a)).toEqual([200, DEFAULTS]);
  });

  it('змінює політику; інша платформа лишається зі своєю', async () => {
    const values = { maxRolls: 500, maxAgeSeconds: 7200 };
    const changed = { ...DEFAULTS, ...values };

    expect(await put(a, values)).toEqual([200, changed]);
    expect(await put(a, values)).toEqual([200, changed]); // повтор нічого не змінює
    expect(await get(a)).toEqual([200, changed]);
    expect(await get(b)).toEqual([200, DEFAULTS]);
  });

  it.each([
    ['найменші', { maxRolls: 1, maxAgeSeconds: 3600 }],
    ['рівно стеля', { maxRolls: 10_000, maxAgeSeconds: 604_800 }],
  ])('граничні значення приймаються: %s', async (_, values) => {
    expect(await put(a, values)).toMatchObject([200, values]);
  });

  it.each([
    ['maxRolls', { maxRolls: 10_001, maxAgeSeconds: 7200 }],
    ['maxAgeSeconds', { maxRolls: 500, maxAgeSeconds: 604_801 }],
  ])(
    '%s вище за стелю – 400 POLICY_LIMIT_EXCEEDED, не змінюється нічого',
    async (field, values) => {
      expect(await put(a, values)).toEqual([
        400,
        {
          statusCode: 400,
          code: 'POLICY_LIMIT_EXCEEDED',
          message: `${field} is above the limit set by PFaaS, see GET /policy`,
        },
      ]);
      expect(await get(a)).toEqual([200, DEFAULTS]);
    },
  );

  it('діє стеля саме цієї платформи: розширена приймає більше', async () => {
    const values = { maxRolls: 200_000, maxAgeSeconds: 7200 };
    await core.updatePlatform('platform_A', { maxRollsLimit: 200_000 });

    expect(await put(a, values)).toMatchObject([200, values]);
    expect(await put(b, values)).toMatchObject([400, {}]);
  });

  it.each<[string, unknown]>([
    ['без тіла', undefined],
    ['лише одне поле', { maxRolls: 500 }],
    ['нуль операцій', { maxRolls: 0, maxAgeSeconds: 7200 }],
    ['менше години', { maxRolls: 500, maxAgeSeconds: 3599 }],
    ['дробове', { maxRolls: 1.5, maxAgeSeconds: 7200 }],
    ['рядок', { maxRolls: '500', maxAgeSeconds: 7200 }],
    ['більше за int32', { maxRolls: 2 ** 31, maxAgeSeconds: 7200 }],
    [
      'власна стеля',
      { maxRolls: 500, maxAgeSeconds: 7200, maxRollsLimit: 1_000_000 },
    ],
    [
      'чужий platformId',
      { maxRolls: 500, maxAgeSeconds: 7200, platformId: 'platform_B' },
    ],
  ])('%s – 400, не змінюється нічого', async (_, body) => {
    const [status, error] = await put(a, body);
    expect(status).toBe(400);
    // Не «вище за стелю»: така підказка тут лише збила б з пантелику
    expect(error).not.toHaveProperty('code');
    expect(await get(a)).toEqual([200, DEFAULTS]);
    expect(await get(b)).toEqual([200, DEFAULTS]);
  });

  it('без API-ключа – 401', async () => {
    expect((await core.get('/policy')).status).toBe(401);
    expect(
      (await core.put('/policy', { maxRolls: 1, maxAgeSeconds: 3600 })).status,
    ).toBe(401);
  });
});

function bearer(apiKey: string): Record<string, string> {
  return { authorization: `Bearer ${apiKey}` };
}
