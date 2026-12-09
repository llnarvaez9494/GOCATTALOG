import reactHooks from 'eslint-plugin-react-hooks';

import { createConfig } from './base.js';

/** Reglas de hooks de React (web y mobile). */
export const reactHooksConfig = {
  files: ['**/*.{ts,tsx}'],
  plugins: { 'react-hooks': reactHooks },
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
  },
};

/** @param {{ tsconfigRootDir: string }} options */
export function createReactConfig(options) {
  return [...createConfig(options), reactHooksConfig];
}
