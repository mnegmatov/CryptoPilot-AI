import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    // Ignore macOS/iCloud duplicate conflict files
    exclude: ["**/node_modules/**", "**/.next/**", "**/* [0-9].*", "**/* [0-9][0-9].*"],
    // Integration suites share the same local paper ledgers.
    fileParallelism: false,
  },
});
