import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "bundle",
    emptyOutDir: true,
  },
  test: {
    environment: "node",
    include: ["tests/frontend/**/*.test.ts"],
  },
});
