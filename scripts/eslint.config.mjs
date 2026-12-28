import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default defineConfig([
  {
    ignores: ["dist/**", "dist-demo/**", "build/**", "release/**", "coverage/**", "test-results/**", "playwright-report/**", "third-party/**", ".venv/**"],
  },
  // The macOS host runs this file as the body of an async function, so it cannot parse as a script or module.
  { ignores: ["tests/webkit.js"] },
  {
    files: ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: "latest" },
    linterOptions: { reportUnusedDisableDirectives: "error", reportUnusedInlineConfigs: "error" },
    // Omitting fields by destructuring them away is intended; a leading underscore names a deliberate discard.
    rules: { "no-unused-vars": ["error", { ignoreRestSiblings: true, varsIgnorePattern: "^_", argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }] },
  },
  {
    files: ["**/*.{ts,mts,cts,tsx}"],
    extends: [tseslint.configs.recommended],
    languageOptions: { parserOptions: { onUnsupportedTypeScriptVersion: "error" } },
  },
  {
    files: ["src/**/*.{js,jsx,ts,tsx}"],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
    extends: [reactHooks.configs.flat.recommended],
    rules: Object.fromEntries(Object.entries(reactHooks.configs.flat.recommended.rules).map(([rule, setting]) => [
      rule, Array.isArray(setting) ? ["error", ...setting.slice(1)] : "error",
    ])),
  },
  {
    files: ["electron/**/*.{js,mjs,cjs}", "scripts/**/*.{js,mjs,cjs}", "*.{js,mjs,cjs,ts}"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["shared/**/*.{js,mjs,cjs}", "tests/**/*.{js,mjs,cjs,ts}"],
    languageOptions: { globals: { ...globals.node, ...globals.browser, ...globals.worker } },
    // Playwright fixtures must destructure their first argument, even when a test uses none.
    rules: { "no-empty-pattern": ["error", { allowObjectPatternsAsParameters: true }] },
  },
  {
    files: ["electron/photo-previews.mjs", "scripts/companion-worker.mjs"],
    languageOptions: { globals: globals.worker },
  },
  {
    files: ["native/**/*.js"],
    languageOptions: { globals: globals.browser },
  },
]);
