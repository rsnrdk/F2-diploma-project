import { randomUUID } from 'node:crypto';
import { stdTimeFunctions } from 'pino';
import type { Options } from 'pino-http';

// Імена полів із секретами (10 §9, 11 §9). Регістр важливий: pino порівнює точно.
const SECRET_KEYS = [
  'serverSeed', // seed до reveal - головний секрет системи
  'server_seed',
  'plaintext', // Vault Transit: розшифрований seed у відповіді на decrypt
  'token', // токен Vault
  'clientToken',
  'client_token', // відповідь Vault на логін AppRole
  'secretId',
  'secret_id', // секрет AppRole
  'apiKey', // API-ключ платформи
  'api_key',
  'password',
  'authorization',
  'x-api-key',
  'x-vault-token',
  'cookie',
];

/**
 * Шляхи, які pino замінює на "[Redacted]" перед записом.
 * ["key"] - поле на верхньому рівні, *["key"] - на один рівень глибше
 * (напр. { vault: { token } }). Глибше pino не шукає, тож це страховка,
 * а головне правило інше: секрети не передаються в логер узагалі.
 */
export const REDACT_PATHS = SECRET_KEYS.flatMap((key) => [
  `["${key}"]`,
  `*["${key}"]`,
]);

// X-Request-Id від клієнта або nginx беремо, лише якщо він схожий на ідентифікатор:
// довільний рядок із заголовка не має потрапити в лог як є.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/** Налаштування pino-http - однакові для всіх застосунків. */
export function createPinoHttpOptions(service: string): Options {
  return {
    name: service, // поле "name" у кожному рядку: видно, який сервіс писав
    // У тестах (jest ставить NODE_ENV=test) логи вимкнені, щоб не засмічувати вивід
    level:
      process.env['LOG_LEVEL'] ??
      (process.env['NODE_ENV'] === 'test' ? 'silent' : 'info'),
    timestamp: stdTimeFunctions.isoTime, // "time":"2026-12-03T17:30:12.000Z"
    redact: REDACT_PATHS,

    // Ідентифікатор запиту: є в кожному рядку логу цього запиту
    // і повертається клієнту в заголовку X-Request-Id
    genReqId: (req, res) => {
      const incoming = req.headers['x-request-id'];
      const id =
        typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
          ? incoming
          : randomUUID();
      res.setHeader('X-Request-Id', id);
      return id;
    },

    // Із запиту пишемо лише id, метод і шлях. Заголовків (Authorization, X-Api-Key)
    // і тіла запиту в логах немає зовсім - їх не треба й приховувати.
    serializers: {
      req: (req: { id: unknown; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        url: req.url,
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },

    // Health-check викликають кожні кілька секунд - не пишемо їх у лог
    autoLogging: {
      ignore: (req) => req.url?.startsWith('/health/') ?? false,
    },
  };
}
