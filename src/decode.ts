// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// The decoder Safelight runs: a RAW's bytes to LibRaw's samples, with what
// Safelight needs to make them linear light. LibRaw applies the camera's white
// balance and matrix and turns the frame upright; no curve or brightening of its
// own is left in the answer. It runs in Workers; this side loops over no pixels.

import { bandCount, decodeInBands, type BandedFrame } from "./bands";
import { OUTPUT_ACES, REC709, SRGB_FROM_ACES } from "./colour";
import { asShotOf, frameOf, highlightModeScale, num, rawExposureBias, type Details, type Size } from "./details";
import type { LibRaw, LibRawSettings } from "./libraw";
import type { Pool } from "./pool";
import { isFujifilmRaw, isXTransRaf } from "./raf";
import { srfGains, type FourGains } from "./srf";
import type { DecodedImageResult, DecodeError, ImageDecodeRequest, RawImageInfo } from "./safelight";
import { FIRST_READING } from "./version";

export interface DecoderDeps {
  pool: Pool;
  /** A LibRaw outside the pool, for settings no pooled one may keep. */
  start(): LibRaw;
  /** Fujifilm RAWs take LibRaw's quicker interpolation. */
  fujifilmFaster(): boolean;
  /** The computer's logical cores. */
  cores(): number | undefined;
}

type Samples = Extract<DecodedImageResult, { kind: "samples" }>;

type Why = Pick<DecodeError, "transient" | "timedOut" | "outOfMemory" | "tooLarge">;

/** Why there is no image. Without a flag it is the file: LibRaw can't read it. */
class NoImage extends Error {
  constructor(message: string, why: Why = {}) {
    super(message);
    Object.assign(this, why);
  }
}

// Reject obviously cut or empty files, but keep small older RAWs (Canon CRW, Kodak
// KDC, some Hasselblad 3FR), well under 1 MB yet fine to decode.
const SMALLEST_FILE = 64 * 1024;
/** Below this a file's headers aren't read for its details. */
const SMALLEST_WITH_DETAILS = 1024 * 1024;

/** How long LibRaw may take over one file before its instance counts as hung: a
 *  minute, plus 20 s for every 25 MB. A full decode takes 3 to 10 s, and three may
 *  share a slow CPU: only a Worker that will never answer reaches this. */
export const timeLimit = (bytes: number): number => 60_000 + 20_000 * (bytes / 25_000_000);

/** The same by the frame's size: a minute, plus 2 s per megapixel, as demosaicing
 *  scales with pixels and a lossy file can be small for its pixel count. It stops at
 *  five minutes: the frame is the header's word, and a broken one can claim any size. */
export const timeLimitForFrame = ({ width, height }: Size): number =>
  Math.min(300_000, 60_000 + 2_000 * ((width * height) / 1_000_000));

// The most of LibRaw's heap a full-size decode may need, with room left under the
// 2 GiB the build can grow to. It holds the sensor readout (2 bytes a pixel),
// LibRaw's working image (8) and its output (6) at once, besides the file; half
// size keeps the readout and shrinks the other 14 to a quarter.
const HEAP_BUDGET = 1_950_000_000;
const FULL_SIZE_BYTES_PER_PIXEL = 16;
const HALF_SIZE_BYTES_PER_PIXEL = 6;

const heapPeak = ({ width, height }: Size, bytes: number, halfSize: boolean): number =>
  width * height * (halfSize ? HALF_SIZE_BYTES_PER_PIXEL : FULL_SIZE_BYTES_PER_PIXEL) + bytes;

/** A call still out when the decode's time ran down. */
class NoAnswer extends Error {}

interface Watched {
  /** Awaits a call on the instance; it fails once the time is up. */
  call<R>(pending: Promise<R>): Promise<R>;
  /** Lengthens the time, counted from the start; never shortens it. */
  extendTo(ms: number): void;
  elapsed(): number;
  /** Hands the instance back: released if every call answered, else discarded. */
  done(peakBytes?: number): void;
}

// Every call on a pooled instance goes through here. One that rejects (a trap or an
// abort leaves the module unusable) or is still out when the time runs down breaks
// the instance, and the pool replaces it. Safelight is asked for as long, and a
// little more, so the instance is ended here rather than left running.
const SAFELIGHT_MARGIN_MS = 5_000;

