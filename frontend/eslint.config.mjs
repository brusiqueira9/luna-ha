import tseslint from 'typescript-eslint';

export default tseslint.config(
  ...tseslint.configs.recommended,
  { files: ['fontes/**/*.ts'], rules: {
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/consistent-type-imports': 'error',
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-debugger': 'error',
    'no-constant-binary-expression': 'error'
  } }
);
