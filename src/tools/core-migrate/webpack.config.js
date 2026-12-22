const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { join } = require('path');

// Збирається так само, як застосунки: workspace-бібліотеки (@pfaas/*) потрапляють у бандл,
// пакети з node_modules підключаються під час запуску
module.exports = {
  output: {
    path: join(__dirname, '../../dist/tools/core-migrate'),
    clean: true,
  },
  plugins: [
    new NxAppWebpackPlugin({
      target: 'node',
      compiler: 'tsc',
      main: './src/main.ts',
      tsConfig: './tsconfig.app.json',
      optimization: false,
      outputHashing: 'none',
      sourceMap: true,
    }),
  ],
};
