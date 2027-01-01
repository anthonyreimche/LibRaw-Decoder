// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
// The LibRaw build itself: the real Worker and module, run in this process.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT, EARLIER } from "../src/version";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUILT = [{ ...CURRENT, source: "libraw" }, ...EARLIER.map((build) => ({ ...build, source: `earlier/${build.libraw}` }))];
const INITIAL_HEAP = 256 * 1024 * 1024;

interface Reply {
  out?: unknown;
  error?: string;
}
type Call = (fn: string, ...args: unknown[]) => Promise<Reply>;

let loads = 0;
async function worker(source: string): Promise<Call> {
  const wasm = readFileSync(join(ROOT, source, "libraw.wasm"));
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
  await import(/* @vite-ignore */ `${pathToFileURL(join(ROOT, source, "worker.js")).href}?${++loads}`);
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

describe.each(BUILT)("LibRaw $libraw's worker", ({ source }) => {
  it("says a call ran out of memory when its heap can't grow", async () => {
    const call = await worker(source);
    WebAssembly.Memory.prototype.grow = () => {
      throw new RangeError("WebAssembly.Memory.grow(): Unable to grow instance memory");
    };
    expect(await call("open", new Uint8Array(INITIAL_HEAP), {})).toEqual({ error: "out of memory" });
  });

  it("answers a call made before any file, which says it has loaded, and reads on the same after it", async () => {
    const call = await worker(source);
    expect((await call("metadata")).error).toBeUndefined();
    expect(await call("open", new Uint8Array(100_000), {})).toEqual({ error: undefined });
  });

  it("answers a file it can't read without an error", async () => {
    const call = await worker(source);
    expect(await call("open", new Uint8Array(100_000), {})).toEqual({ error: undefined });
    expect(await call("imageData")).toEqual({ error: undefined });
  });
});

describe("the LibRaw that ships", () => {
  // The module doesn't say its version: a new build is a new line here.
  const BUILDS: Record<string, string> = {
    "0.22.1": "6485db88334b6dbc87d539dcc504c017d10dbfe34f5a1a502ed6af344660e129",
    "0.22.3": "23445cfc53477d6a073da8fe1e1a70687f3c352a9b5cd0b99400d0741e98cd68",
  };

  it.each(BUILT)("is the build of version $libraw", ({ libraw, source }) => {
    const wasm = readFileSync(join(ROOT, source, "libraw.wasm"));
    expect(createHash("sha256").update(wasm).digest("hex")).toBe(BUILDS[libraw]);
  });

  it("is the version this extension's description names", () => {
    const { description } = JSON.parse(readFileSync(join(ROOT, "safelight.json"), "utf8")) as { description: string };
    expect(description).toContain(`LibRaw ${CURRENT.libraw}`);
  });
});

describe("the built extension (run `npm run build` first)", () => {
  const dist = join(ROOT, "dist");
  const bundle = () => readFileSync(join(dist, "index.js"), "utf8");

  it("imports nothing and reads no import.meta: Safelight loads it as it is", () => {
    expect(/^\s*import\s|\bimport\s*\(|import\.meta/m.test(bundle())).toBe(false);
  });

  it.each(BUILT)("ships LibRaw $libraw's files unchanged, with its licences and notice", ({ folder, source }) => {
    for (const name of ["worker.js", "libraw.js", "libraw.wasm", "build.json"]) {
      expect(readFileSync(join(dist, folder, name)).equals(readFileSync(join(ROOT, source, name)))).toBe(true);
    }
    for (const name of ["LibRaw-LICENSE.LGPL", "LibRaw-LICENSE.CDDL", "LibRaw-COPYRIGHT", "NOTICE.md", "PATCHES.md"]) {
      expect(existsSync(join(dist, folder, name))).toBe(true);
    }
  });
});
