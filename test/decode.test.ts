// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.
// The decoder on a faked LibRaw: what it asks of it, what it makes of the answers,
// and what it says of a file it can't decode. Time is fake.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SRGB_FROM_ACES } from "../src/colour";
import { decode, readInfo, timeLimit, timeLimitForFrame, type DecoderDeps } from "../src/decode";
import type { LibRaw, LibRawSettings } from "../src/libraw";
import { createPool } from "../src/pool";
import { srfGains } from "../src/srf";
import { FIRST_READING } from "../src/version";
import type { ImageDecodeRequest } from "../src/safelight";

vi.mock("../src/srf", () => ({ srfGains: vi.fn(() => null) }));

const MB = 1024 * 1024;
const never = <T>(): Promise<T> => new Promise<T>(() => {});

let started: number;
let ended: number[];
let opens: { instance: number; bytes: number; settings: LibRawSettings }[];
let answers: {
  open(): Promise<void>;
  metadata(): Promise<Record<string, unknown> | undefined>;
  imageData(): Promise<unknown>;
};
let deps: DecoderDeps;

function fakeLibRaw(): LibRaw {
  const instance = ++started;
  return {
    loaded: Promise.resolve(),
    open: (data, settings) => {
      opens.push({ instance, bytes: data.byteLength, settings });
      structuredClone(data.buffer, { transfer: [data.buffer] });
      return answers.open();
    },
    metadata: () => answers.metadata(),
    imageData: () => answers.imageData(),
    terminate: () => void ended.push(instance),
  };
}

/** A file's bytes: a RAF named `model` when given. */
function bytesOf(size: number, model?: string): ArrayBuffer {
  const bytes = new Uint8Array(size);
  if (model !== undefined) {
    bytes.set(new TextEncoder().encode("FUJIFILMCCD-RAW "));
    bytes.set(new TextEncoder().encode(model), 0x1c);
  }
  return bytes.buffer;
}

let reads: number;
let longest: number;
const request = (over: Partial<ImageDecodeRequest> & { size?: number; model?: string } = {}): ImageDecodeRequest => {
  const { size = 2 * MB, model, ...rest } = over;
  return {
    name: "a.nef",
    fullSize: true,
    background: false,
    signal: new AbortController().signal,
    read: async () => {
      reads++;
      return bytesOf(size, model);
    },
    extendTime: (ms) => void (longest = Math.max(longest, ms)),
    ...rest,
  };
};

const details = (over: Record<string, unknown> = {}) => ({
  width: 4,
  height: 2,
  color_data: { cam_mul: [2, 1, 1.5, 0] },
  ...over,
});
const image = (width: number, height: number, channels = 3) => ({
  data: new Uint16Array(width * height * channels).fill(9),
  width,
  height,
});

beforeEach(() => {
  started = 0;
  ended = [];
  opens = [];
  reads = 0;
  longest = 0;
  answers = {
    open: async () => {},
    metadata: async () => details(),
    imageData: async () => image(4, 2),
  };
  deps = { pool: createPool(fakeLibRaw), start: fakeLibRaw, fujifilmFaster: () => false, cores: () => 2 };
  vi.useFakeTimers();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  deps.pool.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what LibRaw is asked", () => {
  it("is 16-bit ACES at the camera's white balance, with nothing brightened", async () => {
    await decode(request(), deps);
    expect(opens).toHaveLength(1);
    expect(opens[0].settings).toEqual({
      outputBps: 16,
      useCameraWb: true,
      userMul: [0, 0, 0, 0],
      userFlip: -1,
      outputColor: 6,
      noAutoBright: true,
      userQual: 3,
      highlight: 2,
      noAutoScale: false,
      halfSize: false,
    });
  });

  it("is the quicker interpolation for a Fujifilm RAW, when the person prefers it", async () => {
    deps.fujifilmFaster = () => true;
    await decode(request({ model: "X-T5", background: true }), deps);
    await decode(request(), deps);
    expect(opens.map((o) => o.settings.userQual)).toEqual([2, 3]);
  });
});

