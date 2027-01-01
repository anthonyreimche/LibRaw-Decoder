// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// The LibRaw instances decodes run on. Each owns a Worker and its wasm heap, and
// starting one costs 50 to 300 ms, so they are kept from one decode to the next.
// Safelight runs at most POOL_SIZE decodes at once (the decoder's `concurrency`),
// so one is always free or can be made.

import type { LibRaw } from "./libraw";

export const POOL_SIZE = 3;

// Wasm memory only grows: an instance that decoded a big frame keeps that heap.
// It is ended once every instance has been idle a while (not at release, which
// would cost someone with a 45 MP camera a start on every photo they open).
const HEAVY_PEAK_BYTES = 640_000_000;
export const RECYCLE_IDLE_MS = 30_000;

export interface Pool {
  /** Start every instance, for a quick first decode. */
  warm(): void;
  /** An instance to decode with. Throws when none can be made. */
  acquire(): LibRaw;
  /** Give it back. `peakBytes`: the most heap the decode may have needed. */
  release(instance: LibRaw, peakBytes?: number): void;
  /** End one whose call failed or hung: a trap leaves its module unusable, and a
   *  hung Worker never answers. */
  discard(instance: LibRaw): void;
  /** End them all. */
  dispose(): void;
}

export interface PoolOptions {
  /** End every instance once none has been used for this long; without it they stay. */
  restAfterMs?: number;
}

export function createPool(start: () => LibRaw, { restAfterMs }: PoolOptions = {}): Pool {
  const all = new Set<LibRaw>();
  const free: LibRaw[] = [];
  const heavy = new Set<LibRaw>();
  let recycling: ReturnType<typeof setTimeout> | undefined;
  let resting: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const make = (): LibRaw => {
    const instance = start();
    all.add(instance);
    return instance;
  };
  const end = (instance: LibRaw): void => {
    all.delete(instance);
    heavy.delete(instance);
    instance.terminate();
  };
  const recycle = (): void => {
    recycling = undefined;
    if (free.length !== all.size) return;
    for (const instance of [...heavy]) {
      free.splice(free.indexOf(instance), 1);
      // The replacement first: Workers share LibRaw's compiled wasm, optimized
      // code and all, only while one of them lives (bands.ts).
      try {
        free.push(make());
      } catch (e) {
        console.warn("[libraw] an instance couldn't be replaced", e);
      }
      end(instance);
    }
  };

  const endAll = (): void => {
    resting = undefined;
    for (const instance of [...all]) end(instance);
    free.length = 0;
  };
  const whenIdle = (): void => {
    if (disposed || free.length !== all.size) return;
    if (restAfterMs !== undefined) resting ??= setTimeout(endAll, restAfterMs);
    if (heavy.size > 0) recycling ??= setTimeout(recycle, RECYCLE_IDLE_MS);
  };
  const awake = (): void => {
    clearTimeout(recycling);
    clearTimeout(resting);
    recycling = resting = undefined;
  };

  return {
    warm() {
      try {
        while (all.size < POOL_SIZE) free.push(make());
      } catch (e) {
        console.warn("[libraw] an instance couldn't be started", e);
      }
    },
    acquire() {
      awake();
      return free.pop() ?? make();
    },
    release(instance, peakBytes = 0) {
      if (disposed || !all.has(instance)) return;
      if (peakBytes > HEAVY_PEAK_BYTES) heavy.add(instance);
      free.push(instance);
      whenIdle();
    },
    discard(instance) {
      end(instance);
      whenIdle();
    },
    dispose() {
      disposed = true;
      awake();
      endAll();
    },
  };
}
