/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import checks from './utils/lint/checks.mjs';

const ignores = [
  '.github/',
  '**/.cache/',
  /** Generated declarations and inputs copied verbatim into the public API. */
  'packages/*/types/*.d.ts',
  'packages/playwright-core/src/**/channels.d.ts',
  'packages/playwright-core/src/**/protocol.d.ts',
  'packages/protocol/src/structs.d.ts',
  'packages/html-reporter/tests/stories.d.ts',
  'utils/generate_types/overrides*.d.ts',
  'coverage/',
  'index.d.ts',
  'node_modules/',
  /** Hard forks of npm packages, kept as upstream wrote them. */
  'vendor/',
  'output/',
  'workbench/',
  '.claude/',
  '.workbench/',
  '.tools/',
  /** Benchmark corpora: copies of third-party apps and their test suites, kept as their projects have them. */
  'bench/apps/',
  /** Tests and configs generated for other frameworks by bench/competitors/generate.mjs. */
  'bench/competitors/*/tests/',
  'bench/competitors/*/playwright.config.ts',
  'bench/competitors/*/e2e.config.ts',
  '**/playwright-report/',
  'examples',
  'packages/*/lib/',
  'packages/playwright-core/bundles/utils/src/third_party/',
  'packages/utils/webp/webp_codec.js',
  'packages/playwright-core/src/generated/*',
  'packages/isomorphic/protocolMetainfo.ts',
  'packages/protocol/src/validator.ts',
  'packages/injected/src/recorder/clipPaths.ts',
  'packages/playwright-core/src/third_party/',
  'packages/playwright-core/types/*',
  'packages/playwright/bundles/expect/third_party/',
  'packages/playwright-core/src/tools/skills/',
  'test-results/',
  'tests/assets/',
  'tests/components/',
  'tests/installation/fixture-scripts/',
  'tests/third_party/',
  'utils/**/third_party/**',
  '**/third_party/**',
  'packages/*/dist/',
  'tests/playwright-test/assets/',
];

export const baseRules = {
  'eqeqeq': ['error', 'always'],
  'accessor-pairs': ['error', { getWithoutSet: false, setWithoutGet: true }],
  'curly': ['error', 'all'],
  'prefer-const': ['error', { destructuring: 'any' }],
  'one-var': ['error', 'never'],
  'no-cond-assign': ['error', 'always'],
  'no-unused-expressions': ['error', { enforceForJSX: true }],
  'no-unsafe-negation': ['error', { enforceForOrderingRelations: true }],
  'valid-typeof': ['error', { requireStringLiterals: true }],
  'radix': ['error', 'always'],
  ...Object.fromEntries(
    [
      'no-var',
      'no-with',
      'no-multi-str',
      'no-caller',
      'no-implied-eval',
      'no-labels',
      'no-object-constructor',
      'no-octal-escape',
      'no-self-compare',
      'no-shadow-restricted-names',
      'no-debugger',
      'no-dupe-keys',
      'no-duplicate-case',
      'no-empty-character-class',
      'no-unreachable',
      'no-implicit-globals',
      'no-proto',
      'require-yield',
    ].map(name => [name, 'error'])
  ),
};

export const reactRules = {
  ...Object.fromEntries(
    [
      'display-name',
      'jsx-no-comment-textnodes',
      'jsx-no-duplicate-props',
      'jsx-no-target-blank',
      'jsx-no-undef',
      'jsx-uses-react',
      'jsx-uses-vars',
      'no-children-prop',
      'no-danger-with-children',
      'no-deprecated',
      'no-direct-mutation-state',
      'no-find-dom-node',
      'no-is-mounted',
      'no-render-return-value',
      'no-string-refs',
      'no-unescaped-entities',
      'no-unknown-property',
      'prop-types',
      'require-render-return',
    ].map(name => ['react/' + name, 'error'])
  ),
  'react/jsx-key': ['error', { checkFragmentShorthand: true, checkKeyMustBeforeSpread: true, warnOnDuplicates: true }],
  'react-hooks/rules-of-hooks': 'error',
  'react-hooks/exhaustive-deps': 'error',
};

const noFloatingPromisesRules = {
  '@typescript-eslint/no-floating-promises': ['error', { checkThenables: true, ignoreVoid: true, ignoreIIFE: false }],
};

