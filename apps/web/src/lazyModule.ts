// A module loaded on first use, kept out of the first download (#71).

export interface LazyModule<T> {
  /** The module, loading it the first time; a failed load is tried again on the next call. */
  get(): Promise<T>;
  /** The module if it has loaded, so a click can use it at once and keep its user gesture. */
  now(): T | null;
}

export function lazyModule<T>(load: () => Promise<T>): LazyModule<T> {
  let loaded: T | null = null;
  let loading: Promise<T> | null = null;
  return {
    get() {
      loading ??= load().then(
        (m) => (loaded = m),
        (err: unknown) => {
          loading = null;
          throw err;
        },
      );
      return loading;
    },
    now: () => loaded,
  };
}
