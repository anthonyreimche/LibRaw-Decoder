// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// An X-Trans RAW decoded in bands of rows, one LibRaw instance each. LibRaw's
// three-pass X-Trans interpolation is about 87% of a full decode (9.8 of
// 11.3 s for a 26 MP frame) and runs on one thread; the wasm build has no
// OpenMP. Each band is the same LibRaw decode with a cropbox, so the pixels
// are LibRaw's own: measured against the whole-frame decode, the kept rows
// differ only on the rows where LibRaw's 512-pixel interpolation tiles meet,
// which fall in other places once the frame is cropped (under 1% of samples,
// mean 20 of 65535). Eight bands take a 26 MP frame from 11.3 s to 3.5 s.
//
// Two things a crop changes are held to the whole frame's:
// - The X-Trans pattern repeats every 6 rows, so a crop starts on a multiple
//   of 6. Its columns are the whole width.
// - LibRaw's adjust_maximum lowers the white level to the frame's brightest
//   sample when that is within a quarter of it. A crop would take its own
//   brightest, so every band pins the level (adjustMaximumThr 0), and when the
//   bands' brightest says the whole frame would have moved it, they decode
//   again at the level it would have taken (userSat). A small frame's few bands are
//   given that level at once (levelOf).
//
// Every instance is made for the decode and ended after it: LibRaw keeps a
// cropbox across open() calls, so a pooled instance must never take one.

import type { LibRaw, LibRawSettings } from "./libraw";

/** Rows read past each edge a band keeps, so the rows it keeps see all the
 *  samples the interpolation reaches for. */
export const BAND_HALO = 48;

/** LibRaw refuses a shorter crop of an X-Trans frame. */
const FEWEST_CROP_ROWS = 512;
/** LibRaw interpolates in tiles of 512 rows, one every 496 from row 3. A crop that
 *  starts a multiple of 496 rows down, and on the pattern, has the whole frame's. */
const TILE_ROWS = 512;
const FIRST_TILE_ROW = 3;
const SAME_TILES_ROWS = 496 * 3;

const PATTERN_ROWS = 6;
const MIN_BAND_ROWS = 256;
const MAX_BANDS = 8;
const LIBRAW_ADJUST_MAXIMUM_THR = 0.75;
/** With fewer bands than this, the white level is looked up first (levelOf). */
const SEVERAL = 4;

/** Rows `keepStart` to `keepEnd` go into the frame, decoded from a crop of
 *  rows `cropTop` to `cropBottom` (ends exclusive). */
export interface Band {
  keepStart: number;
  keepEnd: number;
  cropTop: number;
  cropBottom: number;
}

/** The whole frame, as the sensor lies (not turned upright). */
export interface BandedFrame {
  pixels: Uint16Array;
  width: number;
  height: number;
  bands: number;
}

export function planBands(height: number, count: number): Band[] {
  const n = Math.max(1, Math.min(count, Math.floor(height / MIN_BAND_ROWS)));
  const step = Math.ceil(height / n / PATTERN_ROWS) * PATTERN_ROWS;
  const bands: Band[] = [];
  for (let keepStart = 0; keepStart < height; keepStart += step) {
    const keepEnd = Math.min(height, keepStart + step);
    bands.push({
      keepStart,
      keepEnd,
      cropTop: Math.max(0, Math.floor((keepStart - BAND_HALO) / PATTERN_ROWS) * PATTERN_ROWS),
      cropBottom: Math.min(height, keepEnd + BAND_HALO),
    });
  }
  return bands.every((b) => b.cropBottom - b.cropTop >= FEWEST_CROP_ROWS) ? bands : planSameTiles(height);
}

/** Bands for a frame too short for the plan above, 16 MP and under, which LibRaw
 *  used to decode whole: fewer, and with that decode's own tiles, so the pixels are
 *  the same to the bit. */
function planSameTiles(height: number): Band[] {
  const bands: Band[] = [];
  for (let cropTop = 0; cropTop === 0 || height - cropTop >= FEWEST_CROP_ROWS; cropTop += SAME_TILES_ROWS) {
    const next = cropTop + SAME_TILES_ROWS;
    const last = height - next < FEWEST_CROP_ROWS;
    bands.push({
      keepStart: cropTop === 0 ? 0 : cropTop + BAND_HALO,
      keepEnd: last ? height : next + BAND_HALO,
      cropTop,
      // To the end of the tile its last rows are in.
      cropBottom: last ? height : Math.min(height, next + FIRST_TILE_ROW + TILE_ROWS + BAND_HALO),
    });
  }
  return bands;
}

/** How many bands to split a decode into on a machine with `cores` logical
 *  cores, leaving two for the page and the rest of the app; 1 bands nothing. */
export function bandCount(cores: number | undefined): number {
  if (!cores || cores < 4) return 1;
  return Math.min(MAX_BANDS, cores - 2);
}

/** The white level LibRaw's adjust_maximum leaves: the brightest sample when
 *  it lies between `threshold` of the level and the level, else the level. */
