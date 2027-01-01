// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// What LibRaw's metadata() says of a RAW, read field by field: its answers cross
// from the Worker as plain objects.

import type { RawImageInfo } from "./safelight";

export type Details = Record<string, unknown>;

export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const recordOf = (v: unknown): Details => (typeof v === "object" && v !== null ? (v as Details) : {});

export interface Size {
  width: number;
  height: number;
}

/** The visible image without the masked sensor borders. The wrapper swaps the two
 *  for a quarter-turn flip, so they arrive upright. `unturned`: the file leaves its
 *  turn unsaid, and LibRaw has swapped them for the quarter turn it takes that for. */
export function frameOf(details: Details, unturned = false): Size | undefined {
  const width = num(details.width);
  const height = num(details.height);
  if (!(width > 0 && height > 0)) return undefined;
  const turned = width > height !== num(details.raw_width) > num(details.raw_height);
  return unturned && turned ? { width: height, height: width } : { width, height };
}

/** The camera's as-shot multipliers. This build gives none of LibRaw's camera
 *  colour matrices, so they are all there is of its white balance. */
export function asShotOf(details: Details): Pick<RawImageInfo, "asShotMultipliers"> {
  const camMul = recordOf(details.color_data).cam_mul;
  if (!Array.isArray(camMul)) return {};
  const [r, g, b]: unknown[] = camMul;
  return num(r) > 0 && num(g) > 0 && num(b) > 0 ? { asShotMultipliers: [num(r), num(g), num(b)] } : {};
}

// The multipliers scale_colors() divides the frame by: the camera's as-shot set
// when usable, otherwise its daylight set, dcraw's own rule under use_camera_wb. A
// three-colour sensor reports its second green as 0.
function scaleMultipliers(details: Details): number[] | undefined {
  const { cam_mul, pre_mul } = recordOf(details.color_data);
  const positive = (v: unknown): number[] => (Array.isArray(v) ? v.map(num).filter((m) => m > 0) : []);
  const usable = Array.isArray(cam_mul) && num(cam_mul[0]) > 0 && num(cam_mul[2]) > 0;
  const mul = usable ? positive(cam_mul) : positive(pre_mul);
  return mul.length >= 2 ? mul : undefined;
}

/** Under any highlight mode but clip, scale_colors() normalizes the multipliers to
 *  their LARGEST so no channel can exceed 65535, which parks the least amplified
 *  channel's sensor white at 65535 / max(mul): about a stop down, and varying with
 *  the white balance. This undoes it in float, where the other channels keep their
 *  headroom above 1. `gains`: the multipliers the decode was given, if any. */
export function highlightModeScale(details: Details, gains: readonly number[] | null = null): number {
  const mul = gains ?? scaleMultipliers(details);
  return mul ? Math.max(...mul) / Math.min(...mul) : 1;
}

/** What LibRaw gives for a Fujifilm exposure shift the file doesn't name. */
const UNSTATED_SHIFT = -999;

/** EV by which the sensor was exposed under the tagged ISO, or 0. Fujifilm's DR
 *  modes buy highlight room that way and let the camera JPEG push it back; the RAF
 *  records the amount as RawExposureBias (tag 0x9650: -0.72 at DR100, -1.72 at
 *  DR200, -2.72 at DR400), which LibRaw surfaces as ExpoMidPointShift and folds into
 *  ExposureCalibrationShift without ever applying it. Bodies that predate the tag
 *  still record which DR mode they developed, and where a file names neither, LibRaw
 *  has a stand-in for the tag. The first reading took that for a shift, which left
 *  nothing of the frame (`standInCounts`). */
export function rawExposureBias(details: Details, standInCounts = false): number {
  const fuji = recordOf(details.fuji);
  const tagged = num(recordOf(details.metadata_common).ExposureCalibrationShift) || num(fuji.ExpoMidPointShift);
  if (tagged && (standInCounts || tagged !== UNSTATED_SHIFT)) return tagged;
  // An unset DR tag arrives as the 65535 sentinel; only the two real modes count.
  const developed = num(fuji.DevelopmentDynamicRange);
  const dr = developed === 200 || developed === 400 ? developed : num(fuji.AutoDynamicRange);
  return dr === 200 || dr === 400 ? -Math.log2(dr / 100) : 0;
}
