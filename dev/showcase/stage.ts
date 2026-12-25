// What both demos share: the title bar, a visible pointer, typing and pauses.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type { Locator, Page } from "@playwright/test";

/** The width a demo is laid out at, in CSS pixels. */
const LAYOUT_WIDTH = 1143;

/** How much to enlarge a demo to fill its page. */
export const layoutZoom = (page: Page) =>
  (page.viewportSize()?.width ?? LAYOUT_WIDTH) / LAYOUT_WIDTH;

/** A demo at its first frame, ready to play. */
export type Demo = {
  app: "Claude Code" | "Codex";
  /** How many captions it shows. The title bar's line fills over them. */
  captions: number;
  page: Page;
  /** Has the app's background, which the demo fades out to. */
  backdrop: Locator;
  play: (stage: Stage) => Promise<void>;
};

const KEY_MS = 34;
const TRAVEL_MS = 550;

const asset = (path: string) => readFileSync(new URL(path, import.meta.url));

const dataUrl = (type: string, data: Buffer) =>
  `data:image/${type};base64,${data.toString("base64")}`;

/** Each app's title bar, dark in both themes. */
const APPS = {
  "Claude Code": {
    ...{ background: "#35231c", accent: "#e08a6b" },
    logo: dataUrl("svg+xml", asset("icons/claude-code.svg")),
  },
  Codex: {
    ...{ background: "#172a42", accent: "#7cc0f5" },
    logo: dataUrl("png", asset("icons/codex.png")),
  },
};

/** Names the app and says what is happening, above the app's own window. */
function titleBar(app: Demo["app"]) {
  const { background, accent, logo } = APPS[app];

  return `<style>
    #showcase-bar { flex: none; position: relative; display: flex;
      align-items: center; gap: 8px; height: 48px; padding: 0 16px;
      box-sizing: border-box; font: 16px system-ui; color: #ececec;
      background: ${background}; }
    #showcase-bar b { font-weight: 600; color: ${accent}; }
    #showcase-caption { display: grid; margin-left: 6px; padding-left: 14px;
      border-left: 1px solid #ffffff40; }
    #showcase-caption > * { grid-area: 1 / 1; white-space: nowrap; }
    #showcase-progress { position: absolute; inset: auto 0 0; height: 2px;
      background: ${accent}; transform: scaleX(0); transform-origin: left;
      transition: transform 500ms ease; }
  </style>
  <div id="showcase-bar">
    <img src="${logo}" width="24" height="24" alt=""><b>${app}</b>
    <span id="showcase-caption"></span><i id="showcase-progress"></i></div>`;
}

const FADE_MS = 500;
const OUTRO_MS = 3200;

/**
 * The product's animated glyph, darker in light to match the name, and started
 * 3 s in so it blinks mid-outro.
 */
const GLYPH = asset("../../assets/brand/brand-glyph-animated.svg")
  .toString()
  .replace("#353535", "#262626")
  .replace("animation: blink 5s", "animation: blink 5s -3s");

const COVER = `<div id="showcase-cover" style="position: fixed; inset: 0;
  z-index: 103; background: light-dark(#fff, #000)"></div>`;

/** Covers the app, then shows the product's glyph over its name. */
const OUTRO = `<style>
  #showcase-outro { position: fixed; inset: 0; z-index: 102; display: grid;
    place-content: center; justify-items: center; gap: 20px;
    background: var(--showcase-backdrop); color: light-dark(#262626, #f5f5f5);
    font: 500 20px/1 system-ui; letter-spacing: 0.1em;
    animation: outro-in ${FADE_MS}ms ease both; }
  #showcase-outro > * {
    animation: outro-mark ${OUTRO_MS - FADE_MS}ms ${FADE_MS}ms ease both; }
  /* Drops the space after the last letter, which would push the name left. */
  #showcase-outro > span { margin-right: -0.1em; }
  @keyframes outro-in { from { opacity: 0; } }
  @keyframes outro-mark {
    0%, 98%, 100% { opacity: 0; } 18%, 84% { opacity: 0.88; } }
</style>
<div id="showcase-outro">
  <img width="100" alt="" src="${dataUrl("svg+xml", Buffer.from(GLYPH))}">
  <span>Subagent Platform</span></div>`;

const POINTER = `<svg id="showcase-pointer" viewBox="0 0 20 20" aria-hidden="true"
  style="position:fixed;z-index:99;left:0;top:0;opacity:0;pointer-events:none;
  transition:transform ${TRAVEL_MS}ms cubic-bezier(.3,.1,.2,1),opacity 200ms">
  <path d="M3 2l5.5 14 2-5.6L16 8.4z" fill="#111" stroke="#fff" stroke-width="1.3"/>
</svg>`;

/** An element's center on the page, through any frames the page zooms. */
function pageCenter(element: Element) {
  const box = element.getBoundingClientRect();
  let x = box.x + box.width / 2;
  let y = box.y + box.height / 2;
  let frame = element.ownerDocument.defaultView?.frameElement;

  while (frame) {
    const outer = frame.getBoundingClientRect();
    const zoom = frame.currentCSSZoom;
    x = outer.x + x * zoom;
    y = outer.y + y * zoom;
    frame = frame.ownerDocument.defaultView?.frameElement;
  }

  return { x, y };
}