describe("the answer", () => {
  it("holds LibRaw's samples and how to make them linear", async () => {
    const answer = await decode(request(), deps);
    expect(answer).toMatchObject({
      kind: "samples",
      width: 4,
      height: 2,
      channels: 3,
      curve: { power: 0.45, toeSlope: 4.5 },
      matrix: SRGB_FROM_ACES,
      gain: 2, // 2 / 1: the white point the highlight mode lowered
      oriented: true,
      checkColour: true,
      asShotMultipliers: [2, 1, 1.5],
    });
    expect(answer).not.toHaveProperty("uncertain");
    expect(answer).not.toHaveProperty("rawExposureBias");
  });

  it("takes the daylight multipliers' white point when the camera's can't be used", async () => {
    answers.metadata = async () => details({ color_data: { cam_mul: [0, 0, 0, 0], pre_mul: [3, 1, 2, 1] } });
    const answer = await decode(request(), deps);
    expect(answer.gain).toBe(3);
    expect(answer).not.toHaveProperty("asShotMultipliers");
  });

  it("makes up for the light a Fujifilm DR mode held back", async () => {
    answers.metadata = async () => details({ metadata_common: { ExposureCalibrationShift: -1 } });
    expect(await decode(request(), deps)).toMatchObject({ gain: 4, rawExposureBias: -1 });
    answers.metadata = async () => details({ fuji: { DevelopmentDynamicRange: 65535, AutoDynamicRange: 400 } });
    expect(await decode(request(), deps)).toMatchObject({ gain: 8, rawExposureBias: -2 });
  });

  it("doesn't ask for the colour check of a Foveon", async () => {
    answers.metadata = async () => details({ is_foveon: 1 });
    expect((await decode(request(), deps)).checkColour).toBe(false);
  });

  it("works its size out from the samples when LibRaw gives none that fits, and says so", async () => {
    answers.metadata = async () => details({ width: 100, height: 100, raw_width: 60, raw_height: 40 });
    answers.imageData = async () => new Uint16Array(30 * 20 * 4);
    expect(await decode(request(), deps)).toMatchObject({ width: 30, height: 20, channels: 4, uncertain: true });
  });
});

describe("half size", () => {
  beforeEach(() => {
    answers.metadata = async () => details({ width: 6000, height: 4000 });
    answers.imageData = async () => image(3000, 2000);
  });

  it("is taken for a caller that needs no more", async () => {
    const answer = await decode(request({ fullSize: false, targetEdge: 768 }), deps);
    expect(opens.map((o) => o.settings.halfSize)).toEqual([false, true]);
    expect(reads).toBe(2);
    expect(answer).toMatchObject({ width: 3000, sourceWidth: 6000, sourceHeight: 4000 });
    expect(answer).not.toHaveProperty("sizeLimited");
  });

  it("isn't when the full size is needed, or half would fall short", async () => {
    await decode(request({ targetEdge: 768 }), deps);
    await decode(request({ fullSize: false, targetEdge: 3001 }), deps);
    expect(opens.map((o) => o.settings.halfSize)).toEqual([false, false]);
  });

  it("is a must for a frame past what LibRaw's heap holds", async () => {
    answers.metadata = async () => details({ width: 14000, height: 10000 });
    answers.imageData = async () => ({ data: new Uint16Array(6), width: 7000, height: 5000 });
    answers.imageData = async () => image(7000, 5000);
    expect(await decode(request(), deps)).toMatchObject({ width: 7000, sourceWidth: 14000, sizeLimited: true });
  });
});

