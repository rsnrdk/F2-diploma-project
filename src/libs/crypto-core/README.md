# crypto-core

Уся криптографія PFaaS і перевірка результатів: чистий TypeScript, однаковий у Node і браузері.
Її використовують і сервер, і верифікатори.

```bash
npx nx test crypto-core
```

## Root-ключ

`rootPublicKey()` повертає якір довіри – публічний root-ключ PFaaS (`07` §2). Значення береться з
`PFAAS_ROOT_PUBLIC_KEY` (64 hex-символи):

- **серверні застосунки** читають змінну під час запуску;
- **верифікатори** (браузер, CLI) отримують ключ під час збірки: збірник замінює вираз
  `process.env.PFAAS_ROOT_PUBLIC_KEY` на сам ключ.

Приклад для Vite (для webpack те саме робить `DefinePlugin`):

```ts
define: {
  'process.env.PFAAS_ROOT_PUBLIC_KEY': JSON.stringify(process.env.PFAAS_ROOT_PUBLIC_KEY),
}
```

Цілі `build` такого застосунку потрібен `"inputs": [..., { "env": "PFAAS_ROOT_PUBLIC_KEY" }]`.
Інакше після зміни ключа Nx візьме з кешу стару збірку зі старим ключем.

## Тести в браузерах

Ті самі `*.spec.ts` без жодних змін запускаються у справжніх браузерах через
[Vitest Browser Mode](https://vitest.dev/guide/browser/) і Playwright: Chromium (V8, як у Node),
Firefox (SpiderMonkey) і WebKit (JavaScriptCore – рушій Safari і всіх браузерів на iOS).

```bash
# один раз: браузери для Playwright
npx playwright install chromium firefox webkit
# тести
npx nx run crypto-core:test-browser --outputStyle=stream
# лише один браузер
npx nx run crypto-core:test-browser --outputStyle=stream --browser=firefox
```

Конфігурація – `vitest.browser.config.mts`. Jest лишається основним (`nx test`): швидший і
рахує покриття. Браузерні тести перевіряють, що в коді немає Node-API і що логіка дає ті самі
результати на всіх рушіях JavaScript.
