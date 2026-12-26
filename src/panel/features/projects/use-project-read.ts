import { useEffect, useEffectEvent, useState } from "react";

import { errorMessage } from "../../shared/utils/error-message.ts";

/** Keep the displayed version paired with its checkout or approval revision, including during a retry. */
export function useProjectRead<T>(
  key: string | undefined,
  read: () => Promise<T>,
) {
  const load = useEffectEvent(read);
  const [attempt, setAttempt] = useState(0);

  const [result, setResult] = useState<{
    key?: string;
    value?: T;
    error?: string;
  }>();

  useEffect(() => {
    let current = true;

    load().then(
      (value) => {
        if (current) setResult({ key, value });
      },
      (failure) => {
        if (current) setResult({ key, error: errorMessage(failure) });
      },
    );

    return () => {
      current = false;
    };
  }, [key, attempt]);

  function reload() {
    setResult(undefined);
    setAttempt((n) => n + 1);
  }

  const loaded = result?.key === key ? result : undefined;

  return { value: loaded?.value, error: loaded?.error, reload };
}
