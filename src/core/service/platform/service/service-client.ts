import { within } from "../timeout.ts";
import { serviceIdentity } from "./identity.ts";

/** Names the Windows data directory of the apps a proxy in WSL relays for. */
export const windowsDataHeader = "x-windows-data";

/** Where the service listens and the token its API takes. */
export type ServiceConnection = {
  origin: string;
  token: string;
  /**
   * Set when the service is draining for this version. Resolves once it
   * exits, when the caller should reconnect to start this version.
   */
  draining?: () => Promise<void>;
};

export type ServiceCall = {
  /** How long the call may take once connected, in milliseconds. */
  timeout: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Whether sending the call twice is harmless. */
  readOnly?: boolean;
};

/** Send an authenticated JSON request to a service that proved it holds this token. */
export function postServiceApi(
  { origin, token }: ServiceConnection,
  path: string,
  body: unknown,
  { timeout, headers, signal }: ServiceCall,
) {
  const { windowsData } = serviceIdentity();
  const deadline = AbortSignal.timeout(timeout);

  return fetch(`${origin}/api/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Subagent-Platform": "1",
      ...(windowsData && {
        [windowsDataHeader]: encodeURIComponent(windowsData),
      }),
      ...headers,
    },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    redirect: "error",
  });
}

/** A refused connection never reached the service. A dropped one may have. */
export function connectionFailure(error: unknown) {
  const code = (error as { cause?: { code?: string } }).cause?.code;

  if (code === "ECONNREFUSED") return "refused";
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET") return "dropped";

  return undefined;
}

/** Only read-only calls can safely retry a dropped connection. */
export function retryable(error: unknown, readOnly = false) {
  const failure = connectionFailure(error);

  return failure === "refused" || (readOnly && failure === "dropped");
}

/** An open presence stream keeps a plugin service alive for this connection. */
function holdPresence(
  { origin, token }: ServiceConnection,
  signal: AbortSignal,
) {
  return fetch(`${origin}/api/service/presence`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: "error",
    signal,
  })
    .then((response) => response.body?.pipeTo(new WritableStream()))
    .catch(() => {});
}

type ConnectionAttempt = {
  pending: Promise<ServiceConnection>;
  forget: () => void;
};

/**
 * The stdio proxy's link to the service. The connection starts on first
 * use, or early through `connect`, so the MCP handshake never waits for a
 * cold service start. A failed connection attempt is forgotten, and a call
 * that finds the service gone reconnects, starting a new service, and is
 * sent once more when that is safe. When the service drains for this
 * version, the client reconnects as soon as it exits.
 */
export function serviceClient(
  connect: () => Promise<ServiceConnection>,
  connectTimeout = 60000,
) {
  let current: ConnectionAttempt | undefined;

  function connection(): ConnectionAttempt {
    if (current) return current;
    const presence = new AbortController();

    const attempt: ConnectionAttempt = {
      pending: connect(),
      forget: () => {
        // A concurrent call may already have replaced this connection.
        if (current !== attempt) return;
        current = undefined;
        presence.abort();
      },
    };

    attempt.pending.then((service) => {
      // Losing presence forgets the connection. Only a call or a handoff restarts it.
      void holdPresence(service, presence.signal).then(attempt.forget);
      if (service.draining) void replaceAfter(service.draining, attempt.forget);
    }, attempt.forget);

    current = attempt;

    return attempt;
  }

  /** Start the replacement even if no call is waiting. Older proxies rely on it. */
  async function replaceAfter(
    draining: () => Promise<void>,
    forget: () => void,
  ) {
    try {
      await draining();
      forget();
      const { origin } = await connection().pending;
      console.error(`Replaced the Subagent Platform service at ${origin}`);
    } catch (error) {
      console.error(
        `Could not start the Subagent Platform service after the handoff: ${String(error)}`,
      );
    }
  }

  /** Posts to `/api/<path>` with the service token. */
  async function post(
    path: string,
    body: unknown,
    call: ServiceCall,
    retry = true,
  ): Promise<Response> {
    const attempt = connection();

    const service = await within(
      attempt.pending,
      `The Subagent Platform service did not start within ${connectTimeout / 1000} s`,
      connectTimeout,
    );

    try {
      return await postServiceApi(service, path, body, call);
    } catch (error) {
      if (!retry || !retryable(error, call.readOnly)) throw error;
      attempt.forget();

      return post(path, body, call, false);
    }
  }

  return { connect: () => connection().pending, post };
}
