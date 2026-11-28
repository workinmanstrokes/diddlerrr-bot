import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['client/dist/**', 'data/**', 'coverage/**', 'node_modules/**', 'docs/**'],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
