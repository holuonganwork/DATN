import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(ROOT_DIR, "..", "..");

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    fs: {
      allow: [PROJECT_ROOT],
    },
  },
  resolve: {
    alias: {
      "@certchain/verifier-sdk": path.resolve(PROJECT_ROOT, "packages/verifier-sdk/src/index.ts"),
      "@certchain/credential-core": path.resolve(
        PROJECT_ROOT,
        "packages/credential-core/src/index.ts",
      ),
      "@certchain/blockchain": path.resolve(PROJECT_ROOT, "packages/blockchain/src/index.ts"),
    },
  },
});
