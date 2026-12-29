import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { runCli } from './lib/cli';

/*
 * Команди адміністратора PFaaS: платформи та їхні ключі.
 *   npx nx build pt-admin
 *   node dist/tools/pt-admin/main.js --help
 * Не через "npx nx run": Nx зберігає все надруковане у файл, а тут друкується API-ключ
 */

// Локально токен адміністратора лежить тут. Змінні, задані в оточенні, мають перевагу
const LOCAL_ENV_FILE = 'infra/compose/.env';
if (existsSync(LOCAL_ENV_FILE)) {
  loadEnvFile(LOCAL_ENV_FILE);
}

void runCli(process.argv.slice(2), process.env).then(
  ({ exitCode, stdout, stderr }) => {
    if (stdout) {
      console.log(stdout);
    }
    if (stderr) {
      console.error(stderr);
    }
    process.exitCode = exitCode;
  },
);
