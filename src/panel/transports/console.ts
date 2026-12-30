import { toolReplyError } from "../../core/shared/panel/tool-reply.ts";
import { SendRejectedError } from "../../core/shared/tasks/conversation/send-errors.ts";
import { CONNECTION } from "../app/state/connection.ts";
import type { Transport, TransportEvents } from "../app/state/types.ts";
import { downloadFile } from "../shared/utils/download-file.ts";
import { decodePanelToolResult } from "./event-decoding.ts";

const LOGIN_PATH = "/api/login";

export class ConsoleTransport implements Transport {
  readonly embedded = false;
  private events?: TransportEvents;
  private stream?: EventSource;
  /** A successful login or stream restart supersedes earlier authentication failures. */
  private session = 0;
  private disposed = false;
  constructor(
    private origin: string,
    private request: typeof fetch = fetch.bind(globalThis),
    private createStream = (url: string) =>
      new EventSource(url, { withCredentials: true }),
  ) {}

  async connect(events: TransportEvents) {
    this.events = events;
  }

  private async api(path: string, body: unknown) {
    if (this.disposed) throw new Error("The console has closed.");

    const session = this.session;

    const response = await this.request(this.origin + path, {
      credentials: "include",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Subagent-Platform": "1",
      },
      body: JSON.stringify(body),
    });

    // Authentication rejects a request before any tool runs, so a send was
    // not accepted and its retry identity can go.
    if (response.status === 401 && path !== LOGIN_PATH) {
      if (session === this.session) {
        this.stream?.close();
        this.stream = undefined;
        this.events?.login();
      }

      throw new SendRejectedError("Connect the console to continue.");
    }

    const result = await response.json();

    if (!response.ok) {
      throw toolReplyError(result.error ?? "Request failed", result);
    }

    return result;
  }

  async tool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return decodePanelToolResult<T>(
      name,
      (
        await this.api(
          "/api/tools/" + (name === "start_task" ? "app_start_task" : name),
          args,
        )
      ).result,
      this.events?.timing,
    );
  }

  async login(token: string) {
    await this.api(LOGIN_PATH, { token });
    this.session++;
  }

  async saveFile(file: File) {
    downloadFile(file);

    return "saved" as const;
  }

  watch() {
    // EventSource retries transient errors itself. Replace only a terminal stream.
    if (
      this.disposed ||
      (this.stream && this.stream.readyState !== this.stream.CLOSED)
    ) {
      return;
    }

    this.stream = this.createStream(this.origin + "/api/events");
    this.session++;
    this.stream.onopen = () => this.events?.status(CONNECTION.connected);
    this.stream.onerror = () => this.events?.status(CONNECTION.reconnecting);

    this.stream.addEventListener("change", (event) =>
      this.events?.revision(event.data),
    );

    this.stream.addEventListener("delta", (event) =>
      this.events?.draft(JSON.parse(event.data)),
    );
  }

  dispose() {
    this.disposed = true;
    this.session++;
    this.stream?.close();
  }
}
