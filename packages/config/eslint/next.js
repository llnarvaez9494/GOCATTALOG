import nextPlugin from '@next/eslint-plugin-next';
import globals from 'globals';

import { createReactConfig } from './react.js';

/** @param {{ tsconfigRootDir: string }} options */
export function createNextConfig(options) {
  return [
    ...createReactConfig(options),
    {
      languageOptions: { globals: { ...globals.browser } },
      plugins: { '@next/next': nextPlugin },
      rules: {
        ...nextPlugin.configs.recommended.rules,
        ...nextPlugin.configs['core-web-vitals'].rules,
      },
    },
  ];
}
