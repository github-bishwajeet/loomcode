import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * In dev, the Loom server may pick a different port if 4580 is busy, so the UI asks
 * Vite where it is. Vite reads ~/.loomcode/server.json, written by the server on start.
 */
function loomServerLocator(): Plugin {
  const file = join(process.env.LOOM_DATA_DIR ?? join(homedir(), ".loomcode"), "server.json");
  return {
    name: "loom-server-locator",
    configureServer(server) {
      server.middlewares.use("/__loom/server", (_req, res) => {
        try {
          const { port } = JSON.parse(readFileSync(file, "utf8")) as { port: number };
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ wsUrl: `ws://127.0.0.1:${port}/ws` }));
        } catch {
          res.statusCode = 503;
          res.end(JSON.stringify({ error: "Loom server is not running yet" }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), loomServerLocator()],
  server: { host: "127.0.0.1", port: 5173 },
});
