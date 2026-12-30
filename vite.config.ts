// Development server for the panel UI: React Fast Refresh inside a mock MCP
// Apps host (dev/panel/host/). Production bundles still come from scripts/build-panel.mjs.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { claudePreview } from "./dev/claude-code/dev-host.ts";
import {
  DEV_HOST,
  DEV_HOST_CHECKOUT_HEADER,
  devHostCheckout,
} from "./dev/panel/dev-host.ts";
import { fixtureServicePlugin } from "./dev/panel/fixture-service/plugin.ts";
import {
  dataDirectory,
  setting,
} from "./src/core/service/platform/service/environment.ts";
import { readServiceMetadata } from "./src/core/service/platform/service/metadata.ts";
import { defaultPort } from "./src/core/service/platform/service/runtime.ts";
import {
  adminTokenPath,
  storedToken,
} from "./src/core/service/platform/service/token.ts";

const root = import.meta.dirname;
// Same optional .env as npm run dev/start; shell variables take precedence.
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));

// Resolve the address at startup, but read the token per request.
function serviceOrigin() {
  const configured = setting("URL") ?? setting("ORIGIN");
  if (configured) return configured;

  return (
    readServiceMetadata(dataDirectory())?.origin ??
    `http://127.0.0.1:${defaultPort}`
  );
}

function serviceToken() {
  try {
    return setting("TOKEN") ?? storedToken(adminTokenPath(dataDirectory()));
  } catch {
    return undefined;
  }
}

export default defineConfig({
  root: "dev/panel/host",
  // Linked checkouts share node_modules. Vite clears optimized dependencies when the root changes.
  cacheDir: join(root, ".subagent-platform", "vite"),
  plugins: [react(), fixtureServicePlugin(), claudePreview()],
  define: {
    // Codex sends sandboxCwd as a file URI; plain paths are ignored.
    __DEV_HOST_CWD__: JSON.stringify(pathToFileURL(root).href),
  },
  server: {
    ...DEV_HOST,
    strictPort: true,
    headers: { [DEV_HOST_CHECKOUT_HEADER]: devHostCheckout(root) },
    fs: { allow: [root] },
    proxy: {
      // The mock host talks MCP to the real service, as Codex does. The admin
      // token is added here so it never reaches the browser.
      "/service": {
        target: serviceOrigin(),
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/service/, ""),
        configure: (proxy) =>
          proxy.on("proxyReq", (request) => {
            // The service only accepts its own origin; this request is server-side.
            request.removeHeader("origin");
            request.removeHeader("referer");
            const token = serviceToken();
            if (token) request.setHeader("Authorization", `Bearer ${token}`);
          }),
      },
    },
  },
});
