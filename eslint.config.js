import js from '@eslint/js';
import globals from 'globals';
export default [
  js.configs.recommended,
  { files: ['**/*.js'], languageOptions: { globals: globals.nodeBuiltin } },
  { files: ['public/*.js'], languageOptions: { globals: globals.browser } },
];
