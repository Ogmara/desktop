/**
 * Work that a restart for an update must not cut off: payments, uploads, changes of the
 * wallet store. The restart button waits while `isBusy()`.
 */
import { createEffect, createSignal, onCleanup } from 'solid-js';

/** Steps of one job follow each other with short pauses (a key is derived, a file read). */
const SETTLE_MS = 3_000;

const [count, setCount] = createSignal(0);

export const isBusy = (): boolean => count() > 0;

/** Returns the function that ends it; calling that twice does nothing. */
export function beginBusy(settleMs = SETTLE_MS): () => void {
  setCount((n) => n + 1);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    setTimeout(() => setCount((n) => n - 1), settleMs);
  };
}

export async function whileBusy<T>(work: () => Promise<T>): Promise<T> {
  const end = beginBusy();
  try {
    return await work();
  } finally {
    end();
  }
}

/** For a component: busy while `active()` is true and the component is shown. */
export function busyWhile(active: () => boolean): void {
  createEffect(() => {
    if (active()) onCleanup(beginBusy());
  });
}
