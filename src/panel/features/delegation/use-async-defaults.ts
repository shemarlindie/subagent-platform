import { useEffect, useMemo, useRef, useState } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";

import type { SettingsValues } from "../../../core/shared/settings/settings-schema.ts";
import type { Worker } from "../../app/state/types.ts";
import type { DelegateValues } from "./delegate-values.ts";
import { taskWorker, type DraftOwner } from "./delegation.ts";
import { providerOptionDefaults } from "./provider-defaults.ts";

/**
 * Async defaults fill untouched fields while preserving saved and active
 * edits: a field keeps its value once the user edits it or a draft saved it.
 */
export function useAsyncDefaults(
  form: UseFormReturn<DelegateValues>,
  initialValues: DelegateValues,
  edited: (key: keyof DelegateValues) => boolean,
) {
  const previous = useRef(initialValues);

  useEffect(() => {
    for (const key of Object.keys(initialValues) as (keyof DelegateValues)[]) {
      if (Object.is(initialValues[key], previous.current[key]) || edited(key)) {
        continue;
      }

      form.setValue(key, initialValues[key], { shouldDirty: false });
    }

    previous.current = initialValues;
  });
}

function useDraftWorker(
  profile: string,
  model: string,
  repository: string,
  defaults: SettingsValues | undefined,
  workers: Worker[],
) {
  const [last, remember] = useState<{
    repository: string;
    resolved: DraftOwner;
  }>();

  const previous = last?.repository === repository ? last.resolved : undefined;

  const worker = useMemo(
    () => taskWorker({ profile, model }, defaults, workers, previous),
    [profile, model, defaults, workers, previous],
  );

  const { resolved } = worker;

  if (
    resolved &&
    (previous?.target !== resolved.target ||
      previous.provider !== resolved.provider)
  ) {
    remember({ repository, resolved });
  } else if (last && !resolved && workers.length) {
    remember(undefined);
  }

  return worker;
}

/** Resolve the task worker and keep permission choices scoped to that worker. */
export function useTaskWorker(
  form: UseFormReturn<DelegateValues>,
  defaults: SettingsValues | undefined,
  workers: Worker[],
  edited: (key: keyof DelegateValues) => boolean,
) {
  const [profile, model, repository] = useWatch({
    control: form.control,
    name: ["profile", "model", "repository"],
  });

  const worker = useDraftWorker(profile, model, repository, defaults, workers);

  const previousProfile = useRef(profile);
  const { provider } = worker;

  const { permission_mode: mode, sandbox } = providerOptionDefaults(
    worker,
    defaults,
  );

  useEffect(() => {
    if (!worker.info) return;

    // An inherited model can move to another worker while the draft is closed.
    const previous = form.getValues("permission_provider");
    const changedProvider = Boolean(previous && previous !== provider);
    const switched = changedProvider || previousProfile.current !== profile;
    previousProfile.current = profile;

    if (previous !== provider) form.setValue("permission_provider", provider);

    if (
      form.getValues("sandbox") !== sandbox &&
      (changedProvider || !edited("sandbox"))
    ) {
      form.setValue("sandbox", sandbox);
    }

    if (!switched && edited("permission_mode")) return;

    if (form.getValues("permission_mode") !== mode) {
      form.setValue("permission_mode", mode, { shouldDirty: false });
    }
  });

  return worker;
}
