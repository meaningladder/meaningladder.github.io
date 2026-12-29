// Four checks, no style opinions. The three house rules live in lint/rules.js, each with the bug it stands for.
import globals from "globals";
import house from "./lint/rules.js";

export default [
  { ignores: ["node_modules/", ".venv/", "graphify-out/", ".claude/"] },
  { files: ["**/*.{js,mjs}"], languageOptions: { globals: { ...globals.browser, ...globals.node, ...globals.serviceworker } }, rules: { "no-undef": "error" } },
  { files: ["js/*.js"], plugins: { house }, rules: {
    "house/storage-needs-try": "error", "house/fetch-needs-timeout": "error", "house/no-cached-failure": "error" } },
];
