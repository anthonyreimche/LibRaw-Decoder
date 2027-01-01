// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
// The calls to a LibRaw Worker and its answers, on a faked Worker.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLibRaw } from "../src/libraw";

class FakeWorker {
  static last: FakeWorker;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  asked: string[] = [];
  constructor() {
    FakeWorker.last = this;
  }
  postMessage({ fn }: { fn: string }): void {
    this.asked.push(fn);
  }
  terminate(): void {}
}

beforeEach(() => {
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a LibRaw in its Worker", () => {
  it("has loaded at its first answer, and a file opened meanwhile gets its own", async () => {
    const libraw = startLibRaw("worker.js");
    const worker = FakeWorker.last;
    const opened = libraw.open(new Uint8Array(4), {});
    const image = libraw.imageData();
    expect(worker.asked).toEqual(["metadata", "open", "imageData"]);
    worker.onmessage?.({ data: { out: { width: 0 } } });
    await libraw.loaded;
    worker.onmessage?.({ data: {} });
    await opened;
    worker.onmessage?.({ data: { out: "pixels" } });
    expect(await image).toBe("pixels");
  });

  it("hasn't loaded when its module can't be made, and says why to the decode too", async () => {
    const libraw = startLibRaw("worker.js");
    const opened = libraw.open(new Uint8Array(4), {});
    const error = "WebAssembly.instantiate(): Out of memory: Cannot allocate Wasm memory";
    FakeWorker.last.onmessage?.({ data: { error } });
    FakeWorker.last.onmessage?.({ data: { error } });
    await expect(libraw.loaded).rejects.toThrow("Out of memory");
    await expect(opened).rejects.toThrow("Out of memory");
  });

  it("fails every call still out when the Worker fails", async () => {
    const libraw = startLibRaw("worker.js");
    const opened = libraw.open(new Uint8Array(4), {});
    FakeWorker.last.onerror?.({ message: "" });
    await expect(libraw.loaded).rejects.toThrow("LibRaw's worker failed");
    await expect(opened).rejects.toThrow("LibRaw's worker failed");
  });
});
