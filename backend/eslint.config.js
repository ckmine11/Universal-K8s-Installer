// ESLint: errors are real bugs (undefined names, unreachable code, bad regexes);
// leftovers (unused names, needless escapes) are warnings. `npm run lint` fails on errors only.
import js from '@eslint/js'
import globals from 'globals'

export default [
    { ignores: ['node_modules/**', 'public/**', 'data/**'] },
    js.configs.recommended,
    {
        files: ['**/*.js'],
        languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
        rules: {
            'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
            'no-empty': ['warn', { allowEmptyCatch: true }],
            'no-useless-escape': 'warn',
            'no-regex-spaces': 'warn',
            'no-control-regex': 'off',   // ANSI / control characters are stripped on purpose
        },
    },
    // the Gateway Agent runs on users' machines as CommonJS (bundled by build-agent.js)
    { files: ['src/services/agent.js'], languageOptions: { sourceType: 'commonjs' } },
]
