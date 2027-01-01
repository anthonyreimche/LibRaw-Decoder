// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
// LibRaw Decoder: how Safelight opens RAW photos. Core held this decoder itself
// until Safelight 3.4.0; it carries a copy of this extension, which runs while no
// other version is installed.

import { decode, readInfo, type DecoderDeps } from "./decode";
import { startLibRaw } from "./libraw";
import { createPool, POOL_SIZE, type PoolOptions } from "./pool";
import type { ImageDecodeRequest, ImageDecoderContribution, SafelightAPI, SettingsField } from "./safelight";
import { CURRENT, DECODER_VERSION, EARLIER, type Build } from "./version";

/** Safelight knows this decoder by the id: it stands where its own LibRaw did. */
export const DECODER_ID = "libraw";

/** Every RAW format Safelight imports. */
export const EXTENSIONS: readonly string[] = [
  ".nef", ".cr2", ".cr3", ".arw", ".arq", ".dng", ".orf", ".raf", ".pef", ".srw",
  ".rw2", ".iiq", ".3fr", ".nrw", ".kdc", ".mos", ".mrw", ".erf", ".sr2", ".x3f",
  ".srf", ".dcr", ".rwl", ".fff", ".gpr", ".mef", ".crw", ".raw", ".mdc",
];

export const FUJIFILM_SETTING = "fujifilmRawDecode";

const FIELDS: SettingsField[] = [
  {
    key: FUJIFILM_SETTING,
    label: "Fujifilm RAW decoding",
    type: "select",
    default: "best",
    options: [
      { value: "best", label: "Best" },
      { value: "faster", label: "Faster" },
    ],
    hint: "How Fujifilm RAW files are decoded. Best gives X-Trans photos their finest detail. Faster opens and exports them in about half the time, with a small loss of fine detail that is rarely visible. Applies to photos decoded from now on; a photo already in the develop cache keeps its decode.",
  },
];

/** `current` reads a photo unless it was edited on one of `earlier`, by version. */
export function libRawDecoder(current: DecoderDeps, earlier: ReadonlyMap<string, DecoderDeps>): ImageDecoderContribution {
  const readerOf = ({ readAs }: ImageDecodeRequest): DecoderDeps => (readAs === undefined ? undefined : earlier.get(readAs)) ?? current;
  return {
    id: DECODER_ID,
    label: `LibRaw ${CURRENT.libraw}`,
    version: DECODER_VERSION,
    readsAs: [...earlier.keys()],
    extensions: EXTENSIONS,
    concurrency: POOL_SIZE,
    runsToEnd: true,
    decode: (_file, request) => decode(request, readerOf(request)),
    readInfo: (_file, request) => readInfo(request, readerOf(request)),
    warm: () => current.pool.warm(),
  };
}

/** An earlier LibRaw's Workers end after this long without a photo edited on it:
 *  many people have none left, and each holds its own memory. */
const EARLIER_RESTS_AFTER_MS = 5 * 60_000;

let stop: (() => void) | null = null;

export function activate(api: SafelightAPI): void {
  const reader = ({ folder }: Build, options?: PoolOptions): DecoderDeps => {
    const start = () => startLibRaw(api.assetUrl(`dist/${folder}/worker.js`));
    return {
      pool: createPool(start, options),
      start,
      fujifilmFaster: () => api.settings.get<string>(FUJIFILM_SETTING, "best") === "faster",
      cores: () => globalThis.navigator?.hardwareConcurrency,
    };
  };
  const current = reader(CURRENT);
  const earlier = new Map(
    EARLIER.flatMap((build) => {
      const deps = reader(build, { restAfterMs: EARLIER_RESTS_AFTER_MS });
      return build.versions.map((version) => [version, deps]);
    }),
  );
  stop = () => {
    for (const { pool } of new Set([current, ...earlier.values()])) pool.dispose();
  };
  api.registerSettings({ title: "LibRaw Decoder", fields: FIELDS, keywords: ["RAW", "decoder", "Fujifilm", "X-Trans", "LibRaw"] });
  api.library.registerDecoder(libRawDecoder(current, earlier));
}

export function deactivate(): void {
  stop?.();
  stop = null;
}
