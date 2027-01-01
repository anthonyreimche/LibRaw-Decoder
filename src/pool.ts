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

// What each starts with. Wasm memory only grows, so an instance that needed more
// keeps it: up to 2 GB after a big frame, just when an export or the photo's first
// drawing needs memory of its own (#610). Such an instance is ended as its decode
// is done, and a new one starts in its place while the others take the next photo,
// so nobody waits for it: a decode on a new heap takes as long as on a grown one.
const STARTING_HEAP_BYTES = 256 * 1024 * 1024;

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
  /** The next one to decode with is the last. */
  const free: LibRaw[] = [];
  const loaded = new Set<LibRaw>();
  /** Out of the pool, kept until another instance has loaded. */
  const leaving = new Set<LibRaw>();
  let resting: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const make = (): LibRaw => {
    const instance = start();
    all.add(instance);
    instance.loaded.then(
      () => void (all.has(instance) && loaded.add(instance)),
      (e: unknown) => {
        const at = free.indexOf(instance);
        if (at < 0) return; // ended, or the decode that has it will find out
        console.warn("[libraw] an instance didn't load", e);
        free.splice(at, 1);
        end(instance);
      },
    );
    return instance;
  };
  const forget = (instance: LibRaw): void => {
    all.delete(instance);
    loaded.delete(instance);
  };
  const end = (instance: LibRaw): void => {
    forget(instance);
    instance.terminate();
  };
  // Workers share LibRaw's compiled wasm, optimized code and all, only while one of
  // them lives (bands.ts), so the last that has loaded waits for the new one.
  const replace = (grown: LibRaw): void => {
    forget(grown);
    let fresh: LibRaw | undefined;
    try {
      fresh = make();
      free.unshift(fresh);
    } catch (e) {
      console.warn("[libraw] an instance couldn't be replaced", e);
    }
    if (!fresh || loaded.size > 0) {
      grown.terminate();
      return;
    }
    leaving.add(grown);
    const leave = (): void => void (leaving.delete(grown) && grown.terminate());
    fresh.loaded.then(leave, leave);
  };

  const endAll = (): void => {
    resting = undefined;
    for (const instance of [...all, ...leaving]) end(instance);
    leaving.clear();
    free.length = 0;
  };
  const whenIdle = (): void => {
    if (disposed || restAfterMs === undefined || free.length !== all.size) return;
    resting ??= setTimeout(endAll, restAfterMs);
  };
  const awake = (): void => {
    clearTimeout(resting);
    resting = undefined;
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
      if (peakBytes > STARTING_HEAP_BYTES) replace(instance);
      else free.push(instance);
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
