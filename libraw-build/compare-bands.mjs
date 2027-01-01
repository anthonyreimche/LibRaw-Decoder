// Decodes X-Trans files whole and in bands, with Safelight's own band code, and
// says how far the two are apart.
//
//   node --no-liftoff compare-bands.mjs <build> <LibRaw Decoder>/src/bands.ts <file.raf>...

import fs from "node:fs";
import path from "node:path";
import { build as bundle } from "esbuild";
import { loadBuild, sampleDifference, settingsFor } from "./scripts/instance.mjs";

const [dir, bandsSource, ...files] = process.argv.slice(2);
const { outputFiles } = await bundle({ entryPoints: [bandsSource], bundle: true, format: "esm", write: false });
const { decodeInBands } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
const build = await loadBuild(dir);
const settings = { ...settingsFor(), userFlip: 0 };

const bandInstance = () => {
  const instance = build.start();
  const out = async (...call) => {
    const reply = await instance.call(...call);
    if (reply.error) throw new Error(reply.error);
    return reply.out;
  };
  return {
    open: (data, opened) => out("open", data, opened),
    metadata: () => out("metadata", true),
    imageData: () => out("imageData"),
    terminate: instance.terminate,
  };
};

for (const file of files) {
  const bytes = fs.readFileSync(file);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  const whole = build.start();
  await whole.call("open", new Uint8Array(buffer.slice(0)), settings);
  const decoded = await whole.call("imageData");
  await whole.terminate();
  const { width, height, data } = decoded.out;
  const from = performance.now();
  const banded = await decodeInBands(buffer, settings, { width, height }, 8, bandInstance, 240_000);
  const ms = Math.round(performance.now() - from);
  console.log(path.basename(file), `${width}x${height}`, `whole ${decoded.ms} ms, ${Math.round(decoded.heap / 2 ** 20)} MB`, banded ? `bands ${ms} ms` : "no bands", JSON.stringify(banded && sampleDifference(data, banded.pixels)));
}
