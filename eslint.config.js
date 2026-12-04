import eslintReact from "@eslint-react/eslint-plugin";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import { reactRefresh } from "eslint-plugin-react-refresh";
import reactYouMightNotNeedAnEffect from "eslint-plugin-react-you-might-not-need-an-effect";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  {
    ignores: [
      "dist/**",
      ".scope-local/**",
      "archive/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [
      reactHooks.configs.flat.recommended,
      eslintReact.configs["recommended-type-checked"],
      reactRefresh.configs.vite(),
      jsxA11y.flatConfigs.recommended,
      reactYouMightNotNeedAnEffect.configs.recommended,
    ],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      // ①〜②: 強制エラーにせず気づき用に落とす
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-refresh/only-export-components": "warn",

      // ④ 悪（誤検知・UX悪化・バグ誘発・重複）をすべてオフ
      "jsx-a11y/no-autofocus": "off",
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
      "react-hooks/immutability": "off",
      "@eslint-react/web-api-no-leaked-event-listener": "off",
      "@eslint-react/set-state-in-effect": "off",
      "@eslint-react/exhaustive-deps": "off",
      "react-you-might-not-need-an-effect/no-adjust-state-on-prop-change": "off",
      "react-you-might-not-need-an-effect/no-event-handler": "off",
      "react-you-might-not-need-an-effect/no-external-store-subscription": "off",
    },
  },
);
