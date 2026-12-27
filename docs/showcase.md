# README demos

Use this guide to record the README's demos. There is one for Claude Code and
one for Codex, each as a GIF and an MP4 in dark and light.

Each demo plays a short script with sample data, so no model runs. The Delegated
Work panel is the real one, and the chat around it is our drawing.

## Record

You need macOS, Chromium (`npx playwright install chromium`), `ffmpeg` and
`gifsicle` (`brew install ffmpeg gifsicle`). The Claude Code demo also needs the
Claude Code CLI. It draws the pane with a pinned Claude Desktop build, which it
downloads once.

```sh
npm run showcase:capture
```

This writes `<app>-<theme>.gif` and `.mp4` to `showcase-captures/`. Add options
after `--`:

- `--app claude-code` or `--app codex` records one app.
- `--theme dark` or `--theme light` records one theme.
- `--music <file>` adds a quiet track to the MP4s and fades it out at the end.
- `--out <dir>` writes to another folder.

Final recordings run one app at a time to reduce missed frames. The command
prints how many frames each recording `missed` and when. If needed, close busy
apps and repeat the affected recording with `--app` and `--theme`.

The GIF runs at 33⅓ fps because 50 fps makes it much larger. It has its own
recording, since scaling the video down softens the text and grows the file.

Keep each file under 10 MB, GitHub's attachment limit on free plans.

## Preview a change

```sh
npm run showcase:capture -- --preview
```

Both apps preview in parallel. This saves a small `<app>-<theme>.preview.mp4` of
each demo. Use `--stills` for individual images and a contact sheet.

## Update the README

The README links to GitHub attachments, so no media is committed.

1. Add the files to a pull request description with
   `gh pr edit <number> --attach <file>`, repeating `--attach` for each file.
2. Put the new URLs in `README.md`. Keep each image's `width` at 1440, the GIF's
   width.
3. Open each URL signed out.

GitHub serves an attachment publicly only while public content links to it, so
leave the files in that description.

## Change a demo

Each demo has its own folder in `dev/showcase/`. `demo.ts` has the clicks and
timing, and `story.ts` the task and its text. `stage.ts`, beside the folders,
has the title bar, pointer, opening fade and outro that both share.

Recordings enlarge the page with CSS `zoom`, so panel animations that measure
elements must divide by `currentCSSZoom`, as `autoListEffects` does.
