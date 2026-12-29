import { useEffect, useMemo, useRef, useState } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";

import { modelProvider } from "../../../core/shared/providers/model-provider.ts";
import { catalogEntry } from "../../../core/shared/providers/policy.ts";
import { profileModel } from "../../../core/shared/settings/model-defaults.ts";
import type { Defaults, Worker } from "../../app/state/types.ts";
import type { DelegateValues } from "./delegate-values.ts";
import { taskWorker, workerFor } from "./delegation.ts";
import { providerOptionDefaults } from "./provider-defaults.ts";

/**
 * Async defaults fill untouched fields while preserving saved and active
 * edits: a field keeps its value once the user edits it or a draft saved it.
 */
export function useAsyncDefaults(
  form: UseFormReturn<DelegateValues>,
  initialValues: DelegateValues,
  saved: Partial<DelegateValues>,
) {
  const previous = useRef(initialValues);

  useEffect(() => {
    for (const key of Object.keys(initialValues) as (keyof DelegateValues)[]) {
      if (Object.is(initialValues[key], previous.current[key])) continue;

      const field = form.getFieldState(key);
      if (key in saved || field.isDirty || field.isTouched) continue;

      form.setValue(key, initialValues[key], { shouldDirty: false });
    }

    previous.current = initialValues;
  });
}

/** A worker already identified for this draft survives a refresh of its list. */
function useDraftWorker(
  profile: string,
  model: string,
  repository: string,
  defaults: Defaults | undefined,
  workers: Worker[],
) {
  const target = model.trim() || profileModel(defaults, profile);

  const [resolved, remember] = useState<{
    target: string;
    provider: string;
    repository: string;
  }>();

  // An incomplete list can't assign a bare ID to a worker or move an
  // already resolved draft away from its worker.
  const same =
    target === resolved?.target && repository === resolved.repository;

  const keep =
    same &&
    workers.some(
      (w) =>
        w.provider === resolved.provider && (w.models_partial || !w.models),
    );

  const held = keep ? resolved.provider : undefined;

  const owner = held ?? modelProvider(target, workers);

  if (owner && (!same || owner !== resolved.provider)) {
    remember({ target, provider: owner, repository });
  } else if (resolved && !owner && workers.length) {
    remember(undefined);
  }

  return useMemo(() => {
    if (held) return workerFor(held, profile, workers);

    if (!owner && target && target !== "default" && workers.length > 1) {
      const pending = workers.some((w) => w.models_pending);

      const partial = workers.some(
        (w) => w.models_partial && catalogEntry(w.models ?? [], target),
      );

      if (pending || partial) {
        return {
          provider: "",
          profile,
          info: undefined,
          modelIssue: pending
            ? "Waiting for a worker to list this model."
            : "Choose the model under its worker before starting.",
        };
      }
    }

    return taskWorker({ profile, model }, defaults, workers);
  }, [held, owner, profile, model, target, defaults, workers]);
}

/** Resolve the task worker and keep permission choices scoped to that worker. */
export function useTaskWorker(
  form: UseFormReturn<DelegateValues>,
  defaults: Defaults | undefined,
  workers: Worker[],
  saved: Partial<DelegateValues>,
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

    const sandboxField = form.getFieldState("sandbox");

    if (
      form.getValues("sandbox") !== sandbox &&
      (changedProvider ||
        (saved.sandbox === undefined &&
          !sandboxField.isDirty &&
          !sandboxField.isTouched))
    ) {
      form.setValue("sandbox", sandbox);
    }

    const field = form.getFieldState("permission_mode");

    // Drafts record what this sets too, so the saved mode isn't a choice.
    const chosen =
      saved.permission_mode !== undefined && saved.permission_mode !== mode;

    if (!switched && (chosen || field.isDirty || field.isTouched)) return;

    if (form.getValues("permission_mode") !== mode) {
      form.setValue("permission_mode", mode, { shouldDirty: false });
    }
  });

  return worker;
}
