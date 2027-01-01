// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
// What the extension registers, and its text in every language it ships.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../safelight.json";
import { activate, deactivate } from "../src/index";
import type { ImageDecoderContribution, SafelightAPI, SettingsContribution } from "../src/safelight";

class FakeWorker {
  static made: FakeWorker[] = [];
  onmessage: unknown = null;
  onerror: unknown = null;
  ended = false;
  constructor(readonly url: string) {
    FakeWorker.made.push(this);
  }
  postMessage(): void {}
  terminate(): void {
    this.ended = true;
  }
}

function start() {
  const settings: SettingsContribution[] = [];
  const decoders: ImageDecoderContribution[] = [];
  const api = {
    assetUrl: (path: string) => `asset://${path}`,
    registerSettings: (c: SettingsContribution) => void settings.push(c),
    settings: { get: <T>(_key: string, fallback: T): T => fallback },
    library: { registerDecoder: (d: ImageDecoderContribution) => void decoders.push(d) },
  };
  FakeWorker.made = [];
  vi.stubGlobal("Worker", FakeWorker);
  // Only what the extension uses.
  activate(api as unknown as SafelightAPI);
  return { settings, decoder: decoders[0] };
}
afterEach(() => {
  deactivate();
  vi.unstubAllGlobals();
});

describe("the decoder it registers", () => {
  it("stands where Safelight's own LibRaw did, its decodes filed as that one's were", () => {
    expect(start().decoder).toMatchObject({ id: "libraw", label: "LibRaw 0.22.1", version: "0.22.1+5", readsAs: ["0.22.1+4"], concurrency: 3, runsToEnd: true });
  });

  it("reads what its manifest says, so Safelight knows it while it is off", () => {
    expect(start().decoder.extensions).toEqual(manifest.decodes);
  });

  it("starts LibRaw only when asked, from a folder named by its version, and ends it with the extension", async () => {
    const { decoder } = start();
    expect(FakeWorker.made).toHaveLength(0);
    await decoder.warm?.();
    expect(FakeWorker.made.map((w) => w.url)).toEqual(Array(3).fill("asset://dist/libraw-0.22.1/worker.js"));
    deactivate();
    expect(FakeWorker.made.every((w) => w.ended)).toBe(true);
  });
});

describe("its text", () => {
  const LOCALES = join(dirname(fileURLToPath(import.meta.url)), "..", "locales");

  it("is translated in every language it declares, with nothing left over", () => {
    const shown = new Set<string>([manifest.name]);
    for (const { title, fields } of start().settings) {
      if (title) shown.add(title);
      for (const f of fields) {
        shown.add(f.label);
        if (f.hint) shown.add(f.hint);
        if (f.type === "select") for (const o of f.options) shown.add(o.label);
      }
    }
    expect(readdirSync(LOCALES).sort()).toEqual(manifest.languages.available.map((code) => `${code}.json`).sort());
    for (const code of manifest.languages.available) {
      const table = JSON.parse(readFileSync(join(LOCALES, `${code}.json`), "utf8")) as Record<string, string>;
      expect(Object.keys(table).sort(), code).toEqual([...shown].sort());
      expect(Object.values(table).every(Boolean), code).toBe(true);
    }
  });
});
