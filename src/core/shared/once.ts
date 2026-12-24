/** Runs `build` on the first call and returns its result from then on. */
export function once<T>(build: () => T) {
  let built: { value: T } | undefined;

  return () => (built ??= { value: build() }).value;
}
