import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: ["vendor/**", "**/node_modules/**", "**/node_modules.nosync/**", "coverage/**", "data/**", "**/*.d.ts"],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  ...tseslint.configs.stylistic,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      // Console output could leak request content; the server logs through its own redacting logger.
      "no-console": "error",
      eqeqeq: ["error", "always"],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["src/dashboard/**/*.js"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ["test/**", "eval/**"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    // The CLI and the measurement scripts talk to a human on the terminal.
    files: ["src/cli.ts", "eval/**", "scripts/**", "bin/**"],
    rules: { "no-console": "off" },
  },
);