function watch(pool: Pool, instance: LibRaw, limitMs: number, request: ImageDecodeRequest): Watched {
  const started = Date.now();
  let limit = limitMs;
  let broken = false;
  let expire = (): void => {};
  const expired = new Promise<never>((_, reject) => {
    expire = () => reject(new NoAnswer(`no answer within ${Math.round(limit / 1000)} s`));
  });
  expired.catch(() => {});
  let timer = setTimeout(expire, limit);
  request.extendTime(limit + SAFELIGHT_MARGIN_MS);
  return {
    call: (pending) =>
      Promise.race([pending, expired]).catch((e: unknown) => {
        broken = true;
        throw e;
      }),
    extendTo(ms) {
      if (ms <= limit) return;
      limit = ms;
      request.extendTime(limit + SAFELIGHT_MARGIN_MS);
      clearTimeout(timer);
      timer = setTimeout(expire, Math.max(0, started + limit - Date.now()));
    },
    elapsed: () => Date.now() - started,
    done(peakBytes) {
      clearTimeout(timer);
      if (broken) pool.discard(instance);
      else pool.release(instance, peakBytes);
    },
  };
}

function take(pool: Pool): LibRaw {
  try {
    return pool.acquire();
  } catch (e) {
    throw new NoImage(`its worker didn't start: ${messageOf(e)}`, { transient: true, ...(outOfMemory(e) ? { outOfMemory: true } : {}) });
  }
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const outOfMemory = (e: unknown): boolean =>
  /allocation failed|out of memory|could not be allocated|unable to deserialize cloned data/i.test(messageOf(e));

/** A frame too large for any computer: a buffer past what the engine allows, or an
 *  abort from the Worker once its heap is as large as the build lets it grow. */
const outgrewHeap = (e: unknown): boolean =>
  e instanceof RangeError || /\bOOM\b|bad_alloc|enlarge memory|Aborted\(/i.test(messageOf(e));

// LibRaw's user_flip: turn the frame as the file says, or not at all.
const FLIP = { asTheFileSays: -1, none: 0 } as const;
// LibRaw's user_mul when the balance isn't given.
const NO_GAINS: FourGains = [0, 0, 0, 0];

/** How a file is read: as of this version, or as the first reading had it. */
interface Reading {
  first: boolean;
  /** Its EXIF orientation is 0, which says nothing of a turn. LibRaw takes that for a
   *  quarter turn to the left, and the first reading went along with it. */
  unturned: boolean;
  /** The balance of a four-colour sensor, which LibRaw doesn't take from the file. */
  gains: FourGains | null;
}

function readingOf(buffer: ArrayBuffer, { readAs, orientation }: ImageDecodeRequest): Reading {
  const first = readAs === FIRST_READING;
  return { first, unturned: !first && orientation === 0, gains: first ? null : srfGains(buffer) };
}

function settingsFor(buffer: ArrayBuffer, fujifilmFaster: boolean, { unturned, gains }: Reading): LibRawSettings {
  return {
    outputBps: 16,
    // Gains given count only without the camera's.
    useCameraWb: !gains,
    userMul: gains ?? NO_GAINS,
    userFlip: unturned ? FLIP.none : FLIP.asTheFileSays,
    outputColor: OUTPUT_ACES,
    // Its automatic brightening scaled each image so about 1% of its pixels
    // clipped to white: the very data highlight recovery needs.
    noAutoBright: true,
    // At 3 an X-Trans sensor takes three passes, about twice as long as the one it
    // takes below that; a Bayer sensor takes AHD at 3 and PPG at 2.
    userQual: fujifilmFaster && isFujifilmRaw(buffer) ? 2 : 3,
    // Rebuild clipped highlights from the channels that aren't (dcraw's mode 2).
    // Modes 3 and up can paint magenta. Any mode but 0 also lowers the white point
    // (details.ts highlightModeScale).
    highlight: 2,
    noAutoScale: false,
    // Said outright: LibRaw keeps a setting an open leaves out, and an instance goes
    // from one decode to the next.
    halfSize: false,
  };
}

// One band decode at a time: each takes most of the computer's cores, and a second
// meanwhile decodes whole on its pooled instance.
let banding = false;

// The EXIF orientations LibRaw turns a RAF by; a mirrored one is left to it.
const TURNS: Readonly<Record<number, 0 | 90 | 180 | 270>> = { 1: 0, 3: 180, 6: 90, 8: 270 };

/** A full-size X-Trans frame decoded in bands, as the sensor lies, with the
 *  clockwise turn LibRaw would have given it; null to decode it whole. `frame` is
 *  the header's, already upright. */
async function bandedFrame(
  buffer: ArrayBuffer,
  settings: LibRawSettings,
  frame: Size,
  orientation: number | undefined,
  { cores, start }: DecoderDeps,
): Promise<{ banded: BandedFrame; turn: number } | null> {
  const turn = TURNS[orientation ?? 1];
  const count = bandCount(cores());
  if (banding || count < 2 || turn === undefined) return null;
  banding = true;
  try {
    const sensor = turn % 180 === 0 ? frame : { width: frame.height, height: frame.width };
    const banded = await decodeInBands(buffer, settings, sensor, count, start, timeLimitForFrame(frame));
    if (!banded || banded.width !== sensor.width || banded.height !== sensor.height) return null;
    return { banded, turn };
  } finally {
    banding = false;
  }
}

interface Pixels extends Size {
  data: Uint8Array | Uint16Array;
  channels: 1 | 3 | 4;
  /** The size was worked out from the number of samples. */
  uncertain: boolean;
}

/** The samples imageData() answered, with their size: its own word, else the
 *  header's, else worked out from how many there are and the sensor's shape. */
function pixelsOf(answer: unknown, details: Details): Pixels {
  const image = typeof answer === "object" && answer !== null ? (answer as Details) : {};
  const own = image.data !== undefined && (num(image.width) > 0 || num(image.height) > 0);
  const data = own ? image.data : answer;
  const header = frameOf(details);
  const width = own ? num(image.width) : (header?.width ?? num(details.raw_width));
  const height = own ? num(image.height) : (header?.height ?? num(details.raw_height));
  if (!(data instanceof Uint8Array || data instanceof Uint16Array) || width < 2 || height < 2) {
    throw new NoImage("the image came without its size");
  }
  for (const channels of [4, 3, 1] as const) {
    if (data.length >= width * height * channels) return { data, width, height, channels, uncertain: false };
  }
  const shape = num(details.raw_width) / num(details.raw_height);
  if (shape > 0 && Number.isFinite(shape)) {
    for (const channels of [4, 3, 1] as const) {
      const pixels = data.length / channels;
      const w = Math.round(Math.sqrt(pixels * shape));
      const h = Math.floor(pixels / w);
      if (w > 2 && h > 2 && pixels - w * h < w) return { data, width: w, height: h, channels, uncertain: true };
    }
  }
  throw new NoImage(`${data.length} samples don't make ${width}×${height}`);
}

/** The RAW `request` names as LibRaw decodes it. Throws a NoImage. */
export async function decode(request: ImageDecodeRequest, deps: DecoderDeps): Promise<Samples> {
  const { pool } = deps;
  const buffer = await request.read();
  const bytes = buffer.byteLength;
  if (bytes < SMALLEST_FILE) throw new NoImage(`the file is too small (${bytes} bytes)`);
  const reading = readingOf(buffer, request);
  const settings = settingsFor(buffer, deps.fujifilmFaster(), reading);
  // A band decode opens the file once a band, so the buffer stays here.
  const bandable = !request.background && bandCount(deps.cores()) > 1 && isXTransRaf(buffer);

  const instance = take(pool);
  const watched = watch(pool, instance, timeLimit(bytes), request);
  let frame: Size | undefined;
  let halfSize = false;
  // Bands decoded the frame: the pooled instance read only the header.
  let headerOnly = false;
  try {
    await watched.call(instance.open(new Uint8Array(bandable ? buffer.slice(0) : buffer), settings));
    const details = (await watched.call(instance.metadata())) ?? {};
    frame = frameOf(details, reading.unturned);
    if (frame) watched.extendTo(timeLimitForFrame(frame));
    // open() reads only the header, so the frame is known before the unpack.
    const mustHalve = !!frame && heapPeak(frame, bytes, false) > HEAP_BUDGET;
    const mayHalve =
      !request.fullSize && !!frame && !!request.targetEdge && Math.floor(Math.max(frame.width, frame.height) / 2) >= request.targetEdge;
    if (mustHalve || mayHalve) {
      const again = await request.read().catch((e: unknown) => {
        if (mustHalve) throw new NoImage(`the file couldn't be read again: ${messageOf(e)}`, { transient: true });
        return null;
      });
      if (again) {
        halfSize = true;
        await watched.call(instance.open(new Uint8Array(again), { ...settings, halfSize }));
      }
    }
    const bands = bandable && !halfSize && frame ? await bandedFrame(buffer, settings, frame, reading.unturned ? 1 : request.orientation, deps) : null;
    // Bands that gave up leave the whole decode its full time from here.
    if (bandable && !bands && frame) watched.extendTo(watched.elapsed() + timeLimitForFrame(frame));
    headerOnly = !!bands;
    const answer: unknown = bands
      ? { data: bands.banded.pixels, width: bands.banded.width, height: bands.banded.height }
      : await watched.call(instance.imageData());
    if (!answer) throw new NoImage("LibRaw gave no image");
    const { data, width, height, channels, uncertain } = pixelsOf(answer, details);

    const scale = highlightModeScale(details, reading.gains);
    const bias = rawExposureBias(details, reading.first);
    const reported = rawExposureBias(details);
    // Half size is ignored for a sensor with no mosaic to bin (Foveon).
    const reduced = halfSize && !!frame && 2 * width <= frame.width + 2;
    console.log(
      `[libraw] ${width}×${height}, ${data instanceof Uint16Array ? 16 : 8}-bit, ×${scale.toFixed(2)} white point` +
        (bias ? `, ${(-bias).toFixed(2)} EV exposure bias` : "") +
        (reduced ? ", half size" : "") +
        (bands ? `, ${bands.banded.bands} bands` : "") +
        ` in ${(watched.elapsed() / 1000).toFixed(1)} s`,
    );
    return {
      kind: "samples",
      width,
      height,
      data,
      channels,
      curve: REC709,
      matrix: SRGB_FROM_ACES,
      gain: scale * 2 ** -bias,
      oriented: true,
      ...(bands?.turn ? { turn: bands.turn } : {}),
      // Foveon stacks three photodiodes to a pixel, so its colours are rightly uneven.
      checkColour: !(num(details.is_foveon) > 0),
      ...(uncertain ? { uncertain } : {}),
      ...asShotOf(details),
      ...(reported ? { rawExposureBias: reported } : {}),
      ...(reduced && frame ? { sourceWidth: frame.width, sourceHeight: frame.height } : {}),
      ...(reduced && mustHalve ? { sizeLimited: true } : {}),
    };
  } catch (e) {
    throw classified(e, frame, halfSize && !!frame && heapPeak(frame, bytes, false) > HEAP_BUDGET);
  } finally {
    watched.done(headerOnly ? bytes : frame && heapPeak(frame, bytes, halfSize));
  }
}

/** `e` as Safelight should hear it. What throws here is a Worker's error (a trap or
 *  an abort, possibly a one-off), a call that outlived its time or a computer short
 *  of memory, none of which blames the file; LibRaw's own errors come back as no
 *  image. Only a frame past the heap's budget that outgrew it at half size too
 *  (`atItsSmallest`) would do so again. */
function classified(e: unknown, frame: Size | undefined, atItsSmallest: boolean): Error {
  if (e instanceof NoImage) return e;
  if (e instanceof NoAnswer) return new NoImage(e.message, { timedOut: true });
  if (outOfMemory(e)) return new NoImage(messageOf(e), { outOfMemory: true });
  if (atItsSmallest && frame && outgrewHeap(e)) {
    return new NoImage(`too large to decode (${frame.width}×${frame.height}): ${messageOf(e)}`, { tooLarge: true });
  }
  return new NoImage(messageOf(e), { transient: true });
}

// LibRaw keeps a setting an open leaves out: these would otherwise be the last
// decode's on the instance, and the frame's size goes by both.
const HEADER_SETTINGS: LibRawSettings = { useCameraWb: true, userMul: NO_GAINS, userFlip: FLIP.asTheFileSays, halfSize: false };

/** What the RAW's headers tell, without decoding it; null when LibRaw can't say. */
export async function readInfo(request: ImageDecodeRequest, { pool }: DecoderDeps): Promise<RawImageInfo | null> {
  const buffer = await request.read();
  if (buffer.byteLength < SMALLEST_WITH_DETAILS) return null;
  const instance = take(pool);
  const watched = watch(pool, instance, timeLimit(buffer.byteLength), request);
  try {
    await watched.call(instance.open(new Uint8Array(buffer), HEADER_SETTINGS));
    const details = await watched.call(instance.metadata());
    if (!details) return null;
    const bias = rawExposureBias(details);
    return { ...frameOf(details, request.orientation === 0), ...asShotOf(details), ...(bias ? { rawExposureBias: bias } : {}) };
  } finally {
    watched.done();
  }
}
