// Lint and the architecture rules. Every rule named in AGENTS.md lives here, and each one has a
// canary in scripts/architecture.test.ts that must keep failing.
import js from "@eslint/js";
import tseslint from "typescript-eslint";

const ENGINE = "packages/engine/src";

const PURE = "engine-is-pure: the engine reads no clock, network, environment or randomness.";
const EXACT = "exact-arithmetic: quantities are Rational or decimal strings, never a JS number.";

const NO_SQL =
  "api-has-no-sql: the API calls @plimsoll/db, where every query is tested for isolation.";

const banned = (names, message) => names.map((name) => ({ name, message }));

export default tseslint.config(
  { ignores: ["**/node_modules", "**/coverage", "**/dist", "**/.data"] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // TypeScript itself reports undefined names, and knows the runtime's globals.
      "no-undef": "off",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: [`${ENGINE}/**/*.ts`],
    rules: {
      "no-restricted-globals": [
        "error",
        ...banned(
          ["Date", "fetch", "process", "crypto", "performance", "setTimeout", "globalThis"],
          PURE,
        ),
        ...banned(["Number", "parseFloat", "parseInt", "Math"], EXACT),
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              // Relative files, and one function from Node: a hash is a pure function.
              regex: "^(?!\\.{1,2}/|node:crypto$)",
              message: `${PURE} Import only relative files, and createHash from node:crypto.`,
            },
            {
              group: ["node:crypto"],
              allowImportNames: ["createHash"],
              message: `${PURE} Only createHash.`,
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "ImportExpression", message: `${PURE} No dynamic imports.` },
        { selector: "Literal[raw=/^[0-9]*\\.[0-9]/]", message: `${EXACT} Write "1.05".` },
        { selector: "UnaryExpression[operator='+']", message: EXACT },
      ],
    },
  },
  {
    files: ["apps/api/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { name: "pg", message: NO_SQL }],
      "no-restricted-syntax": [
        "error",
        { selector: "CallExpression[callee.property.name='query']", message: NO_SQL },
      ],
    },
  },
  {
    files: ["packages/*/test/**/*.ts", "apps/*/test/**/*.ts", "scripts/**/*.ts"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    files: ["**/*.js", "**/vitest.config.ts"],
    ...tseslint.configs.disableTypeChecked,
  },
);
