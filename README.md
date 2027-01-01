# LibRaw Decoder

The part of Safelight that opens RAW photos. It reads them with [LibRaw](https://www.libraw.org/) 0.22.1, in the background and on several of the computer's cores.

It comes with Safelight 3.4.0 and later, so there is nothing to install to open your photos. Installing it from the open source extension library lets you choose the version:

- **Go back.** If an update gives you trouble, open this extension's page in Safelight's Extensions window, choose an earlier version and install it. Safelight stays on it until you change it.
- **Go forward.** A newer LibRaw can open newer cameras before the next Safelight does.
- **Undo.** Uninstall it and the version that comes with Safelight is used again.

Which cameras it opens is on Safelight's [supported cameras](https://github.com/anthonyreimche/SafeLight/blob/main/docs/user/supported-cameras.md) page.

## Versions and your edits

| Version | LibRaw |
| --- | --- |
| 1.0.2 | 0.22.1. Older RAWs read better: a Sony DSC-F828's in its own white balance, a Fujifilm's that names no exposure shift (such as the FinePix S9600) in full instead of the camera's preview, and one whose file leaves its turn unsaid the right way up |
| 1.0.1 | 0.22.1. 16-megapixel Fujifilm X-Trans photos (X-Pro1, X-E1, X-E2, X-M1, X100S, X100T, X-T1, X-T10) open faster |
| 1.0.0 | 0.22.1, exactly as Safelight 3.3 and earlier read RAWs |

A new version can read some cameras a little differently. A photo you edited keeps the version it was edited on, and its look, until you choose **Update processing**; photos without edits use the version you have. After going back to an earlier version, a photo edited on a newer one may look a little different. Your edits themselves are never touched. Safelight keeps the decodes of each version apart.

## Options

**Preferences ▸ LibRaw Decoder ▸ Fujifilm RAW decoding**: Best gives X-Trans photos their finest detail. Faster opens and exports them in about half the time, with a small loss of fine detail that is rarely visible.

## Using another decoder

Decoders from other extensions can be put before this one, for each format, in **Preferences ▸ File formats**.

## Development

`npm run check` typechecks, builds and runs the tests. `libraw/` holds LibRaw's build with its licences (`NOTICE.md`, `PATCHES.md`); `src/version.ts` names its version and what Safelight files its decodes under.

## Licence

This extension is licensed under the GNU GPL v3 with an attribution term (`LICENSE`). LibRaw is used under the LGPL 2.1; see `libraw/NOTICE.md`.
