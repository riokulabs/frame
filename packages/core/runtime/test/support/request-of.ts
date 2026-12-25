/** A request for `inRequest`. Its caller stays, unless `caller` is aborted. */
export const requestOf = (number = "1", { signal } = new AbortController()) => ({
  number,
  signal,
  onLeft: (listener: () => void) => signal.addEventListener("abort", listener, { once: true }),
});
