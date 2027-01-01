// Writes a small PNG of each file as a build decodes it (white balance as shot,
// plain sRGB), with the camera's own preview saved beside it when it is a JPEG.
//
//   node look.mjs <build> <output folder> <file>...

import fs from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { loadBuild, settingsFor } from "./scripts/instance.mjs";

const EDGE = 640;
const [dir, out, ...files] = process.argv.slice(2);
const build = await loadBuild(dir);
fs.mkdirSync(out, { recursive: true });

function png({ data, width, height, channels }) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / EDGE));
  const w = Math.floor(width / step);
  const h = Math.floor(height / step);
  const rows = Buffer.alloc(h * (1 + 3 * w));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) sum += data[((y * step + j) * width + x * step + i) * channels + c];
        rows[y * (1 + 3 * w) + 1 + 3 * x + c] = Math.round(sum / (step * step * 257));
      }
  const chunk = (type, body) => {
    const block = Buffer.concat([Buffer.from(type), body]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc32(block));
    return Buffer.concat([length, block, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

for (const file of files) {
  const instance = build.start();
  const opened = await instance.call("open", new Uint8Array(fs.readFileSync(file)), { ...settingsFor(), outputColor: 1 });
  const meta = (await instance.call("metadata", true)).out;
  const thumb = (await instance.call("thumbnailData")).out;
  const image = await instance.call("imageData");
  await instance.terminate();
  const name = path.join(out, path.parse(file).name);
  if (thumb?.format === "jpeg") fs.writeFileSync(`${name}.camera.jpg`, thumb.data);
  const stats = [0, 1, 2].map((c) => {
    if (!image.out) return undefined;
    let sum = 0;
    let clipped = 0;
    const { data, colors } = image.out;
    for (let i = c; i < data.length; i += colors) {
      sum += data[i];
      if (data[i] === 65535 || data[i] === 0) clipped++;
    }
    const n = data.length / colors;
    return `${Math.round(sum / n)} (${((100 * clipped) / n).toFixed(1)} % at an end)`;
  });
  if (image.out) fs.writeFileSync(`${name}.png`, png({ ...image.out, channels: image.out.colors }));
  console.log(
    path.basename(file), `${meta?.camera_make} ${meta?.camera_model}`, opened.error ?? "", image.error ?? "",
    image.out && `${image.out.width}x${image.out.height}`, `${image.ms} ms`, `${Math.round(image.heap / 2 ** 20)} MB`, "mean", stats.join(", "),
    "cam_mul", JSON.stringify(meta?.color_data?.cam_mul), "maximum", meta?.color_data?.maximum, "thumb", thumb?.format, thumb && `${thumb.width}x${thumb.height}`,
  );
}
