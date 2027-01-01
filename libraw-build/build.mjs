// Builds LibRaw for the browser. Everything it uses is pinned in versions.json,
// checked by checksum and kept in .cache/; nothing is installed on the system.
//
//   node build.mjs --libraw 0.22.3 [--x3f] [--jobs 6] [--out out/0.22.3]
//
// Needs Node 20+, Python 3.8+ and tar (Windows' own does for the zip).

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build as bundle } from "esbuild";
import { markRefusedHeap, staticWorkerOptions } from "./scripts/patch-glue.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(ROOT, ".cache");
const WRAPPER = path.join(ROOT, "wrapper");
const versions = JSON.parse(fs.readFileSync(path.join(ROOT, "versions.json"), "utf8"));

const { values: options } = parseArgs({
  options: {
    libraw: { type: "string" },
    x3f: { type: "boolean", default: false },
    jobs: { type: "string", default: "6" },
    out: { type: "string" },
  },
});
const release = versions.libraw[options.libraw];
if (!release) {
  console.error(`--libraw must be one of: ${Object.keys(versions.libraw).join(", ")}`);
  process.exit(2);
}
const variant = options.libraw + (options.x3f ? "-x3f" : "");
const OUT = path.resolve(options.out ?? path.join(ROOT, "out", variant));
const OBJ = path.join(CACHE, "obj", variant);

const sha256 = async (file) => {
  const hash = createHash("sha256");
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest("hex");
};

