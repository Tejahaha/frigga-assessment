import js from "@eslint/js";
import ts from "typescript-eslint";
import globals from "globals";
export default ts.config(
  { ignores: ["**/dist/**", "node_modules/**", ".runtime/**", ".cache/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } }, rules: { "@typescript-eslint/no-explicit-any": "error" } },
  { files: ["**/*.ts", "**/*.mjs"], rules: { curly: ["error", "all"] } },
);