export function adjustedMaximum(maximum: number, dataMaximum: number, threshold = LIBRAW_ADJUST_MAXIMUM_THR): number {
  return dataMaximum > 0 && dataMaximum < maximum && dataMaximum > maximum * threshold ? dataMaximum : maximum;
}

interface BandImage {
  data: Uint16Array;
  stride: number;
  maximum: number;
  dataMaximum: number;
}

const complete = (parts: (BandImage | null)[]): parts is BandImage[] => parts.every((p) => p !== null);

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// libraw-wasm's answers cross from its worker as plain objects, read field by field.
const recordOf = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});

async function decodeBand(
  instance: LibRaw,
  buffer: ArrayBuffer,
  settings: LibRawSettings,
  width: number,
  band: Band,
  userSat: number | undefined,
): Promise<BandImage | null> {
  const rows = band.cropBottom - band.cropTop;
  await instance.open(new Uint8Array(buffer.slice(0)), {
    ...settings,
    userFlip: 0,
    adjustMaximumThr: 0,
    ...(userSat === undefined ? {} : { userSat }),
    cropbox: [0, band.cropTop, width, rows],
  });
  const image = recordOf(await instance.imageData());
  const data = image.data;
  if (!(data instanceof Uint16Array) || num(image.width) !== width || num(image.height) !== rows) return null;
  const stride = data.length / (width * rows);
  if (stride !== 3 && stride !== 4) return null;
  const colour = recordOf(recordOf(await instance.metadata()).color_data);
  return { data, stride, maximum: num(colour.maximum), dataMaximum: num(colour.data_maximum) };
}

/** The white level LibRaw would take for the whole frame when that isn't the
 *  camera's own, read from a half-size decode: a tenth of the time of a full one,
 *  where decoding the few large bands of a small frame twice would take longer than
 *  decoding it whole. */
async function levelOf(instance: LibRaw, buffer: ArrayBuffer, settings: LibRawSettings, threshold: number): Promise<number | undefined> {
  await instance.open(new Uint8Array(buffer.slice(0)), { ...settings, userFlip: 0, halfSize: true, adjustMaximumThr: 0 });
  if (!(await instance.imageData())) return undefined;
  const colour = recordOf(recordOf(await instance.metadata()).color_data);
  const maximum = num(colour.maximum);
  const level = adjustedMaximum(maximum, num(colour.data_maximum), threshold);
  return level !== maximum ? level : undefined;
}

function stitch(parts: BandImage[], plan: Band[], width: number, height: number): BandedFrame | null {
  const stride = parts[0].stride;
  if (parts.some((p) => p.stride !== stride)) return null;
  const rowLength = width * stride;
  const pixels = new Uint16Array(rowLength * height);
  plan.forEach((band, i) => {
    const from = (band.keepStart - band.cropTop) * rowLength;
    pixels.set(parts[i].data.subarray(from, from + (band.keepEnd - band.keepStart) * rowLength), band.keepStart * rowLength);
  });
  return { pixels, width, height, bands: plan.length };
}

/**
 * The frame of the RAW in `buffer`, `sensor` wide and high as it lies, decoded
 * with `settings` in up to `count` bands on instances `makeInstance` makes, or
 * null for the caller to decode it whole: an instance that can't be made, a
 * band LibRaw answers nothing usable for, or `limitMs` running out.
 */
export async function decodeInBands(
  buffer: ArrayBuffer,
  settings: LibRawSettings,
  sensor: { width: number; height: number },
  count: number,
  makeInstance: () => LibRaw,
  limitMs: number,
): Promise<BandedFrame | null> {
  const plan = planBands(sensor.height, count);
  if (plan.length < 2) return null;
  const instances: LibRaw[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the bands took over ${Math.round(limitMs / 1000)} s`)), limitMs);
  });
  expired.catch(() => {});
  const all = (userSat?: number) =>
    Promise.race([Promise.all(plan.map((band, i) => decodeBand(instances[i], buffer, settings, sensor.width, band, userSat))), expired]);
  try {
    for (const _ of plan) instances.push(makeInstance());
    const threshold = typeof settings.adjustMaximumThr === "number" ? settings.adjustMaximumThr : LIBRAW_ADJUST_MAXIMUM_THR;
    const known = plan.length < SEVERAL ? await Promise.race([levelOf(instances[0], buffer, settings, threshold), expired]) : undefined;
    let images = await all(known);
    if (!complete(images)) return null;
    const maximum = images[0].maximum;
    if (maximum <= 0 || images.some((p) => p.maximum !== maximum)) return null;
    const level = adjustedMaximum(maximum, Math.max(...images.map((p) => p.dataMaximum)), threshold);
    if (known === undefined && level !== maximum) {
      images = await all(level);
      if (!complete(images)) return null;
    }
    return stitch(images, plan, sensor.width, sensor.height);
  } catch (e: unknown) {
    console.warn("[libraw] band decode failed", e);
    return null;
  } finally {
    clearTimeout(timer);
    for (const instance of instances) instance.terminate();
  }
}
