import { get } from "node:http";

import { expect, test } from "vitest";

import { application } from "../../../src/core/service/platform/server/app.ts";
import { Auth } from "../../../src/core/service/platform/server/auth.ts";
import { codexHost } from "../../../src/hosts/codex/service/host.ts";
import {
  emptyConsole,
  jsonPost,
  listenOnLoopback,
  sessionCookie,
} from "./http-test-harness.ts";

// Node's fetch derives Host from the URL; use HTTP directly to emulate a LAN URL.
function pageAt(base: string, host: string) {
  return new Promise<string>((resolve, reject) => {
    get(base, { headers: { Host: host } }, (response) => {
      let body = "";
      response.setEncoding("utf8");

      response.on("data", (chunk: string) => {
        body += chunk;
      });

      response.on("end", () => resolve(body));
      response.on("error", reject);
    }).on("error", reject);
  });
}

test.for([
  { network: false, origin: "http://127.0.0.1:17317" },
  { network: true, origin: "http://127.0.0.1:17317" },
  { network: true, origin: "https://console.example" },
])(
  "LAN console origins are opt-in (network: $network, origin: $origin)",
  async ({ network, origin }, t) => {
    const { control, html } = await emptyConsole(t);
    const lanOrigin = "http://192.168.1.20:17317";

    const app = application(
      control,
      new Auth("test-token"),
      [codexHost],
      origin,
      html,
      network ? [lanOrigin] : [],
    );

    const base = await listenOnLoopback(t, app);
    const post = jsonPost(base, { Origin: lanOrigin });

    expect(await pageAt(base, "192.168.1.20:17317")).toBe(
      network ? lanOrigin : origin,
    );

    expect(await pageAt(base, "untrusted.example:17317")).toBe(origin);

    const login = await post("/api/login", { token: "test-token" });

    expect(login.status).toBe(network ? 200 : 403);

    if (network) {
      expect(login.headers.get("access-control-allow-origin")).toBe(lanOrigin);

      expect(login.headers.get("set-cookie")).toContain("HttpOnly");
      expect(login.headers.get("set-cookie")).toContain("SameSite=Strict");
      expect(login.headers.get("set-cookie")).not.toContain("Secure");

      const canonicalLogin = await post(
        "/api/login",
        { token: "test-token" },
        { Origin: origin },
      );

      expect(canonicalLogin.status).toBe(200);

      expect(canonicalLogin.headers.get("set-cookie")?.includes("Secure")).toBe(
        origin.startsWith("https:"),
      );

      const wrongToken = await post("/api/login", { token: "wrong-token" });

      expect(wrongToken.status).toBe(401);

      // A malformed body still gets 401, since bodies are parsed after authentication.
      const unauthenticated = await fetch(
        `${base}/api/user-tools/app_send_message`,
        {
          method: "POST",
          headers: { Origin: lanOrigin, "Content-Type": "application/json" },
          body: "{",
        },
      );

      expect(unauthenticated.status).toBe(401);

      const session = sessionCookie(login);

      const csrf = await fetch(`${base}/api/tools/list_tasks`, {
        method: "POST",
        headers: { Origin: lanOrigin, Cookie: session },
      });

      expect(csrf.status).toBe(403);
      expect(await csrf.json()).toEqual({ error: "CSRF header required" });

      const authenticated = await post(
        "/api/tools/list_tasks",
        { scope: "all" },
        {
          Origin: lanOrigin,
          Cookie: session,
          "X-Subagent-Platform": "1",
        },
      );

      expect(authenticated.status).toBe(200);
      expect(await authenticated.json()).toEqual({ result: [] });
    }

    const denied = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { Origin: "http://untrusted.example:17317" },
    });

    expect(denied.status).toBe(403);
  },
);
