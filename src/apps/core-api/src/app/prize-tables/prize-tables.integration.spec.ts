import {
  CertifiedKeyEntity,
  PlatformEntity,
  PrizeTableEntity,
} from '@pfaas/core-db';
import {
  canonicalHashHex,
  canonicalJson,
  type CertifiedKey,
  configHashHex,
  decodeBase64,
  decodeHex,
  isKeyValidAt,
  type JsonObject,
  parseModelConfig,
  prepareConfig,
  verifyCertificate,
  verifyHash,
} from '@pfaas/crypto-core';
import { PRIZE_TABLE, PRIZE_TABLE_REQUEST } from '@pfaas/test-vectors';
import type { DataSource, Repository } from 'typeorm';
import {
  type CoreApiTestApp,
  startCoreApi,
} from '../../testing/core-api-test-app';

const MINUTE = 60_000;

/** По одній правильній конфігурації на кожен адаптер (08) */
const MODELS: Record<string, JsonObject> = {
  weighted_table: PRIZE_TABLE_REQUEST,
  threshold: {
    gameType: 'threshold',
    adapterVersion: 1,
    range: 10_000,
    margin: 100,
    minWinCount: 100,
    maxWinCount: 9800,
  },
  binary: { gameType: 'binary', adapterVersion: 1, multiplier: 19_800 },
  sector: {
    gameType: 'sector',
    adapterVersion: 1,
    sectors: 37,
    payoutBase: 36,
    allowedSelectionSizes: [1, 2, 3, 4, 6, 12, 18],
  },
  shuffle: {
    gameType: 'shuffle',
    adapterVersion: 1,
    prizes: [
      { rank: 1, prizeId: 'laptop', name: 'Ноутбук' },
      { rank: 2, prizeId: 'phone', name: 'Телефон' },
    ],
  },
};

