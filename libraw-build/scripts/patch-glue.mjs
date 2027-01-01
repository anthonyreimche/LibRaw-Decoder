// Changes to the glue code Emscripten writes. Each must match exactly once, so
// another Emscripten version stops the build instead of losing a change.

function replaceOnce(source, pattern, replacement, what) {
  const found = source.match(new RegExp(pattern, "g"))?.length ?? 0;
  if (found !== 1) throw new Error(`${what}: ${found} places in the glue code, expected 1`);
  return source.replace(pattern, replacement);
}

/** Spells the pthread worker's options out in its constructor: Vite only bundles a worker it can read them from. */
export function staticWorkerOptions(source) {
  return replaceOnce(
    source,
    /var workerOptions=([^]+?);worker=new Worker\(new URL\("([^"]+)",import\.meta\.url\),workerOptions\);/,
    'worker=new Worker(new URL("$2",import.meta.url),$1);',
    "pthread worker options",
  );
}

/** Notes on `self` that the computer refused a larger heap, which worker.js reports as out of memory (#531).
 *  A heap at the build's own 2 GiB limit returns before this and doesn't count: that is the file's size. */
export function markRefusedHeap(source) {
  return replaceOnce(
    source,
    /(_emscripten_resize_heap=requestedSize=>\{[^]*?\{return true\}\})return false\}/,
    "$1self.heapRefused=true;return false}",
    "refused heap",
  );
}
