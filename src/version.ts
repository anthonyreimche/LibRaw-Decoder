// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

import earlier from "../earlier/0.22.1/build.json";
import current from "../libraw/build.json";

/** One of the LibRaw builds in this extension. */
export interface Build {
  /** The LibRaw release. */
  libraw: string;
  /** Where its files are in dist/. */
  folder: string;
}

const buildOf = ({ libraw }: { libraw: string }, parent: string): Build => ({ libraw, folder: `${parent}libraw-${libraw}` });

/** The LibRaw in libraw/, which reads every photo but those edited on an earlier version. */
export const CURRENT = buildOf(current, "");

/** How Safelight's own LibRaw read RAWs up to 3.3, and this extension until 1.0.2.
 *  Photos edited on that are asked for as it, and look the same. */
export const FIRST_READING = "0.22.1+4";

/** What Safelight files this decoder's decodes and failures under. Raise the
 *  revision when the pixels change, or what counts as a file it can't read, and add
 *  the one before to an earlier build's `versions` when it can still be made. */
export const DECODER_VERSION = `${CURRENT.libraw}+1`;

/** The earlier builds, kept for the photos edited on them, with the versions of this
 *  decoder each one makes. */
export const EARLIER: readonly (Build & { versions: readonly string[] })[] = [
  { ...buildOf(earlier, "earlier/"), versions: [FIRST_READING, "0.22.1+5"] },
];
