import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const target = process.env.STUDIO_URL ?? "http://127.0.0.1:4777";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  build: { outDir: "../dist/ui", emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { port: 4778, proxy: { "/api": target, "/files": target, "/ws": { target, ws: true } } },
});
