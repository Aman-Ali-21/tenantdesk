// Bundles the worker and database scripts into plain JavaScript, so the production
// image needs neither TypeScript nor a full node_modules folder.
import { build } from "esbuild";

await build({
  entryPoints: {
    worker: "src/worker/main.ts",
    "db-setup": "src/db/cli/setup.ts",
    "db-migrate": "src/db/cli/migrate.ts",
  },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  sourcemap: true,
  logLevel: "info",
  // Optional native alternatives that this project does not install.
  external: ["pg-native", "@valkey/valkey-glide"],
  // Some bundled packages are CommonJS and still call require for Node's own modules.
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
