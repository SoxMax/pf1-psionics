import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default [
  // Base configuration for all files
  {
    files: ["**/*.mjs", "**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        // Browser globals
        console: "readonly",
        document: "readonly",
        Event: "readonly",
        EventTarget: "readonly",
        window: "readonly",
        
        // Node globals
        __dirname: "readonly",
        __filename: "readonly",
        process: "readonly",
        
        // Foundry VTT globals
        AbortController: "readonly",
        Actor: "readonly",
        Application: "readonly",
        CONFIG: "readonly",
        CONST: "readonly",
        ChatMessage: "readonly",
        Dialog: "readonly",
        DocumentSheetConfig: "readonly",
        DragDrop: "readonly",
        FormApplication: "readonly",
        HTMLInputElement: "readonly",
        Hooks: "readonly",
        Item: "readonly",
        RollPF: "readonly",
        TextEditor: "readonly",
        User: "readonly",
        canvas: "readonly",
        foundry: "readonly",
        fromUuid: "readonly",
        fromUuidSync: "readonly",
        game: "readonly",
        libWrapper: "readonly",
        lang: "readonly",
        pf1: "readonly",
        ui: "readonly",

      },
    },
    rules: {
      ...js.configs.recommended.rules,
      "no-unused-vars": ["error", {
        argsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_"
      }],
      "no-console": "off",
      "semi": ["error", "always"],
      "quotes": ["error", "double", { avoidEscape: true }],
    },
  },
  
  // Quench test files
  {
    files: ["test/quench/**/*.mjs"],
    languageOptions: { globals: { quench: "readonly" } },
  },

  // Node scripts
  {
    files: ["tools/extract-pf1-source.mjs", "tools/run-quench.mjs"],
    languageOptions: { globals: { setTimeout: "readonly", clearTimeout: "readonly", quench: "readonly" } },
  },

  // Conversion tools and their tests (Node)
  {
    files: ["tools/convert/**/*.mjs", "test/unit/convert.test.mjs"],
    languageOptions: { globals: { structuredClone: "readonly" } },
  },

  // TypeScript configuration (if you add TypeScript files in the future)
  ...tseslint.configs.recommended.map(config => ({
    ...config,
    files: ["**/*.ts", "**/*.tsx"],
  })),

  // Ignore patterns
  {
    ignores: [
      "node_modules/**",
      "packs/**",
      "dist/**",
      "build/**",
      "*.min.js",
    ],
  },
];
