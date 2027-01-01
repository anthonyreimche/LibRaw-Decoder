// Safelight — founded and principally authored by Anthony Reimche.
// Copyright (C) 2026 Anthony Reimche. Licensed under the GNU GPL v3 with an
// attribution-preservation term (GPL v3 §7b) — see LICENSE. This notice must
// be preserved in derived versions.

// One LibRaw in a Worker of its own (libraw/worker.js), called one thing at a time.

/** LibRaw's settings for an open, by the wrapper's names. */
export type LibRawSettings = Record<string, unknown>;

export interface LibRaw {
  /** Once LibRaw is compiled and running; rejects when it can't be. */
  readonly loaded: Promise<void>;
  /** Reads the file's header. `data`'s buffer is handed to the Worker. */
  open(data: Uint8Array<ArrayBuffer>, settings: LibRawSettings): Promise<void>;
  /** The open file's details; undefined when LibRaw failed: its own errors reach
   *  here without a message. */
  metadata(): Promise<Record<string, unknown> | undefined>;
  /** Decodes the open file; undefined when LibRaw can't. */
  imageData(): Promise<unknown>;
  terminate(): void;
}

interface Reply {
  out?: unknown;
  error?: string;
}

const recordOf = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : undefined;

/** LibRaw in a new Worker from `url`. Throws when none can be made. */
export function startLibRaw(url: string): LibRaw {
  const worker = new Worker(url, { type: "module" });
  // The Worker answers in the order it was asked.
  const waiting: { resolve(out: unknown): void; reject(e: Error): void }[] = [];
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    const call = waiting.shift();
    if (data?.error) call?.reject(new Error(data.error));
    else call?.resolve(data?.out);
  };
  worker.onerror = (e) => {
    for (const call of waiting.splice(0)) call.reject(new Error(e.message || "LibRaw's worker failed"));
  };
  const call = (fn: string, args: unknown[], transfer: Transferable[] = []) =>
    new Promise<unknown>((resolve, reject) => {
      waiting.push({ resolve, reject });
      worker.postMessage({ fn, args }, transfer);
    });
  // Asked with no file open, this only waits for the module.
  const loaded = call("metadata", []).then(() => {});
  loaded.catch(() => {});
  return {
    loaded,
    open: async (data, settings) => {
      await call("open", [data, settings], [data.buffer]);
    },
    metadata: async () => recordOf(await call("metadata", [true])),
    imageData: () => call("imageData", []),
    terminate: () => worker.terminate(),
  };
}
