# LibRaw for the browser

Builds [LibRaw](https://www.libraw.org) as WebAssembly for this extension: the `libraw.js`, `libraw.wasm` and `worker.js` in `../libraw/`. They have the interface of [LibRaw-Wasm](https://github.com/ybouane/LibRaw-Wasm) 1.3.1, the build in `../earlier/0.22.1/`. Run everything here from this folder.

## Build

```
npm ci
node build.mjs --libraw 0.22.3
```

The files land in `out/0.22.3/`: the three the extension takes, `index.js` and `index.d.ts` for use without it, and `build-info.json` with the versions and checksums.

It needs Node 20 or later, Python 3.8 or later and `tar`. Everything else is downloaded into `.cache/` and stays there: the Emscripten compiler (about 0.5 GB to download), LibRaw, Little CMS and Emscripten's own copy of libjpeg. `versions.json` pins each version and its checksum, and a file that doesn't match stops the build. On GitHub, the *Build LibRaw* workflow does the same on Linux.

Building twice on one system gives the same `libraw.wasm`, byte for byte. Windows and Linux give two different files that decode to the same pixels, so publish the one you compared.

| Option | |
|---|---|
| `--libraw` | The release to build; one from `versions.json` |
| `--x3f` | Read Sigma X3F files; off in what Safelight ships, see below |
| `--jobs` | Files compiled at once (6) |
| `--out` | Another output folder |

## A new LibRaw release

1. Add its address on libraw.org and its SHA-256 to `versions.json`. Compare the archive with the release's tag on GitHub.
2. Build it, and compare it with the build in use:

   ```
   node --no-liftoff compare.mjs out/0.22.3 out/0.23.0 results.ndjson <folder of RAW files>
   ```

3. Read what differs and why in LibRaw's `Changelog.txt`. Photos people have already edited take on those differences.
4. Damaged files: `--damage header`, `--damage body` and `--damage truncated`, with `--seeds 3`. Neither build may hang.

Keep Emscripten where it is while LibRaw changes, so that a difference comes from one of the two only.

## Sigma X3F

`--x3f` compiles LibRaw's X3F part in. Its licence (BSD, three clauses) goes with the GPL, and it adds 25 kB. It stays off because of the colours: LibRaw takes neither the camera's white balance nor its corrections from an X3F file (`cam_mul` is 0, 1, 0, 0), so yellows turn brown, blues turn teal, and the Merrill cameras come out about two stops dark with a green edge. The camera's preview, which Safelight shows instead, is right. `look.mjs` writes both side by side for a new release:

```
node look.mjs out/0.23.0-x3f results/look <file.x3f>...
```

## What is in here

| | |
|---|---|
| `build.mjs` | Downloads, compiles, links and bundles |
| `versions.json` | Pinned versions and checksums |
| `wrapper/` | The code between LibRaw and JavaScript, from LibRaw-Wasm at `dfcc4dd` (1.3.1), with the two changes below |
| `scripts/patch-glue.mjs` | Changes to the code Emscripten writes |
| `compare.mjs`, `summarize.mjs` | Decode files with two builds and report what differs |
| `compare-bands.mjs` | Checks Safelight's X-Trans decode in bands against a whole one |
| `look.mjs` | Writes small pictures of decoded files |

Two changes to LibRaw-Wasm: a failed call rejects instead of never settling (`index.js`), and a call that ran out of memory says so (`worker.js`, `patch-glue.mjs`).

## Licences

See `../libraw/NOTICE.md`, which goes with the built files.
