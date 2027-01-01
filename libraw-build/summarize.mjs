// Sums up compare.mjs' results: node summarize.mjs <results.ndjson>
import fs from "node:fs";

const rows = fs.readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const sum = (values) => values.reduce((a, b) => a + (b ?? 0), 0);
const same = rows.filter((r) => r.image.same && r.raw.same && !r.metadata?.length && r.errorA === r.errorB);
const both = rows.filter((r) => r.image.same || r.image.share !== undefined).filter((r) => !r.errorA && !r.errorB);
console.log(`${rows.length} files, ${same.length} the same in pixels, mosaic, metadata and errors; ${rows.filter((r) => r.errorA && r.errorB).length} open in neither`);
console.log(`decoding, all files: ${sum(both.map((r) => r.msA.image))} ms -> ${sum(both.map((r) => r.msB.image))} ms`);
console.log(`heap, all files: ${sum(both.map((r) => r.heapMBA))} MB -> ${sum(both.map((r) => r.heapMBB))} MB`);
for (const r of rows.filter((r) => !same.includes(r))) {
  const share = r.image.share === undefined ? JSON.stringify(r.image) : `${(r.image.share * 100).toFixed(3)} % of samples, mean ${r.image.meanOfChanged.toFixed(1)}, max ${r.image.max}`;
  const mosaic = r.raw.same ? "mosaic same" : `mosaic ${JSON.stringify(r.raw)}`;
  console.log(`- ${r.key} (${r.camera}, ${r.size}): ${share}; ${mosaic}; ${r.errorA ?? "ok"} -> ${r.errorB ?? "ok"}; ${r.msA.image} -> ${r.msB.image} ms; ${r.heapMBA} -> ${r.heapMBB} MB; ${(r.metadata ?? []).slice(0, 4).join("; ")}`);
}
