import { ApiError, UsageError } from './errors';
import { daysLeft, isUsable, stateOf, table, time } from './format';
import type { ApiKeyInfo, IssuedApiKey, OnboardingApi } from './onboarding-api';

export interface CommandInput {
  readonly api: OnboardingApi;
  /** Аргументи після назви команди, рівно стільки, скільки в Command.args */
  readonly args: readonly string[];
  readonly options: Readonly<Record<string, string | undefined>>;
  /** Чи є --yes */
  readonly confirmed: boolean;
}

export interface CommandResult {
  /** Відповідь для людини */
  readonly text: string;
  /** Для --json */
  readonly data: unknown;
}

export interface Command {
  readonly about: string;
  readonly args: readonly string[];
  /** Назва параметра → опис його значення. Обов'язкові – з позначкою required */
  readonly options?: Readonly<
    Record<string, { readonly value: string; readonly required?: true }>
  >;
  /** Незворотна дія: без --yes лише пояснює наслідки */
  readonly irreversible?: true;
  run(input: CommandInput): Promise<CommandResult>;
}

const NAME = { value: 'назва', required: true } as const;

/** Порядок – як у довідці */
export const COMMANDS: Readonly<Record<string, Command>> = {
  onboard: {
    about: 'Підключити платформу: створити її, ключ підпису й API-ключ',
    args: ['platformId'],
    options: { name: NAME },
    run: onboard,
  },

  'platforms list': {
    about: 'Усі платформи',
    args: [],
    async run({ api }) {
      const platforms = await api.platforms();
      const rows = platforms.map((p) => [
        p.platformId,
        p.name,
        `${p.maxRolls} / ${p.maxRollsLimit}`,
        `${p.maxAgeSeconds} / ${p.maxAgeSecondsLimit}`,
        p.requestsPerSecond,
      ]);
      const header = [
        'ПЛАТФОРМА',
        'НАЗВА',
        'ОПЕРАЦІЙ НА ПАРУ / МЕЖА',
        'СЕКУНД НА ПАРУ / МЕЖА',
        'ЗАПИТІВ/С',
      ];
      return { data: platforms, text: table(header, rows) };
    },
  },
  'platforms create': {
    about: 'Лише створити, без ключів',
    args: ['platformId'],
    options: { name: NAME },
    async run({ api, args: [platformId = ''], options }) {
      const data = await api.createPlatform(platformId, options['name'] ?? '');
      return { data, text: `Платформу ${platformId} створено` };
    },
  },
  'platforms limits': {
    about: 'Змінити межі політики й ліміт запитів. Незгадані лишаються',
    args: ['platformId'],
    options: {
      'max-rolls': { value: 'операцій' },
      'max-age': { value: 'секунд' },
      rps: { value: 'запитів/с' },
    },
    run: setLimits,
  },

  'signing-keys list': {
    about: 'Ключі підпису і скільки їм лишилося',
    args: ['platformId'],
    async run({ api, args: [platformId = ''] }) {
      const keys = await api.signingKeys(platformId);
      const rows = keys.map((key, i) => [
        i + 1, // версії йдуть підряд від 1
        stateOf(key),
        time(key.validUntil),
        daysLeft(key),
        key.keyId,
      ]);
      const header = ['ВЕРСІЯ', 'СТАН', 'ЧИННИЙ ДО', 'ЛИШИЛОСЯ ДНІВ', 'KEYID'];
      return { data: keys, text: table(header, rows) };
    },
  },
  'signing-keys certify': {
    about: 'Видати ключ: 1 – перший, наступна версія – ротація',
    args: ['platformId', 'версія'],
    async run({ api, args: [platformId = '', version = ''] }) {
      const data = await api.certify(platformId, version);
      return {
        data,
        text: `${data.keyId}: ${stateOf(data)}, діє до ${time(data.validUntil)}`,
      };
    },
  },
  'signing-keys revoke': {
    about: 'Відкликати ключ: підписи після цієї миті недійсні',
    args: ['platformId', 'версія'],
    irreversible: true,
    run: revokeSigningKey,
  },

  'api-keys list': {
    about: 'API-ключі, без самих ключів',
    args: ['platformId'],
    async run({ api, args: [platformId = ''] }) {
      const keys = await api.apiKeys(platformId);
      const rows = keys.map((key) => [
        key.apiKeyId,
        key.label,
        time(key.createdAt),
        key.revokedAt === null
          ? 'чинний'
          : `відкликаний ${time(key.revokedAt)}`,
      ]);
      const header = ['ID КЛЮЧА', 'НАЗВА', 'ВИДАНО', 'СТАН'];
      return { data: keys, text: table(header, rows) };
    },
  },
  'api-keys issue': {
    about: 'Видати API-ключ. Показується лише раз',
    args: ['platformId'],
    options: { label: NAME },
    async run({ api, args: [platformId = ''], options }) {
      const data = await api.issueApiKey(platformId, options['label'] ?? '');
      return { data, text: showOnce(data) };
    },
  },
  'api-keys revoke': {
    about: 'Відкликати API-ключ: він перестане діяти одразу',
    args: ['platformId', 'id ключа'],
    irreversible: true,
    async run({ api, args: [platformId = '', apiKeyId = ''], confirmed }) {
      if (!confirmed) {
        throw notConfirmed(
          `API-ключ ${apiKeyId} перестане діяти назавжди, запити з ним отримають 401`,
        );
      }
      const data = await api.revokeApiKey(platformId, apiKeyId);
      return { data, text: `API-ключ «${data.label}» відкликано` };
    },
  },
};

