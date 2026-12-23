import js from "@eslint/js";
import markdown from "@eslint/markdown";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import vue from "eslint-plugin-vue";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores(["docs/.vitepress/cache/", "docs/.vitepress/dist/", "docs/public/orbit/vendor/"]),
  {
    files: ["**/*.{js,cjs,mjs,ts,vue}"],
    extends: [js.configs.recommended, tseslint.configs.recommended, vue.configs["flat/essential"]],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { parser: tseslint.parser },
    },
  },
  {
    // Code blocks inside the articles: lint them as their own files.
    files: ["**/*.md"],
    plugins: { markdown },
    processor: "markdown/markdown",
  },
  prettier,
]);
