import { baseRules, nativePlugins, reactRules, typescript } from '../../eslint.config.mjs';

export default [
  {
    files: ['**/*.tsx'],
    plugins: nativePlugins,
    languageOptions: typescript,
    rules: {
      ...baseRules,
      ...reactRules,
      'curly': ['error', 'multi-or-nest', 'consistent'],
      'react-hooks/rules-of-hooks': 'off',
      'react-hooks/exhaustive-deps': 'off',
    },
  },
];
