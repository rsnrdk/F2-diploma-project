import nx from '@nx/eslint-plugin';

/**
 * Межі між проєктами Nx (теги scope / platform / type).
 * testOnlyImports – пакети, які platform:any може імпортувати лише в тестах
 */
function moduleBoundaries(testOnlyImports = []) {
  return [
    'error',
    {
      enforceBuildableLibDependency: true,
      allow: ['^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$'],
      depConstraints: [
        {
          sourceTag: 'scope:core',
          onlyDependOnLibsWithTags: ['scope:core', 'scope:shared'],
        },
        {
          sourceTag: 'scope:draws',
          onlyDependOnLibsWithTags: ['scope:draws', 'scope:shared'],
        },
        {
          sourceTag: 'scope:shared',
          onlyDependOnLibsWithTags: ['scope:shared'],
        },
        {
          sourceTag: 'platform:node',
          onlyDependOnLibsWithTags: ['platform:node', 'platform:any'],
        },
        {
          sourceTag: 'platform:browser',
          onlyDependOnLibsWithTags: ['platform:browser', 'platform:any'],
        },
        {
          sourceTag: 'platform:any',
          onlyDependOnLibsWithTags: ['platform:any'],
          allowedExternalImports: [
            '@noble/*',
            '@scure/base',
            'canonicalize',
            ...testOnlyImports,
          ],
        },
        {
          sourceTag: 'type:lib',
          onlyDependOnLibsWithTags: ['type:lib'],
        },
      ],
    },
  ];
}

const eslintConfig = [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: ['**/dist', '**/out-tsc', 'jest.config.ts'],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@nx/enforce-module-boundaries': moduleBoundaries(),
    },
  },
  // Тестам дозволено інструменти тестування: у збірку бібліотеки вони не потрапляють
  {
    files: ['**/*.spec.ts', '**/*.test.ts'],
    rules: {
      '@nx/enforce-module-boundaries': moduleBoundaries(['fast-check']),
    },
  },
  // Код для тестів (сховище ключів у пам'яті, база в контейнері) не має потрапити в робочий
  {
    files: ['**/*.ts'],
    ignores: [
      '**/*.spec.ts',
      '**/*.test.ts',
      '**/*.contract.ts',
      '**/src/testing/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@pfaas/*/testing'],
              message: 'Цей вхід бібліотеки – лише для тестів.',
            },
          ],
        },
      ],
    },
  },
  // Типізований лінтинг: правила, яким потрібні типи TypeScript.
  // Окремий блок, бо він має діяти ЛИШЕ на .ts-файли: JS-конфіги
  // (webpack.config.js, eslint.config.mjs) не входять у жоден tsconfig.
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        // Для кожного файлу ESLint сам знаходить його tsconfig і бере звідти типи
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Promise без await / .catch() - помилка загубиться, дія може не завершитись
      '@typescript-eslint/no-floating-promises': 'error',
      // Promise там, де очікується звичайне значення (напр. if (somePromise))
      '@typescript-eslint/no-misused-promises': 'error',
      // await на значенні, яке не є Promise
      '@typescript-eslint/await-thenable': 'error',
      // switch по union-типу має обробити всі варіанти (статуси, типи адаптерів)
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  {
    files: [
      '**/*.ts',
      '**/*.tsx',
      '**/*.cts',
      '**/*.mts',
      '**/*.js',
      '**/*.jsx',
      '**/*.cjs',
      '**/*.mjs',
    ],
    // Override or add rules here
    rules: {},
  },
];

export default eslintConfig;
