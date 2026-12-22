import { runHostProxy } from "../../../core/service/platform/wsl/host-proxy.ts";

import "../../../providers/register.ts";

import { claudeCodeHost } from "./host.ts";
import { registerPanelCall } from "./panel-call.ts";

await runHostProxy("claude-code-stdio.js", {
  host: claudeCodeHost,
  name: "subx",
  extend: registerPanelCall,
});
