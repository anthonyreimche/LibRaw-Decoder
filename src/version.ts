// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

import build from "../libraw/build.json";

/** The LibRaw release in libraw/. */
export const LIBRAW_VERSION: string = build.libraw;

/** Where its build is inside dist/. */
export const LIBRAW_FOLDER = `libraw-${LIBRAW_VERSION}`;

/** How Safelight's own LibRaw read RAWs up to 3.3, and this extension until 1.0.2.
 *  Photos edited on that are asked for as it, and look the same. */
export const FIRST_READING = "0.22.1+4";

/** What Safelight files this decoder's decodes and failures under. Raise the
 *  revision when the pixels change, or what counts as a file it can't read, and add
 *  the one before to EARLIER_READINGS when it can still be made. */
export const DECODER_VERSION = `${LIBRAW_VERSION}+5`;

export const EARLIER_READINGS: readonly string[] = [FIRST_READING];
