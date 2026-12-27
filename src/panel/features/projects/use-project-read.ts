import { useEffect, useEffectEvent, useState } from "react";

import { errorMessage } from "../../shared/utils/error-message.ts";

/** Only value is current. lastValue can keep disabled rows visible during a refresh. */
export function useProjectRead<T>(
  key: string | undefined,
  read: () => Promise<T>,
) {
  const load = useEffectEvent(read);
  const [attempt, setAttempt] = useState(0);

  const [result, setResult] = useState<{
    key?: string;
    attempt: number;
    value?: T;
    error?: string;
  }>();

  useEffect(() => {
    let current = true;

    load().then(
      (value) => {
        if (current) setResult({ key, attempt, value });
      },
      (failure) => {
        if (!current) return;

        setResult((last) => ({
          key,
          attempt,
          value: last?.value,
          error: errorMessage(failure),
        }));
      },
    );

    return () => {
      current = false;
    };
  }, [key, attempt]);

  // A confirmed write can update the disabled rows before the next read returns.
  function reload(lastValue?: T) {
    if (lastValue !== undefined) setResult({ key, attempt, value: lastValue });
    setAttempt((n) => n + 1);
  }

  const loaded =
    result?.attempt === attempt && result.key === key ? result : undefined;

  return {
    value: loaded?.error === undefined ? loaded?.value : undefined,
    lastValue: result?.value,
    error: loaded?.error,
    reload,
  };
}
