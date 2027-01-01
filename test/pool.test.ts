// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibRaw } from "../src/libraw";
import { createPool, POOL_SIZE, RECYCLE_IDLE_MS } from "../src/pool";

const BIG = 700_000_000;
let made: LibRaw[];
let ended: LibRaw[];
const start = (): LibRaw => {
  const instance: LibRaw = {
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

  it("replaces an instance grown large once all are idle, starting the new one first", () => {
    const pool = createPool(start);
    pool.warm();
    const grown = pool.acquire();
    const busy = pool.acquire();
    pool.release(grown, BIG);
    vi.advanceTimersByTime(RECYCLE_IDLE_MS);
    expect(ended).toEqual([]);
    pool.release(busy);
    vi.advanceTimersByTime(RECYCLE_IDLE_MS);
    expect(ended).toEqual([grown]);
    expect(made).toHaveLength(POOL_SIZE + 1);
  });

  it("puts that off while photos keep coming", () => {
    const pool = createPool(start);
    pool.release(pool.acquire(), BIG);
    vi.advanceTimersByTime(RECYCLE_IDLE_MS - 1);
    const next = pool.acquire();
    vi.advanceTimersByTime(RECYCLE_IDLE_MS);
    expect(ended).toEqual([]);
    pool.release(next);
    vi.advanceTimersByTime(RECYCLE_IDLE_MS);
    expect(ended).toHaveLength(1);
  });

  it("ends them all when it is disposed, a borrowed one too", () => {
    const pool = createPool(start);
    pool.warm();
    const borrowed = pool.acquire();
    pool.dispose();
    expect(ended).toHaveLength(POOL_SIZE);
    pool.release(borrowed);
    vi.advanceTimersByTime(RECYCLE_IDLE_MS);
    expect(made).toHaveLength(POOL_SIZE);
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
