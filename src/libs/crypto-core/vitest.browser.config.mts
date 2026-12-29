import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

/**
 * Ті самі *.spec.ts, що й у Jest (ціль test), але в справжніх браузерах (ціль test-browser).
 *
 * Node і Chromium мають той самий рушій V8, тож Chromium перевіряє лише, що в коді немає
 * Node-API (Buffer, node:crypto, process) і що ESM-залежності працюють без Jest.
 * Інші рушії – Firefox (SpiderMonkey) і WebKit (JavaScriptCore, усі браузери на iOS) –
 * перевіряють, що логіка не спирається на поведінку, яку стандарт лишає рушію.
 *
 * Браузери для Playwright ставляться окремо: npx playwright install chromium firefox webkit
 */
export default defineConfig({
  root: import.meta.dirname,
  // Кеш Vite – у спільному node_modules, а не в libs/crypto-core/node_modules
  cacheDir: '../../node_modules/.vite/libs/crypto-core',
  resolve: {
    // @pfaas/test-vectors та інші аліаси з tsconfig.base.json
    tsconfigPaths: true,
  },
  // Так само root-ключ вшивають справжні верифікатори (07 §2)
  define: {
    'process.env.PFAAS_ROOT_PUBLIC_KEY': JSON.stringify(
      'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    ),
  },
  test: {
    name: 'crypto-core',
    include: ['src/**/*.spec.ts'],
    // describe / it / expect без імпорту, як у Jest: spec-файли не змінюються
    globals: true,
    // Сервер, з якого браузери завантажують тести, – явно на IPv4. На Windows localhost
    // резолвиться спершу в ::1, і Firefox під навантаженням інколи не може підключитися
    // (NS_ERROR_CONNECTION_REFUSED)
    api: { host: '127.0.0.1' },
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      // Скриншоти при падінні не потрібні: тести перевіряють чисту логіку, без DOM
      screenshotFailures: false,
      instances: [
        { browser: 'chromium' },
        { browser: 'firefox' },
        { browser: 'webkit' },
      ],
    },
  },
});
