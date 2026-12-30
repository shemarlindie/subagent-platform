import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  useForm,
  type DefaultValues,
  type FieldValues,
  type UseFormReturn,
} from "react-hook-form";

import { useController } from "../../app/state/controller-context.tsx";
import type {
  PersistedDialog,
  PersistedDialogDraft,
} from "../../app/state/types.ts";
import { isRecord } from "../utils/is-record.ts";

function matchesShape(value: unknown, example: unknown): boolean {
  if (Array.isArray(example)) return Array.isArray(value);
  if (example === null) return value === null;

  if (typeof example === "number") {
    return typeof value === "number" && Number.isFinite(value);
  }

  if (typeof example === "boolean") return typeof value === "boolean";
  if (typeof example === "string") return typeof value === "string";

  return isRecord(example) && isRecord(value);
}

function restoredValues<T extends FieldValues>(
  defaults: DefaultValues<T>,
  draft?: PersistedDialogDraft,
): DefaultValues<T> {
  if (!draft) return defaults;

  const accepted = Object.fromEntries(
    Object.entries(draft).filter(
      ([key, value]) =>
        key in defaults &&
        matchesShape(value, (defaults as Record<string, unknown>)[key]),
    ),
  );

  return { ...defaults, ...accepted };
}

/**
 * Wait for a data-dependent field set before restoring a draft. Forms with
 * partial defaults restore immediately and save their own edits until ready.
 */
export function usePersistedDialogForm<T extends FieldValues>(
  kind: PersistedDialog["kind"],
  defaultValues: DefaultValues<T>,
  defaults: "waiting" | "partial" | "ready" = "ready",
): UseFormReturn<T> {
  const controller = useController();

  const form = useForm<T>({
    defaultValues: restoredValues(
      defaultValues,
      controller.dialogs.draft(kind),
    ),
  });

  const { getValues, reset, watch } = form;
  const waiting = defaults === "waiting";
  const wasWaiting = useRef(waiting);

  useLayoutEffect(() => {
    if (wasWaiting.current && !waiting) {
      reset(restoredValues(defaultValues, controller.dialogs.draft(kind)));
    }

    wasWaiting.current = waiting;
  }, [controller, defaultValues, kind, reset, waiting]);

  useEffect(() => {
    if (defaults !== "ready") return;
    controller.dialogs.saveDraft(kind, getValues());

    const subscription = watch((values) =>
      controller.dialogs.saveDraft(kind, values),
    );

    return () => subscription.unsubscribe();
  }, [controller, defaults, getValues, kind, watch]);

  return form;
}

/** Persists small component-owned fields such as paths or selected sections. */
export function usePersistedDialogField<T>(
  kind: PersistedDialog["kind"],
  name: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const controller = useController();

  const [value, setValue] = useState(() => {
    const draftValue = controller.dialogs.draft(kind)?.[name];

    return matchesShape(draftValue, initial) ? (draftValue as T) : initial;
  });

  useEffect(() => {
    controller.dialogs.saveField(kind, name, value);
  }, [controller, kind, name, value]);

  return [value, setValue];
}