export class Stage {
  private shown = 0;

  constructor(
    private readonly demo: Demo,
    /** A folder for stills. Stills skip the pauses a viewer needs. */
    private readonly stills?: string,
  ) {}

  /** Adds the title bar, pointer and cover. Call it before recording starts. */
  async prepare(theme: string) {
    const backdrop = await this.demo.backdrop.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );

    await this.demo.page.evaluate(
      ([bar, html, size, theme, backdrop]) => {
        const root = document.documentElement;
        root.style.colorScheme = theme;
        root.style.setProperty("--showcase-backdrop", backdrop);
        document.body.style.display = "flex";
        document.body.style.flexDirection = "column";
        document.body.insertAdjacentHTML("afterbegin", bar);
        document.body.insertAdjacentHTML("beforeend", html);
        const pointer = document.getElementById("showcase-pointer");
        const zoom = root.currentCSSZoom;
        if (pointer) pointer.style.width = `${size / zoom}px`;
      },
      [
        titleBar(this.demo.app),
        POINTER + COVER,
        20 * layoutZoom(this.demo.page),
        theme,
        backdrop,
      ] as const,
    );
  }

  /** Plays the demo between its opening fade and its outro. */
  async play() {
    await this.open();
    await this.demo.play(this);
    await this.close();
  }

  /** Says what is happening, in the title bar, and moves its line along. */
  async caption(text: string) {
    this.shown += 1;

    await this.demo.page.evaluate(
      ([text, progress]) => {
        const caption = document.getElementById("showcase-caption");
        const line = document.getElementById("showcase-progress");
        if (!caption || !line) return;

        // Rises into place like the panel's `motion-rise`, but travels further
        // so it shows at a demo's size. The old caption fades up and out.
        const easing = "cubic-bezier(0.2, 0, 0, 1)";
        const previous = caption.lastElementChild;
        const next = document.createElement("span");
        next.textContent = text;
        caption.append(next);

        next.animate(
          { opacity: [0, 1], transform: ["translateY(10px)", "none"] },
          { duration: 280, easing },
        );

        previous
          ?.animate(
            { opacity: [1, 0], transform: ["none", "translateY(-10px)"] },
            { duration: 180, easing },
          )
          .addEventListener("finish", () => previous.remove());

        line.style.transform = `scaleX(${progress})`;
      },
      [text, this.shown / this.demo.captions] as const,
    );
  }

  /** Time for the viewer to read. */
  async hold(ms: number) {
    await delay(this.stills ? 100 : ms);
  }

  /** Saves a still at a story beat. Recordings skip it. */
  async still(name: string) {
    if (!this.stills) return;
    await delay(900);
    await this.demo.page.screenshot({ path: join(this.stills, `${name}.png`) });
  }

  /** Shows text growing as someone types it. */
  async type(text: string, show: (typed: string) => Promise<unknown>) {
    for (let end = 2; end < text.length && !this.stills; end += 2) {
      await show(text.slice(0, end));
      await delay(KEY_MS);
    }

    await show(text);
  }

  /** Shows a reply growing as a worker writes it, from 0 to 1. */
  async stream(ms: number, show: (streamed: number) => unknown) {
    for (let part = 1; part < 20; part++) {
      await show(part / 20);
      await delay(ms / 20);
    }
  }

  /** Moves the pointer to a control and clicks it. */
  async click(target: Locator) {
    await target.waitFor();
    const { x, y } = await target.evaluate(pageCenter);
    await this.movePointer(x, y);
    await this.hold(TRAVEL_MS + 150);
    await this.demo.page.mouse.move(x, y);
    await this.demo.page.mouse.click(x, y);
  }

  /** Fades the demo in. */
  private async open() {
    await this.demo.page.evaluate((duration) => {
      const cover = document.getElementById("showcase-cover");

      cover
        ?.animate(
          { opacity: 0 },
          { duration, easing: "ease", fill: "forwards" },
        )
        .addEventListener("finish", () => cover.remove());
    }, FADE_MS);

    await this.hold(FADE_MS);
  }

  /** Ends on the product's logo and name. */
  private async close() {
    await this.demo.page.evaluate((html) => {
      document.body.insertAdjacentHTML("beforeend", html);
    }, OUTRO);

    await this.hold(OUTRO_MS);
    await this.still("9-outro");
  }

  /** Hides the pointer once the user has stopped acting. */
  async rest() {
    await this.demo.page.mouse.move(0, 0);

    await this.demo.page.evaluate(() => {
      const pointer = document.getElementById("showcase-pointer");
      if (pointer) pointer.style.opacity = "0";
    });
  }

  private movePointer(x: number, y: number) {
    return this.demo.page.evaluate(
      ([x, y]) => {
        const pointer = document.getElementById("showcase-pointer");
        if (!pointer) return;
        const zoom = document.documentElement.currentCSSZoom;
        pointer.style.opacity = "1";
        pointer.style.transform = `translate(${x / zoom}px, ${y / zoom}px)`;
      },
      [x, y] as const,
    );
  }
}
