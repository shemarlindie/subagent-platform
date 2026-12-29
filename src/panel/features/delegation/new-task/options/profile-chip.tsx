import {
  useController as useFieldController,
  useFormContext,
} from "react-hook-form";

import { titleCase } from "../../../../../core/shared/text.ts";
import type { Worker } from "../../../../app/state/types.ts";
import { ChipSelect } from "../../../../shared/components/select/chip-select.tsx";
import { workerProfileIconName } from "../../../tasks/list/worker-profile-icons.ts";
import type { DelegateValues } from "../../delegate-values.ts";
import { workerProfiles } from "../../delegation.ts";

type ProfileChipProps = {
  workers: Worker[];
  loading: boolean;
  disabled: boolean;
};

/** Switching profiles clears the draft’s model and reasoning overrides. */
export function ProfileChip({ workers, loading, disabled }: ProfileChipProps) {
  const { setValue } = useFormContext<DelegateValues>();

  const { field } = useFieldController<DelegateValues, "profile">({
    name: "profile",
  });

  const choose = (profile: string) => {
    field.onChange(profile);
    setValue("model", "");
    setValue("reasoning_effort", "default");
  };

  return (
    <ChipSelect
      id="new-task-profile"
      label="Profile"
      value={field.value}
      onValueChange={choose}
      loading={loading}
      disabled={disabled}
      iconOnly
      options={workerProfiles(workers).map((profile) => ({
        value: profile,
        label: titleCase(profile),
        icon: workerProfileIconName(profile),
      }))}
    />
  );
}
