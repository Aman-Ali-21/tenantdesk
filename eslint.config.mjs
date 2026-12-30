import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      // Errors must be fixed, not silenced (guide, section 0).
      "@typescript-eslint/ban-ts-comment": "error",
    },
  },
  {
    // Sign-in data has no row-level security, so one module owns it.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/modules/auth/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/db/schema",
              importNames: ["accounts", "sessions", "verifications"],
              message: "Use the auth module.",
            },
          ],
        },
      ],
    },
  },
  {
    // Nor do users. The orgs repository joins them to list members.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/modules/auth/**", "src/modules/orgs/repository.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@/db/schema",
              importNames: ["accounts", "sessions", "users", "verifications"],
              message: "Use the auth module.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "dist/**", "coverage/**", "next-env.d.ts"]),
]);
