interface RevisionContext {
  closed(): boolean;
  hidden(): boolean;
  busy(): boolean;
  refresh(): void;
}

/** How long changes gather before the refresh they trigger. */
const THROTTLE_MS = 100;
/** How long to wait for writes the stream cannot announce, such as CLI project changes. */
const FALLBACK_MS = 30_000;

/**
 * Turns the service revisions a transport streams into refreshes. A new
 * revision schedules one refresh, which later changes join until it runs,
 * so a task streaming events still refreshes every `THROTTLE_MS`. A hidden
 * or busy panel keeps a due refresh pending until `resume`.
 */
export class RevisionTrigger {
  private last?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private fallback?: ReturnType<typeof setTimeout>;
  private pending = false;
  constructor(private context: RevisionContext) {}

  /** A revision from the transport; the first always counts as new. */
  report(revision: string) {
    if (revision === this.last) return;
    this.last = revision;
    if (this.timer) return;

    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.due();
    }, THROTTLE_MS);
  }

  /** Marks a refresh due, which runs once the panel is visible and not busy. */
  due() {
    this.pending = true;
    this.resume();
  }

  /** An immediate view read already covers the deferred refresh. */
  clearPending() {
    this.pending = false;
  }

  /** Runs a pending refresh once the panel is visible and not busy. */
  resume() {
    const context = this.context;
    if (!this.pending || context.closed() || context.hidden()) return;
    if (context.busy()) return;
    this.pending = false;
    this.context.refresh();
  }

  /** Each completed view restarts the quiet period on streaming transports. */
  scheduleFallback() {
    clearTimeout(this.fallback);

    this.fallback = setTimeout(() => {
      if (this.context.hidden() || this.context.busy()) this.scheduleFallback();
      else this.context.refresh();
    }, FALLBACK_MS);
  }

  dispose() {
    clearTimeout(this.fallback);
    clearTimeout(this.timer);
  }
}
