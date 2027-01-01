import LibRawModule from './libraw.js';

let ready;
let LibRawClass;
let raw;

async function initLibRaw() {
	ready = (async () => {
		const module = await LibRawModule();
		LibRawClass = module.LibRaw;
		raw = new LibRawClass();
	})();
}

initLibRaw();

function isTypedArray(obj) {
	return ArrayBuffer.isView(obj) && !(obj instanceof DataView);
}

self.onmessage = async (event) => {
	const {fn, args} = event.data;
	try {
		await ready;
		// Set by the glue code when the computer refuses a larger heap (scripts/patch-glue.mjs).
		self.heapRefused = false;
		const out = raw[fn](...args);
		if (self.heapRefused && !out) throw new Error();
		const transferList = [];
		for (const key in out) {
			const value = out[key];
			if (isTypedArray(value))
				transferList.push(value.buffer);
		}
		self.postMessage({out}, transferList);
	} catch (err) {
		self.postMessage({error: self.heapRefused ? 'out of memory' : err.message});
	}
};
