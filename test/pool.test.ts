// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibRaw } from "../src/libraw";
import { createPool, POOL_SIZE } from "../src/pool";

const BIG = 700_000_000;
const SMALL = 200_000_000;
const never = (): Promise<void> => new Promise(() => {});
const settled = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
let made: LibRaw[];
let ended: LibRaw[];
/** What becomes of an instance's LibRaw: loaded unless a test says otherwise. */
let loading: () => Promise<void>;
const start = (): LibRaw => {
  const instance: LibRaw = {
    loaded: loading(),
    open: async () => {},
    metadata: async () => undefined,
    imageData: async () => undefined,
    terminate: () => void ended.push(instance),
  };
  made.push(instance);
  return instance;
};

beforeEach(() => {
  made = [];
  ended = [];
  loading = async () => {};
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the pool", () => {
  it("starts nothing until it is warmed or asked, and keeps what it started", () => {
    const pool = createPool(start);
    expect(made).toHaveLength(0);
    const first = pool.acquire();
    pool.release(first);
    expect(pool.acquire()).toBe(first);
    pool.warm();
    expect(made).toHaveLength(POOL_SIZE);
  });

  it("makes another in the place of one that broke", () => {
    const pool = createPool(start);
    const broken = pool.acquire();
    pool.discard(broken);
    expect(ended).toEqual([broken]);
    expect(pool.acquire()).not.toBe(broken);
  });

  it("ends an instance that grew as soon as its decode is done, with a new one in its place", async () => {
    const pool = createPool(start);
    pool.warm();
    await settled();
    const grown = pool.acquire();
    const busy = pool.acquire();
    pool.release(grown, BIG);
    expect(ended).toEqual([grown]);
    expect(made).toHaveLength(POOL_SIZE + 1);
    pool.release(busy, SMALL);
    expect(ended).toEqual([grown]);
  });

  it("takes an instance that is ready before one that just started", async () => {
    const pool = createPool(start);
    pool.warm();
    await settled();
    pool.release(pool.acquire(), BIG);
    const next = [pool.acquire(), pool.acquire(), pool.acquire()];
    expect(next[2]).toBe(made[POOL_SIZE]);
    expect(made).toHaveLength(POOL_SIZE + 1);
  });

  it("keeps the only one that has loaded until its replacement has, for LibRaw's compiled code", async () => {
    const pool = createPool(start);
    const grown = pool.acquire();
    await settled();
    let load = () => {};
    loading = () => new Promise((resolve) => (load = resolve));
    pool.release(grown, BIG);
    await settled();
    expect(ended).toEqual([]);
    expect(pool.acquire()).toBe(made[1]);
    load();
    await settled();
    expect(ended).toEqual([grown]);
  });

  it("ends an instance that grew even when nothing can take its place", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pool = createPool(start);
    const first = pool.acquire();
    const second = pool.acquire();
    await settled();
    loading = async () => Promise.reject(new Error("out of memory"));
    pool.release(first, BIG);
    await settled();
    expect(ended).toContain(first);
    loading = () => {
      throw new Error("no more workers");
    };
    pool.release(second, BIG);
    expect(ended).toContain(second);
  });

  it("never hands out an instance whose LibRaw didn't load", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    loading = async () => Promise.reject(new Error("out of memory"));
    const pool = createPool(start);
    pool.warm();
    await settled();
    expect(ended).toHaveLength(POOL_SIZE);
    loading = async () => {};
    expect(pool.acquire()).toBe(made[POOL_SIZE]);
  });

  it("leaves one that didn't load to the decode that has it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    loading = async () => Promise.reject(new Error("out of memory"));
    const pool = createPool(start);
    const taken = pool.acquire();
    await settled();
    expect(ended).toEqual([]);
    pool.discard(taken);
    expect(ended).toEqual([taken]);
  });

  it("never ends one that is still decoding", async () => {
    const pool = createPool(start);
    pool.warm();
    await settled();
    const busy = [pool.acquire(), pool.acquire()];
    for (let i = 0; i < 5; i++) pool.release(pool.acquire(), BIG);
    await settled();
    expect(ended).toHaveLength(5);
    for (const instance of busy) expect(ended).not.toContain(instance);
  });

  it("ends one waiting for its replacement when it is disposed", async () => {
    const pool = createPool(start);
    const grown = pool.acquire();
    await settled();
    loading = never;
    pool.release(grown, BIG);
    pool.dispose();
    expect(ended).toEqual(expect.arrayContaining([grown, made[1]]));
    expect(ended).toHaveLength(2);
  });

  it("ends them all when it is disposed, a borrowed one too", () => {
    const pool = createPool(start);
    pool.warm();
    const borrowed = pool.acquire();
    pool.dispose();
    expect(ended).toHaveLength(POOL_SIZE);
    pool.release(borrowed, BIG);
    expect(made).toHaveLength(POOL_SIZE);
    expect(ended).toHaveLength(POOL_SIZE);
  });

  it("ends an idle pool's instances when told to, and starts them again for the next photo", () => {
    const pool = createPool(start, { restAfterMs: 1_000 });
    const first = pool.acquire();
    const second = pool.acquire();
    pool.release(first);
    vi.advanceTimersByTime(2_000);
    expect(ended).toEqual([]);
    pool.release(second);
    vi.advanceTimersByTime(999);
    expect(ended).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ended).toHaveLength(2);
    expect(made).toHaveLength(2);
    expect(pool.acquire()).toBe(made[2]);
  });

  it("counts a pool whose last busy instance broke as idle", () => {
    const pool = createPool(start, { restAfterMs: 1_000 });
    const broken = pool.acquire();
    pool.release(pool.acquire());
    pool.discard(broken);
    vi.advanceTimersByTime(1_000);
    expect(ended).toHaveLength(2);
  });

  it("carries on with what it has when no more can be started", () => {
    let left = 1;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const pool = createPool(() => {
      if (left-- <= 0) throw new Error("no more workers");
      return start();
    });
    pool.warm();
    expect(pool.acquire()).toBe(made[0]);
    expect(() => pool.acquire()).toThrow("no more workers");
  });
});
