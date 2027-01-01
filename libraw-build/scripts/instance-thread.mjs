// Runs one build's worker.js in a Node thread as a browser would, passing on
// its messages. instance.mjs starts it.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

const { build, module } = workerData;

let memory;
const { Memory } = WebAssembly;
WebAssembly.Memory = function (...args) {
  memory = new Memory(...args);
  return memory;
};
WebAssembly.Memory.prototype = Memory.prototype;
WebAssembly.instantiateStreaming = async (_, imports) => ({ module, instance: await WebAssembly.instantiate(module, imports) });
const scope = {
  onmessage: null,
  name: "",
  location: { href: "http://localhost/worker.js" },
  postMessage: (reply, transfer) => parentPort.postMessage({ ...reply, heap: memory?.buffer.byteLength }, transfer),
};
globalThis.self = scope;
globalThis.location = scope.location;
globalThis.WorkerGlobalScope = class {};
globalThis.fetch = async () => new Response(null);

await import(pathToFileURL(path.join(build, "worker.js")).href);
parentPort.on("message", (data) => scope.onmessage({ data }));
