import { parseArgs } from 'node:util';
import { type Command, COMMANDS } from './commands';
import { UsageError } from './errors';
import { OnboardingApi } from './onboarding-api';

export interface CliResult {
  /** 0 – зроблено, 1 – сервіс відмовив, 2 – команду набрано неправильно або не підтверджено */
  readonly exitCode: 0 | 1 | 2;
  readonly stdout: string;
  readonly stderr: string;
}

/** Уся програма без process: її тести не запускають окремого процесу */
export async function runCli(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<CliResult> {
  try {
    return { exitCode: 0, stdout: await execute(argv, env), stderr: '' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      exitCode: error instanceof UsageError ? 2 : 1,
      stdout: '',
      stderr: `Помилка: ${message}`,
    };
  }
}

async function execute(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<string> {
  if (argv.length === 0 || argv.includes('--help')) {
    return help();
  }
  const { name, command } = findCommand(argv);
  const { positionals, values } = parse(argv, name, command);

  const { json, yes, ...options } = values;
  const { text, data } = await command.run({
    api: apiFromEnv(env),
    args: positionals,
    options: options as Record<string, string | undefined>,
    confirmed: yes === true,
  });
  return json === true ? JSON.stringify(data, null, 2) : text;
}

function findCommand(argv: readonly string[]) {
  for (const [name, command] of Object.entries(COMMANDS)) {
    const words = name.split(' ');
    if (words.every((word, i) => argv[i] === word)) {
      return { name, command };
    }
  }
  throw new UsageError('невідома команда. Усі команди: --help');
}

function parse(argv: readonly string[], name: string, command: Command) {
  const commandOptions = Object.entries(command.options ?? {});
  let parsed;
  try {
    // Кожна команда знає лише свої параметри: чужий – помилка, а не тихо відкинутий
    parsed = parseArgs({
      args: argv.slice(name.split(' ').length),
      allowPositionals: true,
      options: {
        ...Object.fromEntries(
          commandOptions.map(([option]) => [option, { type: 'string' }]),
        ),
        ...(command.irreversible && { yes: { type: 'boolean' } }),
        json: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new UsageError(
      `${(error as Error).message}\n${usage(name, command)}`,
    );
  }

  const positionals = parsed.positionals;
  const values: Record<string, string | boolean | undefined> = parsed.values;
  const complete =
    positionals.length === command.args.length &&
    commandOptions.every(
      ([option, { required }]) => !required || values[option],
    );
  if (!complete) {
    throw new UsageError(`потрібно так:\n${usage(name, command)}`);
  }
  return { positionals, values };
}

function apiFromEnv(env: NodeJS.ProcessEnv): OnboardingApi {
  // Токен – лише зі змінної: аргументи команд видно в історії терміналу і в списку процесів
  const token = env['ONBOARDING_ADMIN_TOKEN'];
  if (!token) {
    throw new UsageError(
      'ONBOARDING_ADMIN_TOKEN не задано. Запускайте з теки src: там infra/compose/.env',
    );
  }
  const url =
    env['ONBOARDING_URL'] ||
    `http://127.0.0.1:${env['ONBOARDING_SERVICE_PORT'] || '3001'}`;
  return new OnboardingApi(url.replace(/\/+$/, ''), token);
}

function usage(name: string, command: Command): string {
  return [
    `  ${name}`,
    ...command.args.map((arg) => `<${arg}>`),
    ...Object.entries(command.options ?? {}).map(
      ([option, { value, required }]) =>
        required ? `--${option} <${value}>` : `[--${option} <${value}>]`,
    ),
    ...(command.irreversible ? ['--yes'] : []),
  ].join(' ');
}

function help(): string {
  const commands = Object.entries(COMMANDS).map(
    ([name, command]) => `${usage(name, command)}\n      ${command.about}`,
  );
  return [
    'Команди адміністратора PFaaS. Потрібен запущений onboarding-service.',
    '',
    ...commands,
    '',
    'Будь-яка команда приймає --json: повна відповідь для скриптів.',
  ].join('\n');
}
