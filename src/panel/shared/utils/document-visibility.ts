/** Subscribes to visibility changes until the caller unsubscribes. */
export function onVisibilityChange(listener: () => void) {
  document.addEventListener("visibilitychange", listener);

  return () => document.removeEventListener("visibilitychange", listener);
}
