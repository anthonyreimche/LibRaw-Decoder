// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
// The LibRaw build itself: the real Worker and module, run in this process.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIBRAW_FOLDER, LIBRAW_VERSION } from "../src/version";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INITIAL_HEAP = 256 * 1024 * 1024;

interface Reply {
  out?: unknown;
  error?: string;
}
type Call = (fn: string, ...args: unknown[]) => Promise<Reply>;

async function worker(): Promise<Call> {
  const wasm = readFileSync(join(ROOT, "libraw/libraw.wasm"));
  let answered: (reply: Reply) => void = () => {};
  const scope = {
    onmessage: null as ((e: { data: unknown }) => Promise<void>) | null,
    name: "",
    location: { href: "http://localhost/worker.js" },
    postMessage: (reply: Reply) => answered(reply),
  };
  vi.stubGlobal("self", scope);
  vi.stubGlobal("WorkerGlobalScope", class {});
  vi.stubGlobal("location", scope.location);
  vi.stubGlobal("fetch", async () => new Response(wasm, { headers: { "Content-Type": "application/wasm" } }));
  vi.resetModules();
  // @ts-expect-error LibRaw's worker has no types
  await import("../libraw/worker.js");
  return (fn, ...args) =>
    new Promise((resolve) => {
      answered = resolve;
      void scope.onmessage?.({ data: { fn, args } });
    });
}

let grow: typeof WebAssembly.Memory.prototype.grow;
beforeEach(() => {
  grow = WebAssembly.Memory.prototype.grow;
});
afterEach(() => {
  WebAssembly.Memory.prototype.grow = grow;
  vi.unstubAllGlobals();
});

describe("LibRaw's worker", () => {
  it("says a call ran out of memory when its heap can't grow", async () => {
    const call = await worker();
    WebAssembly.Memory.prototype.grow = () => {
      throw new RangeError("WebAssembly.Memory.grow(): Unable to grow instance memory");
    };
    expect(await call("open", new Uint8Array(INITIAL_HEAP), {})).toEqual({ error: "out of memory" });
  });

  it("answers a file it can't read without an error", async () => {
    const call = await worker();
    expect(await call("open", new Uint8Array(100_000), {})).toEqual({ error: undefined });
    expect(await call("imageData")).toEqual({ error: undefined });
  });
});

describe("the LibRaw that ships", () => {
  // The module doesn't say its version: a new build is a new line here.
  const BUILDS: Record<string, string> = {
    "0.22.1": "6485db88334b6dbc87d539dcc504c017d10dbfe34f5a1a502ed6af344660e129",
  };

  it("is the build of the version this extension names", () => {
    const wasm = readFileSync(join(ROOT, "libraw/libraw.wasm"));
    expect(createHash("sha256").update(wasm).digest("hex")).toBe(BUILDS[LIBRAW_VERSION]);
    const { description } = JSON.parse(readFileSync(join(ROOT, "safelight.json"), "utf8")) as { description: string };
    expect(description).toContain(`LibRaw ${LIBRAW_VERSION}`);
  });
});

describe("the built extension (run `npm run build` first)", () => {
  const dist = join(ROOT, "dist");
  const bundle = () => readFileSync(join(dist, "index.js"), "utf8");

  it("imports nothing and reads no import.meta: Safelight loads it as it is", () => {
    expect(/^\s*import\s|\bimport\s*\(|import\.meta/m.test(bundle())).toBe(false);
  });

  it("ships LibRaw's files unchanged, with its licences and notice", () => {
    for (const name of ["worker.js", "libraw.js", "libraw.wasm"]) {
      expect(readFileSync(join(dist, LIBRAW_FOLDER, name)).equals(readFileSync(join(ROOT, "libraw", name)))).toBe(true);
    }
    for (const name of ["LibRaw-LICENSE.LGPL", "LibRaw-LICENSE.CDDL", "LibRaw-COPYRIGHT", "NOTICE.md", "PATCHES.md"]) {
      expect(existsSync(join(dist, LIBRAW_FOLDER, name))).toBe(true);
    }
  });
});
