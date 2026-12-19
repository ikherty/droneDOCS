module.exports = {
  env: {
    browser: true,
    es2021: true,
    node: true,
  },
  extends: [
    "eslint:recommended",
    "plugin:vue/essential",
    "plugin:@typescript-eslint/recommended",
    "plugin:markdown/recommended",
    "prettier",
  ],
  parser: "vue-eslint-parser",
  parserOptions: {
    ecmaVersion: "latest",
    parser: "@typescript-eslint/parser",
    sourceType: "module",
  },
  ignorePatterns: [
    "!docs/.vitepress",
    "docs/.vitepress/cache",
    "docs/.vitepress/dist",
    "node_modules",
    "docs/public/orbit/vendor/",
  ],
  plugins: ["vue", "@typescript-eslint", "prettier", "markdown"],
  rules: {
    "prettier/prettier": "warn",
  },
};