/**
 * Повторний запуск безпечний: зроблене пропускає, решту доробляє. Ключ підпису – раніше за
 * API-ключ: якщо Vault недоступний, показаного один раз ключа ще немає, губити нічого
 */
async function onboard({
  api,
  args: [platformId = ''],
  options,
}: CommandInput): Promise<CommandResult> {
  let created = true;
  try {
    await api.createPlatform(platformId, options['name'] ?? '');
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'PLATFORM_EXISTS') {
      throw error;
    }
    created = false;
  }

  const keys = await api.signingKeys(platformId);
  const signingKey =
    keys.filter(isUsable).at(-1) ??
    (await api.certify(platformId, String(keys.length + 1)));

  // Другий ключ ніхто не просив, а перший хтось уже міг зберегти
  const existing = (await api.apiKeys(platformId)).find(
    (key) => key.revokedAt === null,
  );
  const issued =
    existing === undefined ? await api.issueApiKey(platformId, 'main') : null;

  return {
    data: { platformId, created, signingKey, apiKey: issued?.apiKey ?? null },
    text: [
      `1. Платформа ${platformId}: ${created ? 'створено' : 'уже була, назва не змінилася'}`,
      `2. Ключ підпису ${signingKey.keyId}: діє до ${time(signingKey.validUntil)}`,
      issued === null
        ? `3. API-ключ «${(existing as ApiKeyInfo).label}» уже видано, удруге його не показати. Новий: api-keys issue ${platformId} --label <назва>`
        : `3. ${showOnce(issued)}`,
    ].join('\n'),
  };
}

async function setLimits({
  api,
  args: [platformId = ''],
  options,
}: CommandInput): Promise<CommandResult> {
  const maxRolls = integer(options, 'max-rolls');
  const maxAge = integer(options, 'max-age');
  const rps = integer(options, 'rps');
  if (maxRolls === undefined && maxAge === undefined && rps === undefined) {
    throw new UsageError('укажіть хоча б одне: --max-rolls, --max-age, --rps');
  }

  // Сервіс приймає лише всі три разом. Змінює їх тільки адміністратор, тож між читанням і
  // записом губити нічию зміну
  const current = (await api.platforms()).find(
    (platform) => platform.platformId === platformId,
  );
  if (current === undefined) {
    throw new ApiError(`платформи ${platformId} немає`, 'PLATFORM_NOT_FOUND');
  }
  const data = await api.setLimits(platformId, {
    maxRollsLimit: maxRolls ?? current.maxRollsLimit,
    maxAgeSecondsLimit: maxAge ?? current.maxAgeSecondsLimit,
    requestsPerSecond: rps ?? current.requestsPerSecond,
  });
  return {
    data,
    text: `${platformId}: до ${data.maxRollsLimit} операцій і ${data.maxAgeSecondsLimit} с на пару, ${data.requestsPerSecond} запитів/с`,
  };
}

async function revokeSigningKey({
  api,
  args: [platformId = '', version = ''],
  confirmed,
}: CommandInput): Promise<CommandResult> {
  if (!confirmed) {
    const keys = await api.signingKeys(platformId);
    const others = keys.filter(
      (key, i) => String(i + 1) !== version && isUsable(key),
    );
    throw notConfirmed(
      `Ключ ${version} буде відкликано назавжди. ` +
        (others.length === 0
          ? `Інших чинних ключів немає: платформа зупиниться. Спершу видайте новий: signing-keys certify ${platformId} ${keys.length + 1}`
          : `Далі підписуватиме ${others.at(-1)?.keyId}`),
    );
  }
  const data = await api.revokeSigningKey(platformId, version);
  return { data, text: `${data.keyId} відкликано` };
}

function notConfirmed(consequences: string): UsageError {
  return new UsageError(
    `потрібне підтвердження --yes. ${consequences}.\nПоки що нічого не змінено`,
  );
}

function showOnce({ label, apiKey }: IssuedApiKey): string {
  return `API-ключ «${label}»:\n\n   ${apiKey}\n\n   Збережіть його зараз: удруге його не покаже ніхто`;
}

function integer(
  options: CommandInput['options'],
  name: string,
): number | undefined {
  const text = options[name];
  if (text === undefined) {
    return undefined;
  }
  if (!/^\d+$/.test(text)) {
    throw new UsageError(`--${name}: потрібне ціле число, а не "${text}"`);
  }
  return Number(text);
}
