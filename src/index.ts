// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
// LibRaw Decoder: how Safelight opens RAW photos. Core held this decoder itself
// until Safelight 3.4.0; it carries a copy of this extension, which runs while no
// other version is installed.

import { decode, readInfo, type DecoderDeps } from "./decode";
import { startLibRaw } from "./libraw";
import { createPool, POOL_SIZE } from "./pool";
import type { ImageDecoderContribution, SafelightAPI, SettingsField } from "./safelight";
import { DECODER_VERSION, EARLIER_READINGS, LIBRAW_FOLDER, LIBRAW_VERSION } from "./version";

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

export function libRawDecoder(deps: DecoderDeps): ImageDecoderContribution {
  return {
    id: DECODER_ID,
    label: `LibRaw ${LIBRAW_VERSION}`,
    version: DECODER_VERSION,
    extensions: EXTENSIONS,
    concurrency: POOL_SIZE,
    runsToEnd: true,
    readsAs: EARLIER_READINGS,
    decode: (_file, request) => decode(request, deps),
    readInfo: (_file, request) => readInfo(request, deps),
    warm: () => deps.pool.warm(),
  };
}

let stop: (() => void) | null = null;

export function activate(api: SafelightAPI): void {
  const start = () => startLibRaw(api.assetUrl(`dist/${LIBRAW_FOLDER}/worker.js`));
  const pool = createPool(start);
  stop = () => pool.dispose();
  api.registerSettings({ title: "LibRaw Decoder", fields: FIELDS, keywords: ["RAW", "decoder", "Fujifilm", "X-Trans", "LibRaw"] });
  api.library.registerDecoder(
    libRawDecoder({
      pool,
      start,
      fujifilmFaster: () => api.settings.get<string>(FUJIFILM_SETTING, "best") === "faster",
      cores: () => globalThis.navigator?.hardwareConcurrency,
    }),
  );
}

export function deactivate(): void {
  stop?.();
  stop = null;
}