describe("a file it can't decode", () => {
  const thrown = (over?: Parameters<typeof request>[0]) =>
    decode(request(over), deps).then(
      () => null,
      (e: unknown) => e,
    );
  const flags = (e: unknown) => ({ ...(e as object) });

  it("is one LibRaw answers nothing for", async () => {
    answers.imageData = async () => undefined;
    const e = await thrown();
    expect(e).toMatchObject({ message: "LibRaw gave no image" });
    expect(flags(e)).toEqual({});
  });

  it("is one too small to be a RAW, though not an early camera's", async () => {
    expect(await thrown({ size: 60 * 1024 })).toMatchObject({ message: "the file is too small (61440 bytes)" });
    expect(await thrown({ size: 70 * 1024 })).toBeNull();
  });

  it("isn't blamed for a crash, and the instance is replaced", async () => {
    answers.open = async () => Promise.reject(new Error("RuntimeError: unreachable"));
    expect(flags(await thrown())).toEqual({ transient: true });
    expect(ended).toEqual([1]);
    answers.open = async () => {};
    await decode(request(), deps);
    expect(opens.at(-1)?.instance).toBe(2);
  });

  it("isn't blamed for a computer short of memory", async () => {
    answers.imageData = async () => Promise.reject(new Error("out of memory"));
    expect(flags(await thrown())).toEqual({ outOfMemory: true });
  });

  it("is one that outgrows the heap at half size too", async () => {
    answers.metadata = async () => details({ width: 20000, height: 15000 });
    answers.imageData = async () => Promise.reject(new Error("Aborted(OOM)"));
    const e = await thrown();
    expect(flags(e)).toEqual({ tooLarge: true });
    expect(e).toMatchObject({ message: "too large to decode (20000×15000): Aborted(OOM)" });
  });

  it("has run out of time once LibRaw doesn't answer, and its instance is ended", async () => {
    answers.imageData = never;
    answers.metadata = async () => details({ width: 10000, height: 6000 });
    const failing = thrown();
    await vi.advanceTimersByTimeAsync(179_000);
    expect(ended).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(flags(await failing)).toEqual({ timedOut: true });
    expect(ended).toEqual([1]);
    expect(longest).toBe(185_000); // Safelight waits a little longer than this does
  });

  it("is given longer the larger it is", () => {
    expect(timeLimit(0)).toBe(60_000);
    expect(timeLimit(25_000_000)).toBe(80_000);
    expect(timeLimitForFrame({ width: 10_000, height: 6_000 })).toBe(180_000);
    expect(timeLimitForFrame({ width: 65_535, height: 65_535 })).toBe(300_000);
  });
});

describe("an X-Trans RAF", () => {
  const WIDTH = 8;
  const HEIGHT = 2400;
  const xtrans = { model: "X-T4", size: 2 * MB };

  beforeEach(() => {
    deps.cores = () => 6;
    answers.metadata = async () => details({ width: WIDTH, height: HEIGHT, color_data: { cam_mul: [2, 1, 1.5], maximum: 1000, data_maximum: 0 } });
    // Each band answers its crop.
    answers.imageData = async () => {
      const box = opens.at(-1)?.settings.cropbox as number[] | undefined;
      return image(WIDTH, box ? HEIGHT : HEIGHT);
    };
    const start = deps.start;
    deps.start = () => {
      const libraw = start();
      let rows = HEIGHT;
      return {
        ...libraw,
        open: (data, settings) => {
          rows = (settings.cropbox as number[])[3];
          return libraw.open(data, settings);
        },
        imageData: async () => image(WIDTH, rows),
      };
    };
  });

  it("decodes in bands on instances of their own, ended after it", async () => {
    const answer = await decode(request(xtrans), deps);
    const bands = opens.filter((o) => o.settings.cropbox);
    expect(bands).toHaveLength(4);
    expect(ended).toHaveLength(4);
    expect(answer).toMatchObject({ width: WIDTH, height: HEIGHT, oriented: true });
    expect(answer).not.toHaveProperty("turn");
  });

  it("asks Safelight for the turn LibRaw would have made", async () => {
    answers.metadata = async () => details({ width: HEIGHT, height: WIDTH, color_data: { cam_mul: [2, 1, 1.5], maximum: 1000 } });
    expect(await decode(request({ ...xtrans, orientation: 8 }), deps)).toMatchObject({ width: WIDTH, height: HEIGHT, turn: 270 });
  });

  it("decodes whole in the background, on few cores, or mirrored", async () => {
    await decode(request({ ...xtrans, background: true }), deps);
    await decode(request({ ...xtrans, orientation: 2 }), deps);
    deps.cores = () => 2;
    await decode(request(xtrans), deps);
    expect(opens.filter((o) => o.settings.cropbox)).toHaveLength(0);
  });
});

