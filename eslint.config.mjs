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
  globalIgnores([".next/**", "out/**", "dist/**", "coverage/**", "next-env.d.ts"]),
]);
