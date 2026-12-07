// @ts-check
// ESLint lints the Angular templates only; oxlint lints every .ts file (ADR 0006 of GravionLabs/skills).
// Inline templates (up to 3 lines, ADR 0013) are extracted from the .ts files by processInlineTemplates and
// linted with the rules of the **/*.html block; the .ts block has no TypeScript rules of its own.
import angular from 'angular-eslint';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**', '.angular/**', 'out-tsc/**', 'lint-probe/**'] },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    processor: angular.processInlineTemplates,
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
);