/** Найпростіша конфігурація; multiplier розрізняє версії */
const binary = (gameId: string, multiplier = 19_800): JsonObject => ({
  ...MODELS['binary'],
  gameId,
  multiplier,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = [number, any]; // у тестах читаємо відповіді без опису типів

describe('Конфігурації моделей і публічний реєстр (03, 07 §1)', () => {
  let core: CoreApiTestApp;
  let onboarding: DataSource;
  let rows: Repository<PrizeTableEntity>;
  let a: string;
  let b: string;

  beforeAll(async () => {
    core = await startCoreApi({
      controllers: [],
      limits: { platform: 1000, public: 10_000, badKey: 1000 },
    });
    onboarding = await core.database.connect('onboarding');
    rows = (await core.database.connect('core_api')).getRepository(
      PrizeTableEntity,
    );
    await core.certify('platform_A', 1);
    await core.certify('platform_B', 1);
    a = await core.issue('platform_A');
    b = await core.issue('platform_B');
  }, 180_000);

  afterAll(async () => {
    await core?.stop();
  }, 60_000);

  // Не response.json(): він створює об'єкти поза середовищем Jest, з іншим Object.prototype,
  // і canonicalJson їх не приймає
  const reply = async (response: Response): Promise<Reply> => [
    response.status,
    JSON.parse(await response.text()),
  ];
  const register = async (body: unknown, apiKey = a) =>
    reply(
      await core.post('/prize-tables', body, {
        authorization: `Bearer ${apiKey}`,
      }),
    );
  /** Без API-ключа: так читає реєстр будь-хто */
  const read = async (path: string) => reply(await core.get(path));
  const table = (prizeTableId: string, platformId = 'platform_A') =>
    read(`/platforms/${platformId}/prize-tables/${prizeTableId}`);
  const inMinutes = (minutes: number) =>
    new Date(Date.now() + minutes * MINUTE).toISOString();

  describe('перша версія', () => {
    it('таблиця з 03: похідні поля й метадані додає PFaaS, діє одразу', async () => {
      const [status, registered] = await register(PRIZE_TABLE_REQUEST);

      expect(status).toBe(200);
      expect(registered).toEqual({
        ...PRIZE_TABLE, // разом із probability та expectedReturn
        registeredAt: expect.stringMatching(/^\d{4}-.+\.\d{3}Z$/),
        activeFrom: registered.registeredAt,
        table_hash: configHashHex(registered),
        table_signature: expect.stringMatching(/^[A-Za-z0-9+/]{86}==$/),
        keyId: 'platform_A_signing_key_v1',
        status: 'active',
        supersededAt: null,
      });
      const age = Date.now() - Date.parse(registered.registeredAt);
      expect(Math.abs(age)).toBeLessThan(MINUTE);
      expect(await table('prizes_testname_v1')).toEqual([200, registered]);
    });

    it.each(Object.keys(MODELS))(
      '%s: сторонній перевіряє все від root-ключа до правил моделі',
      async (gameType) => {
        const gameId = `chain-${gameType}`;
        const [status] = await register({ ...MODELS[gameType], gameId });
        expect(status).toBe(200);

        // Далі – лише публічні дані й root-ключ, який верифікатор має в собі
        const [, config] = await table(`${gameId}_v1`);
        const [, certificate] = await read(`/keys/${config.keyId}`);
        expect(verifyCertificate(certificate, core.vault.rootPublicKey)).toBe(
          true,
        );
        expect(certificate.platformId).toBe(config.platformId);
        expect(isKeyValidAt(certificate, config.registeredAt)).toBe(true);
        expect(configHashHex(config)).toBe(config.table_hash);
        expect(isSignedBy(certificate, config)).toBe(true);
        expect(parseModelConfig(config).config).toEqual(
          parseModelConfig(MODELS[gameType] as JsonObject).config,
        );
      },
    );

    it('activeFrom можна задати, але не в минулому', async () => {
      const activeFrom = inMinutes(1); // п'ять хвилин – лише для наступних версій
      expect(await register({ ...binary('later'), activeFrom })).toMatchObject([
        200,
        { activeFrom, status: 'scheduled', supersededAt: null },
      ]);

      expect(
        await register({ ...binary('past'), activeFrom: inMinutes(-1) }),
      ).toMatchObject([400, { code: 'ACTIVE_FROM_TOO_EARLY' }]);
      expect(await rows.countBy({ gameId: 'past' })).toBe(0);
    });

    it('1000 призів із довгими назвами приймаються, понад 1 МБ – 413', async () => {
      const prizes = (count: number) =>
        Array.from({ length: count }, (_, i) => ({
          rank: i + 1,
          prizeId: `prize_${i + 1}`,
          name: 'Ї'.repeat(200),
        }));
      const draw = (count: number) => ({
        ...MODELS['shuffle'],
        gameId: 'big',
        prizes: prizes(count),
      });

      expect(await register(draw(1000))).toMatchObject([
        200,
        { prizeTableId: 'big_v1' },
      ]);
      expect((await register(draw(3000)))[0]).toBe(413);
    });
  });

  describe('наступні версії (03, крок 7)', () => {
    it('вмикається через 5 хвилин, а стара до того моменту діє', async () => {
      await register(binary('next', 19_000));
      const [status, v2] = await register(binary('next', 19_100));

      expect(status).toBe(200);
      expect(v2).toMatchObject({
        prizeTableId: 'next_v2',
        version: 2,
        status: 'scheduled',
        supersededAt: null,
      });
      expect(Date.parse(v2.activeFrom) - Date.parse(v2.registeredAt)).toBe(
        5 * MINUTE,
      );
      expect(await table('next_v1')).toMatchObject([
        200,
        { status: 'active', supersededAt: v2.activeFrom },
      ]);
    });

    it('раніше, ніж через 5 хвилин, – 400 із найранішим дозволеним часом', async () => {
      await register(binary('early', 19_000));
      const [status, error] = await register({
        ...binary('early', 19_100),
        activeFrom: inMinutes(4.9),
      });

      expect(status).toBe(400);
      expect(error.code).toBe('ACTIVE_FROM_TOO_EARLY');
      const [earliest] = /\d{4}-\S+Z/.exec(error.message) as RegExpExecArray;
      const delay = Date.parse(earliest) - Date.now();
      expect(Math.abs(delay - 5 * MINUTE)).toBeLessThan(MINUTE / 2);
      expect(await rows.countBy({ gameId: 'early' })).toBe(1);
    });

    it('помилку в запланованій версії виправляє новіша: стара не вмикається ніколи', async () => {
      await register(binary('fix', 19_000));
      const october = inMinutes(60);
      await register({ ...binary('fix', 1), activeFrom: october });
      // Той самий час
      expect(
        await register({ ...binary('fix', 19_200), activeFrom: october }),
      ).toMatchObject([200, { version: 3, status: 'scheduled' }]);
      expect(await table('fix_v2')).toMatchObject([
        200,
        { status: 'superseded', supersededAt: october },
      ]);

      // І раніший
      const sooner = inMinutes(30);
      await register({ ...binary('fix', 19_300), activeFrom: sooner });
      for (const [id, status, supersededAt] of [
        ['fix_v1', 'active', sooner],
        ['fix_v2', 'superseded', sooner],
        ['fix_v3', 'superseded', sooner],
        ['fix_v4', 'scheduled', null],
      ]) {
        expect(await table(id as string)).toMatchObject([
          200,
          { status, supersededAt },
        ]);
      }
    });

    it('status змінюється сам із часом', async () => {
      await insertPast('timeline', [
        [-60, -60],
        [-20, -10],
        [-6, 10],
      ]);
      const versions = await Promise.all(
        [1, 2, 3].map(async (n) => (await table(`timeline_v${n}`))[1]),
      );

      expect(versions.map(({ status }) => status)).toEqual([
        'superseded',
        'active',
        'scheduled',
      ]);
      expect(versions.map(({ supersededAt }) => supersededAt)).toEqual([
        versions[1].activeFrom,
        versions[2].activeFrom,
        null,
      ]);
    });
  });

  describe('повтор запиту', () => {
    it('той самий зміст – та сама версія, хоч як його записано', async () => {
      const body = { ...PRIZE_TABLE_REQUEST, gameId: 'repeat' };
      const first = await register(body);

      const reordered = Object.fromEntries(Object.entries(body).reverse());
      const [, { activeFrom }] = first;
      const items = first[1].items; // з probability, як у відповіді
      for (const same of [
        body,
        reordered,
        { ...body, activeFrom },
        { ...body, items },
      ]) {
        expect(await register(same)).toEqual(first);
      }
      expect(await rows.countBy({ gameId: 'repeat' })).toBe(1);
    });

    it('той самий зміст з іншим activeFrom – нова версія', async () => {
      await register(binary('moved'));
      const activeFrom = inMinutes(10);
      expect(await register({ ...binary('moved'), activeFrom })).toMatchObject([
        200,
        { prizeTableId: 'moved_v2', activeFrom },
      ]);
    });

    it('повернення до старого змісту – нова версія, а не v1', async () => {
      await register(binary('back', 19_000));
      await register(binary('back', 19_100));
      expect(await register(binary('back', 19_000))).toMatchObject([
        200,
        { prizeTableId: 'back_v3' },
      ]);
    });

    it('10 однакових запитів одночасно – одна версія й однакові відповіді', async () => {
      const replies = await Promise.all(
        Array.from({ length: 10 }, () => register(binary('same'))),
      );
      for (const one of replies) {
        expect(one).toEqual([200, replies[0]?.[1]]);
      }
      expect(await rows.countBy({ gameId: 'same' })).toBe(1);
    });

    it('10 різних одночасно – версії йдуть підряд, зайві отримують 409', async () => {
      const replies = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          register(binary('rivals', 10_000 + i)),
        ),
      );
      const accepted = replies.filter(([status]) => status === 200);
      const rejected = replies.filter(([status]) => status !== 200);

      expect(rejected.length).toBeGreaterThan(0); // інакше гонки не було
      for (const one of rejected) {
        expect(one).toMatchObject([409, { code: 'REGISTRATION_CONFLICT' }]);
      }
      // Хто отримав 200, той отримав саме свій зміст
      const saved = await rows.find({
        where: { gameId: 'rivals' },
        order: { version: 'ASC' },
      });
      expect(saved.map(({ version }) => version)).toEqual(
        accepted.map((_, i) => i + 1),
      );
      expect(accepted.map(([, body]) => body.table_hash).sort()).toEqual(
        saved.map(({ tableHash }) => tableHash).sort(),
      );
      for (const [i, [status, body]] of replies.entries()) {
        if (status === 200) expect(body.multiplier).toBe(10_000 + i);
      }
    });
  });

  describe('відхилена конфігурація', () => {
    const items = PRIZE_TABLE_REQUEST['items'] as JsonObject[];
    const withFirst = (changes: JsonObject) => ({
      ...PRIZE_TABLE_REQUEST,
      items: [{ ...items[0], ...changes }, ...items.slice(1)],
    });

    it.each<[string, unknown, string]>([
      ['дірка', withFirst({ rangeEnd: 5998 }), 'values 5999 to 5999 are not'],
      ['перетин', withFirst({ rangeEnd: 6000 }), 'overlaps the previous range'],
      ['невідома модель', { ...binary('x'), gameType: 'dice' }, 'unsupported'],
      ['без gameId', MODELS['binary'], 'gameId must be a non-empty string'],
      ['gameId з "/"', binary('a/b'), 'gameId must be 1 to 64 characters'],
      ['\\u0000 у назві', withFirst({ name: 'a\0' }), 'name must be 1 to 200'],
      ['зламаний Unicode', withFirst({ name: '\ud83c' }), 'name must be'],
      [
        'нескінченне повернення',
        { ...withFirst({ value: 1e308 }), costOfEntry: 1e-9 },
        'expectedReturn is too large',
      ],
      [
        'вигадане повернення',
        { ...binary('x'), expectedReturn: 0.99 },
        'unknown field expectedReturn',
      ],
      [
        'чужий platformId',
        { ...binary('x'), platformId: 'platform_B' },
        'unknown field platformId',
      ],
      [
        'власна версія',
        { ...binary('x'), version: 9 },
        'unknown field version',
      ],
      ['порожній об’єкт', {}, 'gameType must be a non-empty string'],
    ])('%s – 400 INVALID_CONFIG', async (_, body, reason) => {
      const before = await rows.count();
      expect(await register(body)).toEqual([
        400,
        {
          statusCode: 400,
          code: 'INVALID_CONFIG',
          message: expect.stringContaining(reason),
        },
      ]);
      expect(await rows.count()).toBe(before);
    });

    it.each([
      ['без тіла', undefined],
      ['масив', [binary('x')]],
      ['activeFrom без мілісекунд', '2099-01-01T00:00:00Z'],
      ['activeFrom не в UTC', '2099-01-01T00:00:00.000+02:00'],
      ['activeFrom – неіснуючий день', '2099-02-30T00:00:00.000Z'],
      ['activeFrom числом', 4_070_908_800_000],
    ])('%s – 400', async (name, value) => {
      const body = name.startsWith('activeFrom')
        ? { ...binary('x'), activeFrom: value }
        : value;
      const before = await rows.count();
      expect((await register(body))[0]).toBe(400);
      expect(await rows.count()).toBe(before);
    });

    it('без API-ключа – 401', async () => {
      const response = await core.post('/prize-tables', binary('x'));
      expect(response.status).toBe(401);
    });
  });

  it('gameId у кожної платформи свій: власні версії і власний ключ', async () => {
    await register(binary('shared', 19_000));
    expect(await register(binary('shared', 15_000), b)).toMatchObject([
      200,
      { prizeTableId: 'shared_v1', keyId: 'platform_B_signing_key_v1' },
    ]);
    await register(binary('shared', 15_100), b); // v2 платформи B не замінює v1 платформи A

    expect(await table('shared_v1')).toMatchObject([
      200,
      { platformId: 'platform_A', multiplier: 19_000, supersededAt: null },
    ]);
    expect(await table('shared_v1', 'platform_B')).toMatchObject([
      200,
      { platformId: 'platform_B', multiplier: 15_000 },
    ]);
  });

  describe('публічне читання', () => {
    it.each([
      ['/platforms/platform_A/prize-tables/ghost_v1', 'PRIZE_TABLE_NOT_FOUND'],
      ['/platforms/platform_X/prize-tables/shared_v1', 'PRIZE_TABLE_NOT_FOUND'],
      ['/keys/platform_A_signing_key_v9', 'KEY_NOT_FOUND'],
      ['/keys/root_signing_key', 'KEY_NOT_FOUND'], // root-ключ API не роздає (07 §2)
    ])('%s – 404 %s', async (path, code) => {
      expect(await read(path)).toMatchObject([404, { code }]);
    });

    it.each([
      '/keys/a%00b',
      '/keys/%D0%BA%D0%BB%D1%8E%D1%87',
      '/platforms/platform_A/prize-tables/a%00_v1',
      '/platforms/platform_A%2F..%2Fx/prize-tables/shared_v1',
    ])('%s – 400, а не помилка бази', async (path) => {
      expect((await read(path))[0]).toBe(400);
    });

    it('сертифікат – рівно ті поля, що описані в 02', async () => {
      const [status, certificate] = await read(
        '/keys/platform_A_signing_key_v1',
      );
      expect(status).toBe(200);
      expect(certificate).toEqual({
        platformId: 'platform_A',
        keyId: 'platform_A_signing_key_v1',
        public_key: expect.stringMatching(/^[0-9a-f]{64}$/),
        issuedAt: expect.any(String),
        validUntil: expect.any(String),
        root_signature: expect.any(String),
        status: 'active',
        revokedAt: null,
      });
    });
  });

  describe('яким ключем підписано (02, «Ротація ключа»)', () => {
    const platformId = 'platform_keys';
    let apiKey: string;
    const keyFor = async (multiplier: number) => {
      const [status, body] = await register(binary('k', multiplier), apiKey);
      return status === 200 ? body.keyId : [status, body.code];
    };

    beforeAll(async () => {
      await onboarding
        .getRepository(PlatformEntity)
        .insert({ platformId, name: 'Keys', requestsPerSecond: 1000 });
      apiKey = await core.issue(platformId);
    });

    it('без ключа чи з простроченим – 409, далі завжди найновіший чинний', async () => {
      const noKey = [409, 'NO_ACTIVE_SIGNING_KEY'];
      expect(await keyFor(1)).toEqual(noKey);

      await core.certify(platformId, 1, {
        validUntil: new Date(Date.now() - MINUTE),
      });
      expect(await keyFor(1)).toEqual(noKey);
      expect(await rows.countBy({ platformId })).toBe(0);

      await core.certify(platformId, 2);
      expect(await keyFor(1)).toBe(`${platformId}_signing_key_v2`);
      await core.certify(platformId, 3);
      expect(await keyFor(2)).toBe(`${platformId}_signing_key_v3`);

      // Ще не почав діяти: видано "в майбутньому"
      await core.certify(platformId, 4, {
        issuedAt: new Date(Date.now() + 10 * MINUTE),
      });
      expect(await keyFor(3)).toBe(`${platformId}_signing_key_v3`);
    });

    it('відкликаний ключ більше не підписує, а його статус видно всім', async () => {
      const keyId = `${platformId}_signing_key_v3`;
      await onboarding
        .getRepository(CertifiedKeyEntity)
        .update({ keyId }, { revokedAt: () => 'now()' });

      expect(await keyFor(4)).toBe(`${platformId}_signing_key_v2`);
      expect(await read(`/keys/${keyId}`)).toMatchObject([
        200,
        { status: 'revoked', revokedAt: expect.stringMatching(/Z$/) },
      ]);
    });

    it('ключ у Vault не той, що в сертифікаті, – 500, і нічого не збережено', async () => {
      await core.certify(platformId, 5, { publicKey: 'ab'.repeat(32) });
      const before = await rows.count();

      expect(await keyFor(5)).toEqual([500, 'SIGNING_KEY_MISMATCH']);
      expect(await rows.count()).toBe(before);
    });
  });

  // Останній: зупиняє Vault
  it('без Vault: реєстрація – 503, а читання й повтор працюють', async () => {
    const [, registered] = await register(binary('sealed', 19_000));
    await core.vault.asRoot('POST', 'sys/seal');

    expect(await register(binary('sealed', 19_100))).toMatchObject([
      503,
      { code: 'VAULT_UNAVAILABLE' },
    ]);
    expect(await register(binary('sealed', 19_000))).toEqual([200, registered]);
    expect(await table('sealed_v1')).toEqual([200, registered]);
    expect((await read('/keys/platform_A_signing_key_v1'))[0]).toBe(200);

    await core.vault.unseal();
    expect(await register(binary('sealed', 19_100))).toMatchObject([
      200,
      { prizeTableId: 'sealed_v2' },
    ]);
  });

  /** Версії з минулого: через API такого не зробити. Хвилини – [registeredAt, activeFrom] від «зараз» */
  async function insertPast(
    gameId: string,
    times: [number, number][],
  ): Promise<void> {
    for (const [i, [registered, active]] of times.entries()) {
      const version = i + 1;
      const payload: JsonObject = {
        ...prepareConfig(binary(gameId)),
        platformId: 'platform_A',
        prizeTableId: `${gameId}_v${version}`,
        version,
        registeredAt: inMinutes(registered),
        activeFrom: inMinutes(active),
      };
      await rows.insert({
        platformId: 'platform_A',
        prizeTableId: `${gameId}_v${version}`,
        gameId,
        version,
        payload: canonicalJson(payload),
        tableHash: canonicalHashHex(payload),
        tableSignature: `${'A'.repeat(86)}==`,
        keyId: 'platform_A_signing_key_v1',
        registeredAt: new Date(payload['registeredAt'] as string),
        activeFrom: new Date(payload['activeFrom'] as string),
      });
    }
  }
});

function isSignedBy(certificate: CertifiedKey, config: JsonObject): boolean {
  return verifyHash(
    decodeHex(certificate.public_key) as Uint8Array,
    decodeHex(config['table_hash'] as string) as Uint8Array,
    decodeBase64(config['table_signature'] as string) as Uint8Array,
  );
}
