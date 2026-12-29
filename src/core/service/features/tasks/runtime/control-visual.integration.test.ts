import assert from "node:assert/strict";
import { openSync, readSync } from "node:fs";
import {
  appendFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { test, vi } from "vitest";

import { testHost } from "../../../../../../tests/support/helpers.ts";
import { directoryLink } from "../../../../../../tests/support/links.ts";
import { ATTACHMENT_LIMITS } from "../../../../shared/attachments/model.ts";
import { eventPayload } from "../../../../shared/events/payload.ts";
import { chatItems } from "../../../../shared/tasks/conversation/chat.ts";
import { viewedImagePage } from "../../attachments/viewed-image.ts";
import type { RunContext } from "../../providers/types.ts";
import { pollMessages } from "../conversation/message-poll.ts";
import { input, setup, TestProvider, until } from "./control-test-harness.ts";

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();

  return { ...fs, readSync: vi.fn(fs.readSync), openSync: vi.fn(fs.openSync) };
});

/** Runs `check` with a started task's worker context, held mid-turn. */
async function withWorker(
  check: (
    run: Awaited<ReturnType<typeof setup>> & {
      ctx: RunContext;
      taskId: string;
      staged: (name: string) => string;
      /** The published file the task's nth `agent.visual` event recorded. */
      file: (index: number) => string;
    },
  ) => Promise<void>,
) {
  const provider = new TestProvider();
  const run = provider.run.bind(provider);
  let context: RunContext | undefined;
  const gate = Promise.withResolvers<void>();

  provider.run = async (ctx, prompt) => {
    context = ctx;
    await gate.promise;

    return run(ctx, prompt);
  };

  const harness = await setup(provider);
  const { c, store, repo } = harness;

  try {
    const task = await c.start("alice", input(repo), testHost);
    await until(() => !!context);
    assert.ok(context);
    const ctx = context;

    await check({
      ...harness,
      ctx,
      taskId: task.id,
      staged: (name) => join(ctx.visuals.staging, name),
      file: (index) => {
        const event = store.eventsOfTypes(task.id, ["agent.visual"])[index];
        const data = event && eventPayload(event, "agent.visual");
        assert.ok(data && "file" in data, `No visual file ${index}.`);

        return data.file;
      },
    });
  } finally {
    gate.resolve();
    await c.close();
  }
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

test("a worker shows staged files as numbered visuals, whose published copies Chat and the parent read and a later staged edit leaves alone", () =>
  withWorker(async ({ c, store, repo, ctx, taskId, staged, file }) => {
    await writeFile(staged("chart.svg"), "<svg>1</svg>");
    await writeFile(staged("cards.html"), "<div></div>");
    assert.equal(ctx.visualShown("Chart", "chart.svg"), 1);
    assert.equal(ctx.visualShown("Cards", staged("cards.html")), 2);

    const cursor = store.lastEventId(taskId);
    await writeFile(staged("chart.svg"), "<svg>2</svg>");
    assert.equal(ctx.visualShown("Chart, fixed", "chart.svg", 1), 1);

    // Each file is named for its source and version, with a unique suffix.
    const [chart1, cards, chart2] = [file(0), file(1), file(2)];
    assert.match(chart1, new RegExp(`^chart--v1--${uuid}\\.svg$`));
    assert.match(cards, new RegExp(`^cards--v1--${uuid}\\.html$`));
    assert.match(chart2, new RegExp(`^chart--v2--${uuid}\\.svg$`));

    // A refused call records nothing, so Chat below has no visual 3.
    await writeFile(staged("notes.txt"), "notes");
    await writeFile(staged("broken.png"), "not a PNG");
    await writeFile(staged("huge.png"), "");
    await truncate(staged("huge.png"), ATTACHMENT_LIMITS.messageBytes + 1);
    await writeFile(join(repo, "outside.svg"), "<svg/>");

    for (const [path, error, replaces] of [
      [
        "chart.svg",
        /There is no visual 3. This task has shown visuals 1 to 2./,
        3,
      ],
      ["missing.svg", /There is no file at missing.svg./],
      [join(repo, "outside.svg"), /The file must be in .*staging/],
      ...(process.platform === "win32"
        ? ([
            [
              "\\\\host.invalid\\share\\chart.svg",
              /The file must be in .*staging/,
            ],
          ] as const)
        : []),
      ["notes.txt", /must be an .html, .svg, .png or .jpg file/],
      ["broken.png", /isn't a whole PNG image/],
      ["huge.png", /over the 50 MB limit/],
    ] as const) {
      assert.throws(() => ctx.visualShown("Gone", path, replaces), error);
    }

    assert.equal(store.get(taskId, "alice").visuals, 2);

    const visuals = (after = 0) =>
      chatItems(
        store.get(taskId, "alice"),
        store.chatEvents(taskId, after),
      ).flatMap((item) =>
        item.kind === "visual" && item.event_id > after
          ? [[item.id, item.title, item.file, item.mime_type]]
          : [],
      );

    assert.deepEqual(visuals(), [
      ["visual_1", "Chart, fixed", chart2, "image/svg+xml"],
      ["visual_2", "Cards", cards, "text/html"],
    ]);

    // A later read gets the new version alone, for the panel to put in place.
    assert.deepEqual(visuals(cursor), [
      ["visual_1", "Chart, fixed", chart2, "image/svg+xml"],
    ]);

    // Each version keeps the staged file as it was shown.
    await writeFile(staged("chart.svg"), "<svg>3</svg>");
    const page = (name: string) => c.visuals.page(taskId, name);
    assert.equal((await page(chart1)).content, "<svg>1</svg>");
    assert.equal((await page(chart2)).content, "<svg>2</svg>");
    await assert.rejects(page("chart.svg"), /no visual with that file/);
    await rm(c.visuals.path(taskId, cards));
    await assert.rejects(page(cards), /missing or changed/);

    // The parent reads a line and the published file for each visual, which a
    // new version moves to the end.
    const read = await pollMessages(c, "alice", taskId, 0, 0);

    assert.deepEqual(
      read.messages.flatMap((m) =>
        m.kind === "visual" ? [[m.id, m.text, m.path]] : [],
      ),
      [
        [
          "visual_2",
          "[Visual 2 shown in the panel: Cards]",
          c.visuals.path(taskId, cards),
        ],
        [
          "visual_1",
          "[Visual 1 shown in the panel: Chart, fixed]",
          c.visuals.path(taskId, chart2),
        ],
      ],
    );
  }));

test("only a stable staged file at or below the limit reaches publication", () =>
  withWorker(async ({ ctx, store, taskId, staged, file, dir }) => {
    const path = staged("photo.jpg");
    const limit = 50 * 1024 * 1024;
    const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
    await writeFile(path, Buffer.from([0xff, 0xd8, 0xff]));
    await truncate(path, limit - 2);
    await appendFile(path, Buffer.from([0xff, 0xd9]));

    vi.mocked(readSync).mockImplementationOnce((fd, buffer) =>
      fs.readSync(fd, buffer, { length: 1 }),
    );

    assert.equal(ctx.visualShown("Photo", path), 1);
    const published = ctx.visuals.published;
    assert.equal((await stat(join(published, file(0)))).size, limit);

    const source = staged("chart.svg");
    const outside = join(dir, "other.svg");
    await writeFile(source, "chart");
    await writeFile(outside, "other");
    vi.mocked(openSync).mockImplementationOnce(() => fs.openSync(outside, "r"));
    const show = () => ctx.visualShown("Chart", source);
    assert.throws(show, /changed while it was read/);

    for (const edit of [
      () => fs.appendFileSync(source, "!"),
      () => fs.truncateSync(source, 1),
      () => fs.utimesSync(source, 0, 0),
    ]) {
      let held = -1;

      vi.mocked(readSync).mockImplementationOnce((fd, buffer) => {
        held = fd;
        const count = fs.readSync(fd, buffer, { length: 1 });
        edit();

        return count;
      });

      assert.throws(show, /changed while it was read/);
      assert.throws(() => fs.fstatSync(held), { code: "EBADF" });
    }

    await rename(ctx.visuals.staging, join(dir, "aside"));
    await symlink(join(dir, "aside"), ctx.visuals.staging, directoryLink);
    assert.throws(show, /file must be in/);
    assert.deepEqual(await readdir(published), [file(0)]);
    assert.equal(store.eventsOfTypes(taskId, ["agent.visual"]).length, 1);
    const generated = join(dir, "generated.jpg");
    await writeFile(generated, Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xd9]));
    assert.equal(ctx.fileShown("Generated", generated), 2);
  }));