describe("readInfo", () => {
  it("tells the frame and the white balance from the header", async () => {
    answers.metadata = async () => details({ width: 6000, height: 4000, metadata_common: { ExposureCalibrationShift: -0.72 } });
    expect(await readInfo(request(), deps)).toEqual({
      width: 6000,
      height: 4000,
      asShotMultipliers: [2, 1, 1.5],
      rawExposureBias: -0.72,
    });
    expect(opens[0].settings).toEqual({ useCameraWb: true, userMul: [0, 0, 0, 0], userFlip: -1, halfSize: false });
  });

  it("is null for a small file, or when LibRaw can't say", async () => {
    expect(await readInfo(request({ size: MB - 1 }), deps)).toBeNull();
    answers.metadata = async () => undefined;
    expect(await readInfo(request(), deps)).toBeNull();
  });
});

// LibRaw reads the 0 as a quarter turn to the left.
describe("a file whose EXIF orientation is 0", () => {
  const quarterTurned = details({ width: 2, height: 4, raw_width: 6, raw_height: 4 });
  beforeEach(() => void (answers.metadata = async () => quarterTurned));

  it("has the frame its sensor does, and is decoded as it lies", async () => {
    expect(await readInfo(request({ orientation: 0 }), deps)).toMatchObject({ width: 4, height: 2 });
    expect(await readInfo(request({ orientation: 8 }), deps)).toMatchObject({ width: 2, height: 4 });
    opens = [];
    await decode(request({ orientation: 0 }), deps);
    await decode(request({ orientation: 8 }), deps);
    expect(opens.map((o) => o.settings.userFlip)).toEqual([0, -1]);
  });

  it("leaves nothing of its settings to the next file's headers", async () => {
    await decode(request({ orientation: 0, fullSize: false, targetEdge: 1 }), deps);
    opens = [];
    await readInfo(request({ orientation: 6 }), deps);
    expect(opens[0].settings).toMatchObject({ userFlip: -1, halfSize: false, userMul: [0, 0, 0, 0] });
  });

  it("stays turned for a photo edited on the first reading", async () => {
    await decode(request({ orientation: 0, readAs: FIRST_READING }), deps);
    expect(opens[0].settings.userFlip).toBe(-1);
  });
});

describe("a Fujifilm RAW that names no exposure shift", () => {
  beforeEach(() => {
    answers.metadata = async () =>
      details({ fuji: { ExpoMidPointShift: -999, DevelopmentDynamicRange: 65535, AutoDynamicRange: 65535 } });
  });

  it("is decoded as it was exposed", async () => {
    const answer = await decode(request(), deps);
    expect(answer.gain).toBe(2);
    expect(answer).not.toHaveProperty("rawExposureBias");
    expect(await readInfo(request(), deps)).not.toHaveProperty("rawExposureBias");
  });

  it("is blown out for a photo edited on the camera's preview, which Safelight then keeps showing", async () => {
    const answer = await decode(request({ readAs: FIRST_READING }), deps);
    expect(answer.gain).toBeGreaterThan(1e100);
    expect(answer).not.toHaveProperty("rawExposureBias");
  });
});

describe("a file whose four-colour balance is read from it", () => {
  const gains: [number, number, number, number] = [1.5, 1, 2, 1.4];
  beforeEach(() => {
    vi.mocked(srfGains).mockReturnValue(gains);
    answers.metadata = async () => details({ color_data: { cam_mul: [0, 1, 0, 0], pre_mul: [2.1, 0.9, 1.2, 1.2] } });
  });
  afterEach(() => void vi.mocked(srfGains).mockReturnValue(null));

  it("is balanced by it, the white point it lowers restored", async () => {
    expect((await decode(request(), deps)).gain).toBe(2);
    expect(opens[0].settings).toMatchObject({ useCameraWb: false, userMul: gains });
  });

  it("is left to LibRaw for a photo edited on that", async () => {
    await decode(request({ readAs: FIRST_READING }), deps);
    expect(opens[0].settings).toMatchObject({ useCameraWb: true, userMul: [0, 0, 0, 0] });
  });
});