const noBooleanCompareRules = {
  '@typescript-eslint/no-unnecessary-boolean-literal-compare': 2,
};

const noWebGlobalsRuleList = [
  /** Keep in sync with builtins from utilityScript.ts */
  { name: 'window', message: 'Use InjectedScript.window instead' },
  { name: 'document', message: 'Use InjectedScript.document instead' },
  { name: 'globalThis', message: 'Use InjectedScript.window instead' },
  { name: 'setTimeout', message: 'Use InjectedScript.utils.builtins.setTimeout instead' },
  { name: 'clearTimeout', message: 'Use InjectedScript.utils.builtins.clearTimeout instead' },
  { name: 'setInterval', message: 'Use InjectedScript.utils.builtins.setInterval instead' },
  { name: 'clearInterval', message: 'Use InjectedScript.utils.builtins.clearInterval instead' },
  { name: 'requestAnimationFrame', message: 'Use InjectedScript.utils.builtins.requestAnimationFrame instead' },
  { name: 'cancelAnimationFrame', message: 'Use InjectedScript.utils.builtins.cancelAnimationFrame instead' },
  { name: 'requestIdleCallback', message: 'Use InjectedScript.utils.builtins.requestIdleCallback instead' },
  { name: 'cancelIdleCallback', message: 'Use InjectedScript.utils.builtins.cancelIdleCallback instead' },
  { name: 'Date', message: 'Use InjectedScript.utils.builtins.Date instead' },
  { name: 'Intl', message: 'Use InjectedScript.utils.builtins.Intl instead' },
  { name: 'Temporal', message: 'Use InjectedScript.utils.builtins.Temporal instead' },
  { name: 'performance', message: 'Use InjectedScript.utils.builtins.performance instead' },
];

const noNodeGlobalsRuleList = [{ name: 'process' }];

const importOrderRules = {
  'import/order': [
    2,
    {
      groups: [['builtin', 'external'], 'internal', ['parent', 'sibling'], 'index', 'type'],
    },
  ],
  'import/consistent-type-specifier-style': [2, 'prefer-top-level'],
};

const languageOptionsWithTsConfig = { parserOptions: { project: './tsconfig.json' } };
const reactFiles = [
  `packages/html-reporter/src/**/*.ts`,
  `packages/html-reporter/src/**/*.tsx`,
  `packages/recorder/src/**/*.ts`,
  `packages/recorder/src/**/*.tsx`,
  `packages/trace-viewer/src/**/*.ts`,
  `packages/trace-viewer/src/**/*.tsx`,
  `packages/dashboard/src/**/*.ts`,
  `packages/dashboard/src/**/*.tsx`,
  `packages/web/src/**/*.ts`,
  `packages/web/src/**/*.tsx`,
];

const noProcessExitSyntax = {
  selector: "CallExpression[callee.name='processExit']",
  message: 'Please use gracefullyProcessExitDoNotHang function to exit the process.',
};

function reactPackageSection(packageName) {
  return {
    files: [`packages/${packageName}/src/**/*.ts`, `packages/${packageName}/src/**/*.tsx`, `packages/web/src/**/*.ts`, `packages/web/src/**/*.tsx`],
    languageOptions: languageOptionsWithTsConfig,
    rules: {
      ...baseRules,
      'no-console': 2,
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXElement > JSXText[value=/^;\n/]',
          message: 'Unexpected semicolon after JSX element',
        },
      ],
    },
  };
}

/** Bun identifies its built-in rule sets by their plugin metadata. */
export const nativePlugins = {
  '@typescript-eslint': { meta: { name: '@typescript-eslint/eslint-plugin' } },
  'react': { meta: { name: 'eslint-plugin-react' } },
  'react-hooks': { meta: { name: 'eslint-plugin-react-hooks' } },
  'import': { meta: { name: 'eslint-plugin-import' } },
};

export const typescript = { parser: { meta: { name: 'typescript-eslint/parser' } }, parserOptions: { ecmaFeatures: { jsx: true } } };

