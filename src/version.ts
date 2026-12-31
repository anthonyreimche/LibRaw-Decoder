// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

import build from "../libraw/build.json";

/** The LibRaw release in libraw/. */
export const LIBRAW_VERSION: string = build.libraw;

/** Where its build is inside dist/. */
export const LIBRAW_FOLDER = `libraw-${LIBRAW_VERSION}`;

/** What Safelight files this decoder's decodes and failures under. Raise the
 *  revision when the pixels change, or what counts as a file it can't read;
 *  every kept decode is then made afresh. "0.22.1+4" is what Safelight's own
 *  LibRaw was filed under before 3.4.0, so what it decoded stays good. */
export const DECODER_VERSION = `${LIBRAW_VERSION}+4`;
