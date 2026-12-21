# crypto-core

This library was generated with [Nx](https://nx.dev).

## Running unit tests

Run `nx test crypto-core` to execute the unit tests via [Jest](https://jestjs.io).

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
