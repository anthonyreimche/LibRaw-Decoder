// Puts the LibRaw builds beside the bundle, each in a folder named by its version,
// so an update never meets another one in a cache, and with the licences.

import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const copy = (source, parent) => {
  const { libraw } = JSON.parse(readFileSync(`${root}${source}/build.json`, "utf8"));
  const target = `${root}dist/${parent}libraw-${libraw}`;
  cpSync(`${root}libraw`, target, { recursive: true });
  if (source !== "libraw") cpSync(`${root}${source}`, target, { recursive: true });
};

for (const name of readdirSync(`${root}dist`)) if (/^(libraw-|earlier$)/.test(name)) rmSync(`${root}dist/${name}`, { recursive: true });
copy("libraw", "");
for (const version of readdirSync(`${root}earlier`)) copy(`earlier/${version}`, "earlier/");
