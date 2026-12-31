// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// What LibRaw's samples hold, for Safelight to make linear.
//
// LibRaw clips its output to the gamut it renders into, which in sRGB cuts away
// every colour outside the sRGB primaries (saturated flowers, LEDs, deep cyans) and
// shifts its hue. So a decode asks for ACES, whose AP0 primaries enclose every
// visible colour, and Safelight rotates the samples to linear sRGB in float, where
// those colours keep their negative channels.

import type { SampleCurve } from "./safelight";

/** LibRaw's -o 6. */
export const OUTPUT_ACES = 6;

/** Rec. 709's transfer, dcraw's default. The wrapper ignores the `gamm` setting,
 *  so its output always carries this one. */
export const REC709: SampleCurve = { power: 0.45, toeSlope: 4.5 };

// Row-major 3×3 inverse by cofactors.
function invert3(m: readonly number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const c0 = e * i - f * h;
  const c1 = f * g - d * i;
  const c2 = d * h - e * g;
  const s = 1 / (a * c0 + b * c1 + c * c2);
  return [
    c0 * s, (c * h - b * i) * s, (b * f - c * e) * s,
    c1 * s, (a * i - c * g) * s, (c * d - a * f) * s,
    c2 * s, (b * g - a * h) * s, (a * e - b * d) * s,
  ];
}

// Linear sRGB to ACES AP0 (D65): aces_rgb, LibRaw 0.22 tables/colorconst.cpp.
const ACES_FROM_SRGB = [
  0.43968015, 0.38295299, 0.17736686,
  0.08978964, 0.81343316, 0.09677734,
  0.01754827, 0.11156156, 0.87089017,
];
export const SRGB_FROM_ACES: readonly number[] = invert3(ACES_FROM_SRGB);
