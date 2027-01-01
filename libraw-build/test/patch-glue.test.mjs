import assert from "node:assert/strict";
import { test } from "node:test";
import { markRefusedHeap, staticWorkerOptions } from "../scripts/patch-glue.mjs";

const RESIZE =
  "var _emscripten_resize_heap=requestedSize=>{var oldSize=HEAPU8.length;requestedSize>>>=0;if(requestedSize<=oldSize){return false}" +
  "var maxHeapSize=getHeapMax();if(requestedSize>maxHeapSize){return false}for(;;){if(growMemory(newSize)){return true}}return false};var next=()=>{return false}";

test("only the heap the computer refuses is marked", () => {
  const patched = markRefusedHeap(RESIZE);
  assert.equal(patched.match(/heapRefused/g).length, 1);
  assert.match(patched, /return true\}\}self\.heapRefused=true;return false\};var next=\(\)=>\{return false\}$/);
});

test("the worker options move into the constructor", () => {
  const source = 'var workerOptions={type:"module",name:"em-pthread"};worker=new Worker(new URL("libraw.js",import.meta.url),workerOptions);';
  assert.equal(staticWorkerOptions(source), 'worker=new Worker(new URL("libraw.js",import.meta.url),{type:"module",name:"em-pthread"});');
});

test("glue code that changed shape stops the build", () => {
  assert.throws(() => markRefusedHeap("var _emscripten_resize_heap=()=>abort()"), /refused heap: 0 places/);
  assert.throws(() => staticWorkerOptions("worker=new Worker(url)"), /pthread worker options: 0 places/);
});
