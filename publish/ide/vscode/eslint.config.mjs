// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["out/", "node_modules/", ".vscode-test/", "eslint.config.mjs"] },
  {
    files: ["**/*.ts"],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // THE PLUGIN HOLDS NO RULES, AND ITS LOGIC IS TESTED WITHOUT AN EDITOR: src/core never imports vscode.
    files: ["src/core/**/*.ts", "test/unit/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [{ name: "vscode", message: "src/core is editor-free so mocha can test it; put vscode calls in src/vscode." }] }],
    },
  },
);
