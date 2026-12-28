// Lint and the architecture rules. Every rule named in AGENTS.md lives here, and each one has a
// canary in scripts/architecture.test.ts that must keep failing.
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const ENGINE = "packages/engine/src";

const PURE = "engine-is-pure: the engine reads no clock, network, environment or randomness.";
const EXACT = "exact-arithmetic: quantities are Rational or decimal strings, never a JS number.";

const NO_SQL =
  "api-has-no-sql: the API calls @plimsoll/db, where every query is tested for isolation.";

const WEB_API =
  "web-uses-the-api: the web app reads and writes through the public API only, in src/lib/api.ts " +
  "and the sign-in actions.";
const COLOURS =
  "no-raw-colours: colours are tokens in packages/ui/src/tokens.css, and styles are classes.";
const COLOUR = "#([0-9a-fA-F]{3,4}){1,2}\\b|\\b(rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\\(";

const banned = (names, message) => names.map((name) => ({ name, message }));

export default tseslint.config(
  {
    ignores: [
      "**/node_modules",
      "**/coverage",
      "**/dist",
      "**/.data",
      "**/.next",
      "**/.vercel",
      "**/next-env.d.ts",
      "**/generated",
    ],
  },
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
    files: ["apps/web/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-globals": ["error", ...banned(["fetch", "XMLHttpRequest"], WEB_API)],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^(@plimsoll/(db|api)|pg$)|/(packages/db|apps/api)/", message: WEB_API },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=/${COLOUR}/]`, message: COLOURS },
        { selector: `TemplateElement[value.raw=/${COLOUR}/]`, message: COLOURS },
        { selector: "JSXAttribute[name.name='style']", message: COLOURS },
      ],
    },
  },
  {
    files: [
      "apps/web/src/lib/api.ts",
      "apps/web/src/lib/upload.ts",
      "apps/web/src/app/sign-in/actions.ts",
    ],
    rules: { "no-restricted-globals": "off" },
  },
  {
    files: [
      "packages/*/test/**/*.ts",
      "apps/*/test/**/*.ts",
      "apps/web/e2e/**/*.ts",
      "scripts/**/*.ts",
    ],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    files: ["**/*.js", "**/vitest.config.ts"],
    ...tseslint.configs.disableTypeChecked,
  },
);
