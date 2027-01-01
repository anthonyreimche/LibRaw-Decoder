import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";

const NO_ANSWER_MS = 240_000;

/** A build whose module is compiled once and shared by its instances, as the app's decode pool does. */
export async function loadBuild(dir) {
  const build = path.resolve(dir);
  const module = await WebAssembly.compile(fs.readFileSync(path.join(build, "libraw.wasm")));
  return { start: () => startInstance(build, module) };
}

/** A LibRaw in a thread of its own. A call answers `{ out }` or `{ error }`, with its time and the heap's size after it. */
function startInstance(build, module) {
  const worker = new Worker(new URL("./instance-thread.mjs", import.meta.url), {
    workerData: { build, module },
    stderr: true,
    stdout: true,
  });
  let settle = () => {};
  worker.on("message", (reply) => settle("error" in reply ? { ...reply, error: reply.error ?? "a LibRaw error" } : reply));
  worker.on("error", (e) => settle({ error: `crashed: ${e.message}` }));
  return {
    call: (fn, ...args) =>
      new Promise((resolve) => {
        const from = performance.now();
        const timer = setTimeout(() => settle({ error: "no answer (hung)" }), NO_ANSWER_MS);
        timer.unref(); // A terminated instance's call must not hold the process open.
        settle = (reply) => {
          clearTimeout(timer);
          resolve({ ...reply, ms: Math.round(performance.now() - from) });
        };
        worker.postMessage({ fn, args }, args.filter((a) => ArrayBuffer.isView(a)).map((a) => a.buffer));
      }),
    terminate: () => worker.terminate(),
  };
}

/** The settings Safelight opens a photo with. */
export const settingsFor = ({ quality = 3, half = false } = {}) => ({
  outputBps: 16, useCameraWb: true, outputColor: 6, noAutoBright: true, userQual: quality, highlight: 2, noAutoScale: false, halfSize: half,
});

/** How far apart two arrays of 16-bit samples are; `same` when they aren't. */
export function sampleDifference(x, y) {
  let count = 0;
  let sum = 0;
  let max = 0;
  let overOnePercent = 0;
  for (let i = 0; i < x.length; i++) {
    const d = Math.abs(x[i] - y[i]);
    if (d === 0) continue;
    count++;
    sum += d;
    if (d > 655) overOnePercent++;
    if (d > max) max = d;
  }
  return count === 0
    ? { same: true }
    : { share: count / x.length, mean: sum / x.length, meanOfChanged: sum / count, max, shareOverOnePercent: overOnePercent / x.length };
}
