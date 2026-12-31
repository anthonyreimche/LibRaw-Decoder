// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// The camera, from the head of a Fujifilm RAF: "FUJIFILMCCD-RAW" opens the file, and the
// model's name follows at a fixed place.

const MAGIC = "FUJIFILMCCD-RAW";
const MODEL_OFFSET = 0x1c;
const MODEL_LENGTH = 32;

const text = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

export const isFujifilmRaw = (buffer: ArrayBuffer): boolean =>
  buffer.byteLength >= MAGIC.length && text(new Uint8Array(buffer, 0, MAGIC.length)) === MAGIC;

// Fujifilm's X-Trans bodies, as the RAF header names them. The X-A series,
// X-T100, X-T200, XF10, the first X100 and GFX have Bayer sensors, and the
// FinePix compacts SuperCCD or EXR ones.
const XTRANS_MODEL = /^(?:FINEPIX\s+)?(?:X-PRO\d|X-E\d|X-T(?!100\b|200\b)\d+|X-H\d+S?|X-S\d+|X100(?:S|T|F|V|VI)|X70|XQ[12]|X-M[15]|X[23]0)\b/i;

export function isXTransRaf(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < MODEL_OFFSET + MODEL_LENGTH || !isFujifilmRaw(buffer)) return false;
  const field = new Uint8Array(buffer, MODEL_OFFSET, MODEL_LENGTH);
  const end = field.indexOf(0);
  return XTRANS_MODEL.test(text(end === -1 ? field : field.subarray(0, end)).trim());
}
