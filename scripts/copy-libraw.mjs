// Puts LibRaw's build beside the bundle, in a folder named by its version, so an
// update never meets the earlier one in a cache.

import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { libraw } = JSON.parse(readFileSync(`${root}libraw/build.json`, "utf8"));
for (const name of readdirSync(`${root}dist`)) if (name.startsWith("libraw-")) rmSync(`${root}dist/${name}`, { recursive: true });
cpSync(`${root}libraw`, `${root}dist/libraw-${libraw}`, { recursive: true });
