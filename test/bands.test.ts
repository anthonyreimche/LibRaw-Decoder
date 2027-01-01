// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// An X-Trans decode split into bands of rows, one LibRaw instance each, so the
// three-pass interpolation runs on several cores. LibRaw is faked here: each
// instance answers the rows its cropbox asks for from a made-up sensor frame.

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BAND_HALO,
  adjustedMaximum,
  bandCount,
  decodeInBands,
  planBands,
} from "../src/bands";
import type { LibRaw } from "../src/libraw";
import { isXTransRaf } from "../src/raf";

describe("planBands", () => {
  it("keeps every row exactly once, in order", () => {
    const bands = planBands(4170, 8);
    expect(bands).toHaveLength(8);
    expect(bands[0].keepStart).toBe(0);
    expect(bands[bands.length - 1].keepEnd).toBe(4170);
    for (let i = 1; i < bands.length; i++) expect(bands[i].keepStart).toBe(bands[i - 1].keepEnd);
  });

  it("reads a halo past each kept edge, inside the frame", () => {
    for (const b of planBands(4170, 8)) {
      expect(b.cropTop).toBeLessThanOrEqual(Math.max(0, b.keepStart - BAND_HALO));
      expect(b.cropBottom).toBeGreaterThanOrEqual(Math.min(4170, b.keepEnd + BAND_HALO));
      expect(b.cropTop).toBeGreaterThanOrEqual(0);
      expect(b.cropBottom).toBeLessThanOrEqual(4170);
    }
  });

  it("starts each crop on the 6-row X-Trans pattern", () => {
    for (const b of planBands(4170, 8)) expect(b.cropTop % 6).toBe(0);
  });

  it("gives LibRaw no crop shorter than it takes, in a frame of any height", () => {
    for (let height = 512; height <= 9000; height += 2) {
      const bands = planBands(height, 8);
      bands.forEach((b, i) => {
        const fits = b.cropBottom - b.cropTop >= 512 && b.cropTop % 6 === 0 && b.cropTop >= 0 && b.cropBottom <= height;
        const follows = b.keepStart === (bands[i - 1]?.keepEnd ?? 0) && b.keepStart >= b.cropTop && b.keepEnd <= b.cropBottom;
        if (!fits || !follows) throw new Error(`${height} rows: ${JSON.stringify(bands)}`);
      });
      if (bands.at(-1)?.keepEnd !== height) throw new Error(`${height} rows: ${JSON.stringify(bands)}`);
    }
  });

  it("starts a 16 MP frame's crops on LibRaw's own tiles, each to the end of the tile it keeps rows of", () => {
    expect(planBands(3288, 8)).toEqual([
      { keepStart: 0, keepEnd: 1536, cropTop: 0, cropBottom: 2051 },
      { keepStart: 1536, keepEnd: 3288, cropTop: 1488, cropBottom: 3288 },
    ]);
  });

  it("leaves the crops of a taller frame as they were", () => {
    expect(planBands(4170, 8)[1]).toEqual({ keepStart: 522, keepEnd: 1044, cropTop: 474, cropBottom: 1092 });
  });

  it("makes fewer bands than asked when the rows run short", () => {
    expect(planBands(600, 8).length).toBeLessThan(8);
    expect(planBands(200, 8)).toHaveLength(1);
  });
});

describe("bandCount", () => {
  it("bands nothing on fewer than four cores", () => {
    expect(bandCount(undefined)).toBe(1);
    expect(bandCount(2)).toBe(1);
    expect(bandCount(3)).toBe(1);
  });

  it("leaves two cores free, up to eight bands", () => {
    expect(bandCount(4)).toBe(2);
    expect(bandCount(8)).toBe(6);
    expect(bandCount(32)).toBe(8);
  });
});

describe("adjustedMaximum, LibRaw's adjust_maximum at its default 0.75", () => {
  it("keeps the white level when the brightest sample is under three quarters of it", () => {
    expect(adjustedMaximum(15361, 6215)).toBe(15361);
  });

  it("lowers the white level to the brightest sample above three quarters of it", () => {
    expect(adjustedMaximum(15361, 15000)).toBe(15000);
  });

  it("keeps it when the brightest sample reaches it, or there is none", () => {
    expect(adjustedMaximum(15361, 15361)).toBe(15361);
    expect(adjustedMaximum(15361, 0)).toBe(15361);
  });
});

function rafHeader(model: string): ArrayBuffer {
  const buffer = new ArrayBuffer(4096);
  const bytes = new Uint8Array(buffer);
  bytes.set(new TextEncoder().encode("FUJIFILMCCD-RAW 0201FF383501"));
  bytes.set(new TextEncoder().encode(model), 0x1c);
  return buffer;
}

describe("isXTransRaf", () => {
  it("knows X-Trans bodies by the model the RAF header names", () => {
    for (const model of ["X-T5", "X-H2S", "X-E4", "X100V", "X-Pro3", "X-S20", "X-T30 II"]) {
      expect(isXTransRaf(rafHeader(model)), model).toBe(true);
    }
  });

  it("leaves Bayer Fujifilm bodies, SuperCCD compacts and other files alone", () => {
    for (const model of ["GFX100S", "X-A5", "X-T100", "X-T200", "X100", "FinePix S5Pro"]) {
      expect(isXTransRaf(rafHeader(model)), model).toBe(false);
    }
    expect(isXTransRaf(new ArrayBuffer(4096))).toBe(false);
  });
});

// A sensor frame where each sample says where it is, so a misplaced row shows.
const sample = (row: number, col: number, c: number): number => (row * 7 + col * 3 + c * 11) % 65536;

