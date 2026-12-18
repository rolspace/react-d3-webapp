module.exports = {
  ...require('prettier-config-standard'),
  // Match the overrides in eslint.config.mjs, which takes precedence.
  trailingComma: 'all', // @stylistic/comma-dangle: always-multiline
  jsxSingleQuote: false, // @stylistic/jsx-quotes: prefer-double
  printWidth: 120,
}
