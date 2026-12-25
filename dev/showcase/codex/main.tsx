// Entry for the showcase page (dev/panel/host/showcase.html). Mounting lives
// apart from codex-window.tsx so Fast Refresh can swap the component in place.
import { createRoot } from "react-dom/client";

import { CodexWindow } from "./codex-window.tsx";

const container = document.getElementById("root");
if (!container) throw new Error("The showcase page has no root element.");
createRoot(container).render(<CodexWindow />);