async function download(name, { url, sha256: expected }) {
  const file = path.join(CACHE, "downloads", name);
  if (!fs.existsSync(file)) {
    console.log(`Downloading ${url}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(`${file}.part`));
    fs.renameSync(`${file}.part`, file);
  }
  const actual = await sha256(file);
  if (actual !== expected) throw new Error(`${file} has checksum ${actual}, expected ${expected}`);
  return file;
}

// Unpacks beside the target and renames, so a folder that is there is whole.
function unpack(archive, target) {
  if (fs.existsSync(target)) return target;
  console.log(`Unpacking ${path.basename(archive)}`);
  const partial = `${target}.part`;
  fs.rmSync(partial, { recursive: true, force: true });
  fs.mkdirSync(partial, { recursive: true });
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
  const { status } = spawnSync(tar, ["-xf", archive, "-C", partial], { stdio: "inherit" });
  if (status !== 0) throw new Error(`${archive} didn't unpack`);
  fs.renameSync(partial, target);
  return target;
}

async function toolchain() {
  const { version, archives } = versions.emscripten;
  const platform = `${process.platform}-${process.arch}`;
  const archive = archives[platform];
  if (!archive) throw new Error(`no Emscripten archive is pinned for ${platform}`);
  const extension = archive.url.endsWith(".zip") ? "zip" : "tar.xz";
  const file = await download(`emscripten-${version}-${platform}.${extension}`, archive);
  const install = path.join(fs.realpathSync(unpack(file, path.join(CACHE, "toolchain", `emscripten-${version}`))), "install");
  const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  const config = path.join(CACHE, "toolchain", "config.py");
  fs.writeFileSync(
    config,
    [
      `LLVM_ROOT = ${JSON.stringify(path.join(install, "bin"))}`,
      `BINARYEN_ROOT = ${JSON.stringify(install)}`,
      `NODE_JS = [${JSON.stringify(process.execPath)}]`,
    ].join("\n"),
  );
  const env = { ...process.env, EM_CONFIG: config, EMCC_SKIP_SANITY_CHECK: "1" };
  for (const name of ["CFLAGS", "CXXFLAGS", "CPPFLAGS", "LDFLAGS", "EMCC_CFLAGS"]) delete env[name];
  return {
    headers: path.join(install, "emscripten", "cache", "sysroot") + `/include${path.sep}emscripten/`,
    run: (tool, args, cwd) =>
      new Promise((resolve, reject) => {
        const child = spawn(python, ["-E", path.join(install, "emscripten", `${tool}.py`), ...args], {
          cwd,
          env,
          stdio: ["ignore", "inherit", "inherit"],
        });
        child.on("error", reject);
        child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${tool} ${args.at(-1)} failed (${code})`))));
      }),
  };
}

async function inParallel(tasks, jobs) {
  const queue = [...tasks];
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      for (let task = queue.shift(); task; task = queue.shift()) await task();
    }),
  );
}

// The sources LibRaw's own build compiles, from its Makefile.am.
function librawSources(source) {
  const makefile = fs.readFileSync(path.join(source, "Makefile.am"), "utf8").replace(/\\\r?\n/g, " ");
  const list = /^lib_libraw_a_SOURCES\s*=(.*)$/m.exec(makefile)?.[1].match(/src\/\S+?\.cpp/g);
  if (!list?.length) throw new Error("no source list in LibRaw's Makefile.am");
  return list;
}

async function library(em, name, { source, files, compiler, flags }) {
  const dir = path.join(OBJ, name);
  const objects = files.map((file) => path.join(dir, `${file.replace(/[\\/]/g, "_")}.o`));
  fs.mkdirSync(dir, { recursive: true });
  console.log(`Compiling ${name} (${files.length} files)`);
  await inParallel(
    files.map((file, i) => () => em.run(compiler, [...flags, "-c", "-o", objects[i], file], source)),
    Number(options.jobs),
  );
  const archive = path.join(OBJ, `${name}.a`);
  fs.rmSync(archive, { force: true });
  await em.run("emar", ["rcs", archive, ...objects.map((object) => path.relative(source, object))], source);
  return archive;
}

const em = await toolchain();
const lcmsArchive = await download(`lcms2-${versions.lcms2.version}.tar.gz`, versions.lcms2);
const librawArchive = await download(`LibRaw-${options.libraw}.tar.gz`, release);
const lcms = path.join(unpack(lcmsArchive, path.join(CACHE, "src", `lcms2-${versions.lcms2.version}`)), `lcms2-${versions.lcms2.version}`);
const libraw = path.join(unpack(librawArchive, path.join(CACHE, "src", `LibRaw-${options.libraw}`)), `LibRaw-${options.libraw}`);
fs.rmSync(OBJ, { recursive: true, force: true });
fs.mkdirSync(OBJ, { recursive: true });

// Built once, before the parallel jobs would each start on it.
await em.run("embuilder", ["build", "libjpeg"], ROOT);

// The options below are those of the build Safelight has shipped since
// (LibRaw-Wasm 1.3.1, compileLibraw.sh), as its configure scripts settled them.
const lcmsLibrary = await library(em, "lcms2", {
  source: lcms,
  files: fs.readdirSync(path.join(lcms, "src")).filter((file) => file.endsWith(".c")).sort().map((file) => `src/${file}`),
  compiler: "emcc",
  flags: [
    "-O2", "-fvisibility=hidden", "-pthread", "-Iinclude", "-Isrc",
    "-DHAVE_FUNC_ATTRIBUTE_VISIBILITY=1", "-DHAVE_GMTIME_R=1", "-DHasTHREADS=1", "-DCMS_DONT_USE_SSE2=1",
  ],
});
const librawLibrary = await library(em, "libraw", {
  source: libraw,
  files: librawSources(libraw),
  compiler: "em++",
  flags: [
    "-O3", "-flto", "-ffast-math", "-msimd128", "-w", "-I.", `-I${path.join(lcms, "include")}`,
    "-DNDEBUG", "-DUSE_LCMS2", "-DUSE_JPEG", "-DUSE_JPEG8", "-sUSE_LIBJPEG=1",
    ...(options.x3f ? ["-DUSE_X3FTOOLS"] : []),
  ],
});

console.log("Linking");
const linked = path.join(OBJ, "linked");
fs.mkdirSync(linked);
await em.run(
  "em++",
  [
    "--bind", `-I${libraw}`, "-O3", "-flto", "-pthread", "-msimd128",
    "-sUSE_LIBJPEG=1", "-sMODULARIZE=1", "-sEXPORT_ES6=1", "-sDISABLE_EXCEPTION_CATCHING=0",
    "-sALLOW_MEMORY_GROWTH=1", "-sINITIAL_MEMORY=256MB", "-sENVIRONMENT=web,worker",
    // An assert in Emscripten's val.h names its file: keeps this computer's folders out.
    `-fmacro-prefix-map=${em.headers}=emscripten/`,
    "libraw_wrapper.cpp", lcmsLibrary, librawLibrary,
    "-o", path.join(linked, "libraw.js"),
  ],
  WRAPPER,
);

if (fs.readFileSync(path.join(linked, "libraw.wasm")).includes(path.basename(ROOT))) throw new Error("libraw.wasm names a folder of this computer");
const glue = path.join(linked, "libraw.js");
fs.writeFileSync(glue, markRefusedHeap(staticWorkerOptions(fs.readFileSync(glue, "utf8"))));
for (const file of ["index.js", "worker.js"]) fs.copyFileSync(path.join(WRAPPER, file), path.join(linked, file));

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
await bundle({
  entryPoints: ["index.js", "worker.js", "libraw.js"].map((file) => path.join(linked, file)),
  outdir: OUT,
  bundle: true,
  minify: true,
  format: "esm",
});
fs.copyFileSync(path.join(linked, "libraw.wasm"), path.join(OUT, "libraw.wasm"));
fs.copyFileSync(path.join(WRAPPER, "index.d.ts"), path.join(OUT, "index.d.ts"));

const outputs = {};
for (const file of fs.readdirSync(OUT).sort()) outputs[file] = await sha256(path.join(OUT, file));
fs.writeFileSync(
  path.join(OUT, "build-info.json"),
  `${JSON.stringify(
    {
      libraw: { version: options.libraw, ...release, x3f: options.x3f },
      lcms2: versions.lcms2,
      emscripten: { version: versions.emscripten.version, release: versions.emscripten.release },
      files: outputs,
    },
    null,
    2,
  )}\n`,
);
console.log(`Done: ${OUT}`);