test("a replacement gets a new file after an earlier version's file is lost", () =>
  withWorker(async ({ c, ctx, taskId, staged, file }) => {
    await writeFile(staged("chart.svg"), "<svg>1</svg>");
    ctx.visualShown("Chart", "chart.svg");
    await writeFile(staged("chart.svg"), "<svg>2</svg>");
    ctx.visualShown("Chart", "chart.svg", 1);

    const v2 = file(1);
    await rm(c.visuals.path(taskId, v2));
    await writeFile(staged("chart.svg"), "<svg>3</svg>");
    assert.equal(ctx.visualShown("Chart", "chart.svg", 1), 1);

    const v3 = file(2);
    assert.match(v3, new RegExp(`^chart--v3--${uuid}\\.svg$`));
    const page = (name: string) => c.visuals.page(taskId, name);
    assert.equal((await page(v3)).content, "<svg>3</svg>");
    await assert.rejects(page(v2), /missing or changed/);
  }));

test("a viewed image reads from anywhere on disk, but only by a path the worker viewed", () =>
  withWorker(async ({ store, ctx, dir, taskId }) => {
    const viewed = join(dir, "viewed.png");
    const other = join(dir, "other.png");

    // The smallest whole PNG the service accepts.
    const png = Buffer.from(
      "\x89PNG\r\n\x1a\n\0\0\0\rIHDRIEND\xaeB\x60\x82",
      "latin1",
    );

    await writeFile(viewed, png);
    await writeFile(other, png);
    ctx.emit("tool.completed", { name: "View image", viewed_image: viewed });

    const read = (path: string) => viewedImagePage(store, taskId, path);
    assert.equal((await read(viewed)).content, png.toString("base64"));
    await assert.rejects(read(other), /didn't view/);

    await truncate(viewed, 10 * 1024 * 1024 + 1);
    await assert.rejects(read(viewed), /Too large to show \(10 MB\)/);
    await rm(viewed);
    assert.equal((await read(viewed)).state, "unavailable");
  }));
