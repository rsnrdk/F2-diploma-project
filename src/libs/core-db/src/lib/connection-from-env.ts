import { type CoreDbConnection } from './data-source-options';

// За замовчуванням – PostgreSQL з infra/compose. 127.0.0.1, а не localhost:
// на Windows localhost спершу означає ::1, а порт відкрито лише на IPv4
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = '5433';
const DEFAULT_DATABASE = 'core';

/** Роль бази і змінна оточення з її паролем (infra/compose/.env.example) */
const PASSWORD_VARIABLES = {
  core_owner: 'CORE_OWNER_DB_PASSWORD',
  core_api: 'CORE_API_DB_PASSWORD',
  onboarding: 'ONBOARDING_DB_PASSWORD',
} as const;

export type CoreDbRole = keyof typeof PASSWORD_VARIABLES;

/** З'єднання з базою core зі змінних оточення. Без пароля – помилка ще на старті */
export function coreDbConnectionFromEnv(
  role: CoreDbRole,
  applicationName: string,
): CoreDbConnection {
  const variable = PASSWORD_VARIABLES[role];
  const password = process.env[variable];
  if (!password) {
    throw new Error(`${variable} is not set (see infra/compose/.env.example)`);
  }

  return {
    host: process.env['CORE_DB_HOST'] || DEFAULT_HOST,
    port: Number(process.env['CORE_DB_PORT'] || DEFAULT_PORT),
    database: process.env['CORE_DB_NAME'] || DEFAULT_DATABASE,
    username: role,
    password,
    applicationName,
  };
}
