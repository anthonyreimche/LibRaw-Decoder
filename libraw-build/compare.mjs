// Decodes RAW files with two builds, with Safelight's own settings, and writes
// one line of JSON a file: what differs, by how much, time and memory.
//
//   node --no-liftoff compare.mjs <build A> <build B> <results.ndjson> <file or folder>...
//     [--quality 3] [--half] [--damage header|body|truncated --seeds 3]
//
// --no-liftoff has V8 optimize the modules once, up front, so the times compare
// LibRaw and not V8's warm-up. Files already in the results are skipped.

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { damaged } from "./scripts/damage.mjs";
import { loadBuild, sampleDifference, settingsFor } from "./scripts/instance.mjs";

const RAW = /\.(3fr|arw|cr2|cr3|crw|dcr|dng|erf|fff|iiq|kdc|mef|mos|mrw|nef|nrw|orf|pef|raf|raw|rw2|rwl|sr2|srf|srw|x3f)$/i;
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    quality: { type: "string", default: "3" },
    half: { type: "boolean", default: false },
    damage: { type: "string" },
    seeds: { type: "string", default: "1" },
  },
});
const [buildA, buildB, results, ...sources] = positionals;
if (!sources.length) {
  console.error("usage: compare.mjs <build A> <build B> <results.ndjson> <file or folder>...");
  process.exit(2);
}

const settings = settingsFor({ quality: Number(options.quality), half: options.half });
const filesIn = (at) =>
  fs.statSync(at).isDirectory() ? fs.readdirSync(at).sort().flatMap((name) => filesIn(path.join(at, name))) : RAW.test(at) ? [at] : [];

async function decode(build, bytes) {
  const instance = build.start();
  try {
    const opened = await instance.call("open", bytes.slice(), settings);
    if (opened.error) return { error: `open: ${opened.error}`, heap: opened.heap, ms: {} };
    const meta = (await instance.call("metadata", true)).out;
    const decoded = await instance.call("imageData");
    const error = decoded.error ? `decode: ${decoded.error}` : decoded.out ? undefined : "decode: no image";
    // The mosaic tells a difference in reading the file from one in developing it.
    const raw = error || options.half || options.damage ? undefined : (await instance.call("rawImageData")).out;
    return { error, meta, image: decoded.out, raw, heap: decoded.heap, ms: { open: opened.ms, image: decoded.ms } };
  } finally {
    await instance.terminate();
  }
}

function differences(a, b) {
  if (!a || !b) return a === b ? { same: true } : { onlyIn: a ? "A" : "B" };
  if (a.data.length !== b.data.length || a.width !== b.width || a.height !== b.height)
    return { size: [`${a.width}x${a.height}`, `${b.width}x${b.height}`] };
  return sampleDifference(a.data, b.data);
}

function changedFields(a, b, at = "") {
  if (Object.is(a, b)) return [];
  if (typeof a === "object" && typeof b === "object" && a && b)
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => changedFields(a[key], b[key], `${at}.${key}`));
  return [`${at.slice(1)}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`];
}

const done = new Set(
  fs.existsSync(results) ? fs.readFileSync(results, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line).key) : [],
);
fs.mkdirSync(path.dirname(path.resolve(results)), { recursive: true });
const [first, second] = await Promise.all([loadBuild(buildA), loadBuild(buildB)]);
const seeds = options.damage ? Array.from({ length: Number(options.seeds) }, (_, i) => i + 1) : [0];
for (const file of sources.flatMap(filesIn)) {
  for (const seed of seeds) {
    const key = [path.basename(file), options.quality, options.half ? "half" : "full", seed ? `${options.damage} ${seed}` : ""].join("|");
    if (done.has(key)) continue;
    done.add(key);
    const whole = new Uint8Array(fs.readFileSync(file));
    const bytes = seed ? damaged(whole, options.damage, seed) : whole;
    const a = await decode(first, bytes);
    const b = await decode(second, bytes);
    const row = {
      key,
      file: path.basename(file),
      camera: [a.meta ?? b.meta].map((m) => m && `${m.camera_make} ${m.camera_model}`)[0],
      size: (a.image ?? b.image) && `${(a.image ?? b.image).width}x${(a.image ?? b.image).height}`,
      errorA: a.error,
      errorB: b.error,
      image: differences(a.image, b.image),
      raw: differences(a.raw, b.raw),
      metadata: a.meta && b.meta ? changedFields(a.meta, b.meta) : undefined,
      msA: a.ms,
      msB: b.ms,
      heapMBA: a.heap && Math.round(a.heap / 2 ** 20),
      heapMBB: b.heap && Math.round(b.heap / 2 ** 20),
    };
    fs.appendFileSync(results, `${JSON.stringify(row)}\n`);
    console.log(key, a.error ?? "", b.error ?? "", JSON.stringify(row.image), `${a.ms.image} / ${b.ms.image} ms`, `${row.heapMBA} / ${row.heapMBB} MB`);
  }
}
