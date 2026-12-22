import type { RuntimeChoice } from "../../../../../core/shared/about/types.ts";
import {
  runtimeNote,
  runtimeOptions,
  WINDOWS,
} from "../../../../../panel/features/settings/runtime-choice.ts";
import { Choice } from "../../ui/choice.tsx";
import { Box } from "../../ui/elements.ts";
import { Failure } from "../../ui/feedback.tsx";
import { view } from "../../ui/view.ts";

const CHOSEN = "page:runtime-chosen";

/** Where the plugin runs now, with the choice for its next start. */
export function Runtime({ active }: { active: string | null }) {
  const { controller, local } = view();

  const read = local.load("page:runtime", () =>
    controller.tool<RuntimeChoice>("app_get_runtime_choice"),
  );

  const choice = local.get<RuntimeChoice>(CHOSEN) ?? read.value;

  return (
    <Box flexDirection="column" gap="xs">
      <Choice
        label="Runs in"
        help={runtimeNote(choice, active)}
        value={(choice ? choice.distro : active) ?? WINDOWS}
        options={runtimeOptions(choice, active)}
        onSelect={(value) =>
          controller.run(async () => {
            local.set(
              CHOSEN,
              await controller.tool<RuntimeChoice>("app_set_runtime_choice", {
                distro: value === WINDOWS ? null : value,
              }),
            );
          })
        }
      />
      {read.error && <Failure>{read.error}</Failure>}
    </Box>
  );
}