export default [
  { plugins: nativePlugins, linterOptions: { reportUnusedDisableDirectives: 'error', reportUnusedInlineConfigs: 'error' } },
  {
    files: ['utils/check_deps.js', 'utils/linux-browser-dependencies/inside_docker/list_dependencies.js'],
    languageOptions: { sourceType: 'commonjs' },
  },
  { files: ['**/*.ts', '**/*.tsx'], languageOptions: typescript },
  {
    ignores,
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    ignores: ['utils/**', '**/*.d.ts'],
    rules: {
      ...baseRules,
      /** Playwright also uses leading underscores for private fixture names and parameter properties. */
      '@typescript-eslint/no-unused-vars': ['error', { args: 'all', caughtErrors: 'all', argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'flashwright/copyright': 'error',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs,ts,tsx,jsx}'],
    plugins: { flashwright: checks },
    rules: { 'flashwright/jsdoc-only': 'error' },
  },
  {
    files: ['packages/**/*.ts'],
    languageOptions: languageOptionsWithTsConfig,
    rules: {
      'no-console': 2,
      'no-restricted-properties': [
        2,
        {
          object: 'process',
          property: 'exit',
          message: 'Please use gracefullyProcessExitDoNotHang function to exit the process.',
        },
        { object: 'process', property: 'stdout' },
        { object: 'process', property: 'stderr' },
      ],
      'no-restricted-syntax': ['error', noProcessExitSyntax],
    },
  },
  {
    files: ['packages/**/*.ts'],
    rules: {
      ...importOrderRules,
    },
  },
  {
    files: ['packages/playwright/**/*.ts'],
    rules: {
      ...noFloatingPromisesRules,
    },
  },
  {
    files: ['packages/playwright-core/src/**/*.ts'],
    ignores: ['packages/playwright-core/src/entry/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/coreBundle'],
              message: 'coreBundle can only be imported from entry/ files. Use direct imports instead.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/playwright-core/src/**/*.ts'],
    ignores: ['packages/playwright-core/src/package.ts', 'packages/playwright-core/src/cli/programWithTestStub.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'exit',
          message: 'Please use gracefullyProcessExitDoNotHang function to exit the process.',
        },
        { object: 'process', property: 'stdout' },
        { object: 'process', property: 'stderr' },
        {
          object: 'require',
          property: 'resolve',
          message: 'Use libPath() from package.ts instead of require.resolve.',
        },
      ],
    },
  },
  {
    files: ['packages/playwright-core/src/tools/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/client', '**/client/**'],
              message: 'tools/ must not import from client/',
            },
            {
              group: ['**/coreBundle'],
              message: 'coreBundle can only be imported from entry/ files. Use direct imports instead.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        noProcessExitSyntax,
        {
          selector: 'TSAsExpression > TSAnyKeyword',
          message:
            "Avoid 'as any' — risk of accidentally casting to client interfaces. Use a precise type or add an eslint-disable with justification.",
        },
      ],
    },
  },
  {
    files: ['packages/isomorphic/**/*.ts'],
    languageOptions: languageOptionsWithTsConfig,
    rules: {
      'no-restricted-globals': ['error', ...noNodeGlobalsRuleList, ...noWebGlobalsRuleList],
      ...noFloatingPromisesRules,
      ...noBooleanCompareRules,
    },
  },
  {
    files: ['packages/injected/src/**/*.ts'],
    languageOptions: languageOptionsWithTsConfig,
    rules: {
      'no-restricted-globals': ['error', ...noWebGlobalsRuleList],
      ...noFloatingPromisesRules,
      ...noBooleanCompareRules,
    },
  },
  {
    files: ['packages/playwright-core/src/client/**/*.ts', 'packages/protocol/src/**/*.ts'],
    languageOptions: languageOptionsWithTsConfig,
    rules: {
      'no-restricted-globals': ['error', ...noNodeGlobalsRuleList],
      ...noFloatingPromisesRules,
      ...noBooleanCompareRules,
    },
  },
  {
    files: ['tests/**/*.spec.js', 'tests/**/*.ts'],
    languageOptions: { parserOptions: { project: './tests/tsconfig.json' } },
    rules: noFloatingPromisesRules,
  },
  {
    files: reactFiles,
    rules: reactRules,
  },
  reactPackageSection('html-reporter'),
  reactPackageSection('recorder'),
  reactPackageSection('trace-viewer'),
];
