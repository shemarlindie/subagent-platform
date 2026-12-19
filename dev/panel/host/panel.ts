// Dev twin of src/panel/app/app.html: the same stylesheet index as build-panel.mjs.
import "../../../src/panel/styles/app.css";

// A change that reaches the entry point needs a new bridge and panel.
// Reload only this Codex host so other tabs keep their Claude Code sessions.
if (import.meta.hot) import.meta.hot.accept();

if (import.meta.hot?.data.mounted) {
  window.parent.location.reload();
} else {
  if (import.meta.hot) import.meta.hot.data.mounted = true;
  await import("../../../src/panel/app/app.ts");
}