interface FakeLog {
  opens: Record<string, unknown>[];
  terminated: number;
}

/** LibRaw instances answering crops of a `width` x `height` frame, three
 *  samples a pixel, each band's brightest sample `dataMaximum(cropTop)`. */
function fakeLibRaw(width: number, height: number, log: FakeLog, opts: { failCropTop?: number; fewestRows?: number; dataMaximum?: (top: number) => number } = {}) {
  return (): LibRaw => {
    let crop: [number, number, number, number] = [0, 0, width, height];
    let settings: Record<string, unknown> = {};
    return {
      loaded: Promise.resolve(),
      async open(_bytes, s) {
        settings = s;
        log.opens.push(settings);
        if (Array.isArray(settings.cropbox)) crop = settings.cropbox as [number, number, number, number];
      },
      async imageData() {
        const [left, top, w, h] = crop;
        if (top === opts.failCropTop || h < (opts.fewestRows ?? 0)) return undefined;
        const data = new Uint16Array(w * h * 3);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = sample(top + y, left + x, c);
        return { data, width: w, height: h };
      },
      async metadata() {
        const sat = typeof settings.userSat === "number" ? settings.userSat : 15361;
        return { color_data: { maximum: sat, data_maximum: opts.dataMaximum?.(crop[1]) ?? 6000 } };
      },
      terminate: () => void log.terminated++,
    };
  };
}

const SETTINGS = { outputBps: 16, userQual: 3 };

describe("decodeInBands", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("stitches the bands into the whole frame", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    const width = 30;
    const height = 2400;
    const out = await decodeInBands(new ArrayBuffer(64), SETTINGS, { width, height }, 4, fakeLibRaw(width, height, log), 60_000);
    expect(out).not.toBeNull();
    expect(out).toMatchObject({ width, height, bands: 4 });
    let wrong = 0;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) if (out!.pixels[(y * width + x) * 3 + c] !== sample(y, x, c)) wrong++;
    expect(wrong).toBe(0);
  });

  it("asks each band for its crop as the sensor lies, its white level pinned", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    await decodeInBands(new ArrayBuffer(64), SETTINGS, { width: 30, height: 2400 }, 4, fakeLibRaw(30, 2400, log), 60_000);
    expect(log.opens).toHaveLength(4);
    for (const s of log.opens) {
      expect(s).toMatchObject({ ...SETTINGS, userFlip: 0, adjustMaximumThr: 0 });
      expect(s.userSat).toBeUndefined();
      const [left, top, w] = s.cropbox as number[];
      expect([left, w]).toEqual([0, 30]);
      expect(top % 6).toBe(0);
    }
  });

  it("takes a 16 MP frame in bands, which LibRaw refuses in crops under 512 rows", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    const height = 3264;
    const out = await decodeInBands(new ArrayBuffer(64), SETTINGS, { width: 6, height }, 8, fakeLibRaw(6, height, log, { fewestRows: 512 }), 60_000);
    expect(out).toMatchObject({ width: 6, height, bands: 2 });
    let wrong = 0;
    for (let y = 0; y < height; y++) if (out!.pixels[y * 6 * 3] !== sample(y, 0, 0)) wrong++;
    expect(wrong).toBe(0);
  });

  it("looks a small frame's white level up first, and decodes its bands once", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    const out = await decodeInBands(new ArrayBuffer(64), SETTINGS, { width: 6, height: 3288 }, 8, fakeLibRaw(6, 3288, log, { dataMaximum: () => 15000 }), 60_000);
    expect(out).toMatchObject({ bands: 2 });
    expect(log.opens.map((o) => [o.halfSize === true, o.userSat])).toEqual([[true, undefined], [false, 15000], [false, 15000]]);
  });

  it("decodes again at the white level LibRaw would have taken from the whole frame", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    // The brightest sample sits in the band that starts lowest: 15000 of 15361.
    const dataMaximum = (top: number) => (top > 1200 ? 15000 : 9000);
    const out = await decodeInBands(new ArrayBuffer(64), SETTINGS, { width: 30, height: 2400 }, 4, fakeLibRaw(30, 2400, log, { dataMaximum }), 60_000);
    expect(out).not.toBeNull();
    expect(log.opens).toHaveLength(8);
    for (const s of log.opens.slice(4)) expect(s).toMatchObject({ adjustMaximumThr: 0, userSat: 15000 });
  });

  it("gives up, ending every instance, when a band answers no image", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    const out = await decodeInBands(new ArrayBuffer(64), SETTINGS, { width: 30, height: 2400 }, 4, fakeLibRaw(30, 2400, log, { failCropTop: 0 }), 60_000);
    expect(out).toBeNull();
    expect(log.terminated).toBe(4);
  });

  it("ends every instance once it has the frame", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    await decodeInBands(new ArrayBuffer(64), SETTINGS, { width: 30, height: 2400 }, 4, fakeLibRaw(30, 2400, log), 60_000);
    expect(log.terminated).toBe(4);
  });

  it("gives up when an instance can't be made, ending the ones that were", async () => {
    const log: FakeLog = { opens: [], terminated: 0 };
    const make = fakeLibRaw(30, 2400, log);
    let made = 0;
    const scarce = () => {
      if (++made > 2) throw new Error("no more workers");
      return make();
    };
    expect(await decodeInBands(new ArrayBuffer(64), SETTINGS, { width: 30, height: 2400 }, 4, scarce, 60_000)).toBeNull();
    expect(log.terminated).toBe(2);
  });
});
