import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * In dev, the Rig server may pick a different port if 4580 is busy, so the UI asks
 * Vite where it is. Vite reads ~/.rigcode/server.json, written by the server on start.
 */
function rigServerLocator(): Plugin {
  const file = join(process.env.RIG_DATA_DIR ?? join(homedir(), ".rigcode"), "server.json");
  return {
    name: "rig-server-locator",
    configureServer(server) {
      server.middlewares.use("/__rig/server", (_req, res) => {
        try {
          const { port } = JSON.parse(readFileSync(file, "utf8")) as { port: number };
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ wsUrl: `ws://127.0.0.1:${port}/ws` }));
        } catch {
          res.statusCode = 503;
          res.end(JSON.stringify({ error: "Rig server is not running yet" }));
        }
      });
    },
  };
}

const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8")) as {
  version: string;
};

export default defineConfig({
  define: {
    __RIG_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [react(), tailwindcss(), rigServerLocator()],
  resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
  server: { host: "127.0.0.1", port: 5173 },
});
