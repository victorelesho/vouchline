import eslint from '@eslint/js';
import { createNodeResolver, importX } from 'eslint-plugin-import-x';
import tseslint from 'typescript-eslint';

// Time rules (backend.md 6.10): all time comes from the clock wrapper, and the
// business timezone string is written once, in src/time/business-timezone.ts.
const timeRules = {
  'no-restricted-syntax': [
    'error',
    {
      selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
      message: 'Use ClockService instead of Date.now().',
    },
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: 'Use ClockService instead of new Date().',
    },
    {
      selector: "Literal[value='Africa/Lagos']",
      message: 'Use BUSINESS_TIMEZONE from src/time/business-timezone.ts.',
    },
    {
      selector: "Literal[value=/^[+-]\\d{2}:\\d{2}$/]",
      message: 'No UTC offsets in code; use the business timezone wrapper.',
    },
  ],
};

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'eslint.config.mjs'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  { rules: timeRules },
  {
    // CLAUDE.md sec. 4: circular dependencies are never allowed.
    files: ['src/**/*.ts', 'test/**/*.ts'],
    plugins: { 'import-x': importX },
    settings: {
      'import-x/extensions': ['.ts', '.js'],
      // ESM imports end in .js but point at .ts source files.
      'import-x/resolver-next': [
        createNodeResolver({
          extensions: ['.ts', '.js'],
          extensionAlias: { '.js': ['.ts', '.js'] },
        }),
      ],
    },
    rules: { 'import-x/no-cycle': 'error' },
  },
  {
    // The wrappers and the zone constant are the only places allowed to do this.
    files: ['src/time/clock.service.ts', 'src/time/business-timezone.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    // Tests build fixed instants and read the system clock for timeouts.
    files: ['test/**/*.ts', 'src/**/*.spec.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
);
