function cn(e) {
	return !e || e < 4 ? 1 : Math.min(8, e - 2);
}
function $(e, t, n = .75) {
	return t > 0 && t < e && t > e * n ? t : e;
}
var n = (e) => e.every((e) => e !== null), r = (e) => typeof e == "number" && Number.isFinite(e) ? e : 0, i = (e) => typeof e == "object" && e ? e : {};
async function a(e, t, n, a, o, s) {
	let c = o.cropBottom - o.cropTop;
	await e.open(new Uint8Array(t.slice(0)), {
		...n,
		userFlip: 0,
		adjustMaximumThr: 0,
		...s === void 0 ? {} : { userSat: s },
		cropbox: [
			0,
			o.cropTop,
			a,
			c
		]
	});
	let l = i(await e.imageData()), u = l.data;
	if (!(u instanceof Uint16Array) || r(l.width) !== a || r(l.height) !== c) return null;
	let d = u.length / (a * c);
	if (d !== 3 && d !== 4) return null;
	let f = i(i(await e.metadata()).color_data);
	return {
		data: u,
		stride: d,
		maximum: r(f.maximum),
		dataMaximum: r(f.data_maximum)
	};
}
async function o(e, t, n, a) {
	if (await e.open(new Uint8Array(t.slice(0)), {
		...n,
		userFlip: 0,
		halfSize: !0,
		adjustMaximumThr: 0
	}), !await e.imageData()) return;
	let o = i(i(await e.metadata()).color_data), s = r(o.maximum), c = $(s, r(o.data_maximum), a);
	return c === s ? void 0 : c;
}
function s(e, t, n, r) {
	let i = e[0].stride;
	if (e.some((e) => e.stride !== i)) return null;
	let a = n * i, o = new Uint16Array(a * r);
	return t.forEach((t, n) => {
		let r = (t.keepStart - t.cropTop) * a;
		o.set(e[n].data.subarray(r, r + (t.keepEnd - t.keepStart) * a), t.keepStart * a);
	}), {
		pixels: o,
		width: n,
		height: r,
		bands: t.length
	};
}
async function c(e, t, r, i, c, l) {
	let u = function(e, t) {
		let n = Math.max(1, Math.min(t, Math.floor(e / 256))), r = Math.ceil(e / n / 6) * 6, i = [];
		for (let t = 0; t < e; t += r) {
			let n = Math.min(e, t + r);
			i.push({
				keepStart: t,
				keepEnd: n,
				cropTop: Math.max(0, Math.floor((t - 48) / 6) * 6),
				cropBottom: Math.min(e, n + 48)
			});
		}
		return i.every((e) => e.cropBottom - e.cropTop >= 512) ? i : function(e) {
			let t = [];
			for (let n = 0; n === 0 || e - n >= 512; n += 1488) {
				let r = n + 1488, i = e - r < 512;
				t.push({
					keepStart: n === 0 ? 0 : n + 48,
					keepEnd: i ? e : r + 48,
					cropTop: n,
					cropBottom: i ? e : Math.min(e, r + 3 + 512 + 48)
				});
			}
			return t;
		}(e);
	}(r.height, i);
	if (u.length < 2) return null;
	let d = [], f, p = new Promise((e, t) => {
		f = setTimeout(() => t(/* @__PURE__ */ Error(`the bands took over ${Math.round(l / 1e3)} s`)), l);
	});
	p.catch(() => {});
	let m = (n) => Promise.race([Promise.all(u.map((i, o) => a(d[o], e, t, r.width, i, n))), p]);
	try {
		for (let e of u) d.push(c());
		let i = typeof t.adjustMaximumThr == "number" ? t.adjustMaximumThr : .75, a = u.length < 4 ? await Promise.race([o(d[0], e, t, i), p]) : void 0, l = await m(a);
		if (!n(l)) return null;
		let f = l[0].maximum;
		if (f <= 0 || l.some((e) => e.maximum !== f)) return null;
		let h = $(f, Math.max(...l.map((e) => e.dataMaximum)), i);
		return a === void 0 && h !== f && (l = await m(h), !n(l)) ? null : s(l, u, r.width, r.height);
	} catch (e) {
		return console.warn("[libraw] band decode failed", e), null;
	} finally {
		clearTimeout(f);
		for (let e of d) e.terminate();
	}
}
// src/colour.ts
var l = {
	power: .45,
	toeSlope: 4.5
}, u = function(e) {
	let [t, n, r, i, a, o, s, c, l] = e, u = a * l - o * c, d = o * s - i * l, f = i * c - a * s, p = 1 / (t * u + n * d + r * f);
	return [
		u * p,
		(r * c - n * l) * p,
		(n * o - r * a) * p,
		d * p,
		(t * l - r * s) * p,
		(r * i - t * o) * p,
		f * p,
		(n * s - t * c) * p,
		(t * a - n * i) * p
	];
}([
	.43968015,
	.38295299,
	.17736686,
	.08978964,
	.81343316,
	.09677734,
	.01754827,
	.11156156,
	.87089017
]), 
// src/details.ts
d = (e) => typeof e == "number" && Number.isFinite(e) ? e : 0, f = (e) => typeof e == "object" && e ? e : {};
function p(e, t = !1) {
	let n = d(e.width), r = d(e.height);
	if (!(n > 0 && r > 0)) return;
	let i = n > r != d(e.raw_width) > d(e.raw_height);
	return t && i ? {
		width: r,
		height: n
	} : {
		width: n,
		height: r
	};
}
function m(e) {
	let t = f(e.color_data).cam_mul;
	if (!Array.isArray(t)) return {};
	let [n, r, i] = t;
	return d(n) > 0 && d(r) > 0 && d(i) > 0 ? { asShotMultipliers: [
		d(n),
		d(r),
		d(i)
	] } : {};
}
function h(e, t = null) {
	let n = t ?? function(e) {
		let { cam_mul: t, pre_mul: n } = f(e.color_data), r = (e) => Array.isArray(e) ? e.map(d).filter((e) => e > 0) : [], i = Array.isArray(t) && d(t[0]) > 0 && d(t[2]) > 0 ? r(t) : r(n);
		return i.length >= 2 ? i : void 0;
	}(e);
	return n ? Math.max(...n) / Math.min(...n) : 1;
}
var g = -999;
function _(e, t = !1) {
	let n = f(e.fuji), r = d(f(e.metadata_common).ExposureCalibrationShift) || d(n.ExpoMidPointShift);
	if (r && (t || r !== g)) return r;
	let i = d(n.DevelopmentDynamicRange), a = i === 200 || i === 400 ? i : d(n.AutoDynamicRange);
	return a === 200 || a === 400 ? -Math.log2(a / 100) : 0;
}
// src/raf.ts
var v = "FUJIFILMCCD-RAW", y = 28, b = 32, x = (e) => String.fromCharCode(...e), S = (e) => e.byteLength >= 15 && x(new Uint8Array(e, 0, 15)) === v, C = /^(?:FINEPIX\s+)?(?:X-PRO\d|X-E\d|X-T(?!100\b|200\b)\d+|X-H\d+S?|X-S\d+|X100(?:S|T|F|V|VI)|X70|XQ[12]|X-M[15]|X[23]0)\b/i, 
// src/srf.ts
w = "DSC-F828", T = 0x49492a00, E = 272, ee = 34665, D = 37500, O = 200896, k = 0, A = {
	red: 208,
	green: 209
}, j = 12, te = 3, ne = (() => {
	let e = [
		[
			.7924,
			-.191,
			-.0777
		],
		[
			-.8226,
			1.5459,
			.2998
		],
		[
			-.1517,
			.2199,
			.6818
		],
		[
			-.7242,
			1.1401,
			.3481
		]
	], t = [
		[
			.4124564,
			.3575761,
			.1804375
		],
		[
			.2126729,
			.7151522,
			.072175
		],
		[
			.0193339,
			.119192,
			.9503041
		]
	];
	return e.map((e) => [
		0,
		1,
		2
	].map((n) => e.reduce((e, r, i) => e + r * t[i][n], 0)));
})();
function M(e) {
	let t = function(e) {
		let t = e / 100, n = t <= 66, r = n ? 255 : 329.698727446 * (t - 60) ** -.1332047592, i = n ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -.0755148492, a = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307, o = (e) => {
			let t = Math.min(1, Math.max(8e-4, e / 255));
			return t <= .04045 ? t / 12.92 : ((t + .055) / 1.055) ** 2.4;
		};
		return [
			o(r),
			o(i),
			o(a)
		];
	}(e), [n, r, i, a] = ne.map((e) => e.reduce((e, n, r) => e + n * t[r], 0));
	return [
		r / n,
		1,
		r / i,
		r / a
	];
}
var re = 2e3, ie = 12e3;
function ae(e) {
	let [t, n] = [re, ie];
	for (let r = 0; r < 24; r++) {
		let r = (t + n) / 2;
		M(r)[0] < e ? t = r : n = r;
	}
	return M(t);
}
function N(e, t, n, r) {
	let i = /* @__PURE__ */ new Uint32Array(128);
	for (let e = 0; e < 4; e++) i[e] = r = Math.imul(r, 48828125) + 1;
	i[3] = i[3] << 1 | (i[0] ^ i[2]) >>> 31;
	for (let e = 4; e < 127; e++) i[e] = (i[e - 4] ^ i[e - 2]) << 1 | (i[e - 3] ^ i[e - 1]) >>> 31;
	for (let r = 0, a = 127; r < n; r++, a++) i[a & 127] = i[a + 1 & 127] ^ i[a + 65 & 127], e.setUint32(t + r * 4, e.getUint32(t + r * 4) ^ i[a & 127]);
}
function P(e, t) {
	let n = e.getUint16(t, !0), r = /* @__PURE__ */ new Map();
	for (let i = 0; i < n; i++) {
		let n = t + 2 + i * j, a = e.getUint16(n + 2, !0) === te;
		r.set(e.getUint16(n, !0), a ? e.getUint16(n + 8, !0) : e.getUint32(n + 8, !0));
	}
	return {
		values: r,
		next: e.getUint32(t + 2 + n * j, !0)
	};
}
function oe(e) {
	let t = new DataView(e);
	if (t.getUint32(0) !== T) return null;
	let n = P(t, t.getUint32(4, !0)).values, r = new Uint8Array(e, n.get(E) ?? e.byteLength, 8);
	if (String.fromCharCode(...r) !== w) return null;
	let i = P(t, n.get(ee) ?? e.byteLength).values.get(D);
	if (i === void 0 || i >= O) return null;
	let a = O - i, o = t.getUint32(O + t.getUint8(O) * 4), s = new DataView(e.slice(i, O)), c = P(s, 0).next - i;
	N(s, c, a - c >> 2, o);
	let { values: l, next: u } = P(s, c), d = u - i;
	N(s, d, a - d >> 2, l.get(k) ?? 0);
	let f = P(s, d).values, p = (f.get(A.red) ?? 0) / (f.get(A.green) ?? 0);
	return p > 0 && Number.isFinite(p) ? p : null;
}
// src/version.ts
var F = "0.22.1", se = `libraw-${F}`, I = "0.22.1+4", ce = `${F}+5`, le = [I], 
// src/decode.ts
L = class extends Error {
	constructor(e, t = {}) {
		super(e), Object.assign(this, t);
	}
}, ue = 65536, de = 1048576, R = (e) => 6e4 + e / 25e6 * 2e4, z = ({ width: e, height: t }) => Math.min(3e5, 6e4 + 2e3 * (e * t / 1e6)), B = 195e7, et = 16, tt = 6, V = ({ width: e, height: t }, n, r) => e * t * (r ? tt : et) + n, H = class extends Error {}, U = 5e3;
function W(e, t, n, r) {
	let i = Date.now(), a = n, o = !1, s = () => {}, c = new Promise((e, t) => {
		s = () => t(new H(`no answer within ${Math.round(a / 1e3)} s`));
	});
	c.catch(() => {});
	let l = setTimeout(s, a);
	return r.extendTime(a + U), {
		call: (e) => Promise.race([e, c]).catch((e) => {
			throw o = !0, e;
		}),
		extendTo(e) {
			e <= a || (a = e, r.extendTime(a + U), clearTimeout(l), l = setTimeout(s, Math.max(0, i + a - Date.now())));
		},
		elapsed: () => Date.now() - i,
		done(n) {
			clearTimeout(l), o ? e.discard(t) : e.release(t, n);
		}
	};
}
function G(e) {
	try {
		return e.acquire();
	} catch (e) {
		throw new L(`its worker didn't start: ${K(e)}`, {
			transient: !0,
			...q(e) ? { outOfMemory: !0 } : {}
		});
	}
}
var K = (e) => e instanceof Error ? e.message : String(e), q = (e) => /allocation failed|out of memory|could not be allocated|unable to deserialize cloned data/i.test(K(e)), nt = (e) => e instanceof RangeError || /\bOOM\b|bad_alloc|enlarge memory|Aborted\(/i.test(K(e)), J = {
	asTheFileSays: -1,
	none: 0
}, Y = [
	0,
	0,
	0,
	0
];
function rt(e, { readAs: t, orientation: n }) {
	let r = t === I;
	return {
		first: r,
		unturned: !r && n === 0,
		gains: r ? null : function(e) {
			try {
				let t = oe(e);
				return t === null ? null : ae(t);
			} catch {
				return null;
			}
		}(e)
	};
}
function it(e, t, { unturned: n, gains: r }) {
	return {
		outputBps: 16,
		useCameraWb: !r,
		userMul: r ?? Y,
		userFlip: n ? J.none : J.asTheFileSays,
		outputColor: 6,
		noAutoBright: !0,
		userQual: t && S(e) ? 2 : 3,
		highlight: 2,
		noAutoScale: !1,
		halfSize: !1
	};
}
var X = !1, at = {
	1: 0,
	3: 180,
	6: 90,
	8: 270
};
async function ot(e, t, n, r, { cores: i, start: a }) {
	let o = at[r ?? 1], s = cn(i());
	if (X || s < 2 || o === void 0) return null;
	X = !0;
	try {
		let r = o % 180 == 0 ? n : {
			width: n.height,
			height: n.width
		}, i = await c(e, t, r, s, a, z(n));
		return !i || i.width !== r.width || i.height !== r.height ? null : {
			banded: i,
			turn: o
		};
	} finally {
		X = !1;
	}
}
function st(e, t) {
	let n = typeof e == "object" && e ? e : {}, r = n.data !== void 0 && (d(n.width) > 0 || d(n.height) > 0), i = r ? n.data : e, a = p(t), o = r ? d(n.width) : a?.width ?? d(t.raw_width), s = r ? d(n.height) : a?.height ?? d(t.raw_height);
	if (!(i instanceof Uint8Array || i instanceof Uint16Array) || o < 2 || s < 2) throw new L("the image came without its size");
	for (let e of [
		4,
		3,
		1
	]) if (i.length >= o * s * e) return {
		data: i,
		width: o,
		height: s,
		channels: e,
		uncertain: !1
	};
	let c = d(t.raw_width) / d(t.raw_height);
	if (c > 0 && Number.isFinite(c)) for (let e of [
		4,
		3,
		1
	]) {
		let t = i.length / e, n = Math.round(Math.sqrt(t * c)), r = Math.floor(t / n);
		if (n > 2 && r > 2 && t - n * r < n) return {
			data: i,
			width: n,
			height: r,
			channels: e,
			uncertain: !0
		};
	}
	throw new L(`${i.length} samples don't make ${o}×${s}`);
}
async function ct(e, t) {
	let { pool: n } = t, r = await e.read(), i = r.byteLength;
	if (i < ue) throw new L(`the file is too small (${i} bytes)`);
	let a = rt(r, e), o = it(r, t.fujifilmFaster(), a), s = !e.background && cn(t.cores()) > 1 && function(e) {
		if (e.byteLength < 60 || !S(e)) return !1;
		let t = new Uint8Array(e, y, b), n = t.indexOf(0);
		return C.test(x(n === -1 ? t : t.subarray(0, n)).trim());
	}(r), c = G(n), f = W(n, c, R(i), e), g, v = !1, w = !1;
	try {
		await f.call(c.open(new Uint8Array(s ? r.slice(0) : r), o));
		let n = await f.call(c.metadata()) ?? {};
		(g = p(n, a.unturned)) && f.extendTo(z(g));
		let y = !!g && V(g, i, !1) > B, b = !e.fullSize && !!g && !!e.targetEdge && Math.floor(Math.max(g.width, g.height) / 2) >= e.targetEdge;
		if (y || b) {
			let t = await e.read().catch((e) => {
				if (y) throw new L(`the file couldn't be read again: ${K(e)}`, { transient: !0 });
				return null;
			});
			t && (v = !0, await f.call(c.open(new Uint8Array(t), {
				...o,
				halfSize: v
			})));
		}
		let x = s && !v && g ? await ot(r, o, g, a.unturned ? 1 : e.orientation, t) : null;
		s && !x && g && f.extendTo(f.elapsed() + z(g)), w = !!x;
		let S = x ? {
			data: x.banded.pixels,
			width: x.banded.width,
			height: x.banded.height
		} : await f.call(c.imageData());
		if (!S) throw new L("LibRaw gave no image");
		let { data: C, width: T, height: E, channels: ee, uncertain: D } = st(S, n), O = h(n, a.gains), k = _(n, a.first), A = _(n), j = v && !!g && 2 * T <= g.width + 2;
		return console.log(`[libraw] ${T}×${E}, ${C instanceof Uint16Array ? 16 : 8}-bit, ×${O.toFixed(2)} white point` + (k ? `, ${(-k).toFixed(2)} EV exposure bias` : "") + (j ? ", half size" : "") + (x ? `, ${x.banded.bands} bands` : "") + ` in ${(f.elapsed() / 1e3).toFixed(1)} s`), {
			kind: "samples",
			width: T,
			height: E,
			data: C,
			channels: ee,
			curve: l,
			matrix: u,
			gain: O * 2 ** -k,
			oriented: !0,
			...x?.turn ? { turn: x.turn } : {},
			checkColour: !(d(n.is_foveon) > 0),
			...D ? { uncertain: D } : {},
			...m(n),
			...A ? { rawExposureBias: A } : {},
			...j && g ? {
				sourceWidth: g.width,
				sourceHeight: g.height
			} : {},
			...j && y ? { sizeLimited: !0 } : {}
		};
	} catch (e) {
		throw lt(e, g, v && !!g && V(g, i, !1) > B);
	} finally {
		f.done(w ? i : g && V(g, i, v));
	}
}
function lt(e, t, n) {
	return e instanceof L ? e : e instanceof H ? new L(e.message, { timedOut: !0 }) : q(e) ? new L(K(e), { outOfMemory: !0 }) : n && t && nt(e) ? new L(`too large to decode (${t.width}×${t.height}): ${K(e)}`, { tooLarge: !0 }) : new L(K(e), { transient: !0 });
}
var ut = {
	useCameraWb: !0,
	userMul: Y,
	userFlip: J.asTheFileSays,
	halfSize: !1
};
async function dt(e, { pool: t }) {
	let n = await e.read();
	if (n.byteLength < de) return null;
	let r = G(t), i = W(t, r, R(n.byteLength), e);
	try {
		await i.call(r.open(new Uint8Array(n), ut));
		let t = await i.call(r.metadata());
		if (!t) return null;
		let a = _(t);
		return {
			...p(t, e.orientation === 0),
			...m(t),
			...a ? { rawExposureBias: a } : {}
		};
	} finally {
		i.done();
	}
}
// src/libraw.ts
var en = (e) => typeof e == "object" && e ? e : void 0, tn = 64e7, nn = 3e4, 
// src/index.ts
rn = "libraw", an = /* @__PURE__ */ ".nef,.cr2,.cr3,.arw,.arq,.dng,.orf,.raf,.pef,.srw,.rw2,.iiq,.3fr,.nrw,.kdc,.mos,.mrw,.erf,.sr2,.x3f,.srf,.dcr,.rwl,.fff,.gpr,.mef,.crw,.raw,.mdc".split(","), Z = "fujifilmRawDecode", on = [{
	key: Z,
	label: "Fujifilm RAW decoding",
	type: "select",
	default: "best",
	options: [{
		value: "best",
		label: "Best"
	}, {
		value: "faster",
		label: "Faster"
	}],
	hint: "How Fujifilm RAW files are decoded. Best gives X-Trans photos their finest detail. Faster opens and exports them in about half the time, with a small loss of fine detail that is rarely visible. Applies to photos decoded from now on; a photo already in the develop cache keeps its decode."
}];
function sn(e) {
	return {
		id: rn,
		label: `LibRaw ${F}`,
		version: ce,
		extensions: an,
		concurrency: 3,
		runsToEnd: !0,
		readsAs: le,
		decode: (t, n) => ct(n, e),
		readInfo: (t, n) => dt(n, e),
		warm: () => e.pool.warm()
	};
}
var Q = null;
function e(e) {
	let t = () => function(e) {
		let t = new Worker(e, { type: "module" }), n = null;
		t.onmessage = ({ data: e }) => {
			let t = n;
			n = null, e?.error ? t?.reject(Error(e.error)) : t?.resolve(e?.out);
		}, t.onerror = (e) => {
			let t = n;
			n = null, t?.reject(Error(e.message || "LibRaw's worker failed"));
		};
		let r = (e, r, i = []) => new Promise((a, o) => {
			n = {
				resolve: a,
				reject: o
			}, t.postMessage({
				fn: e,
				args: r
			}, i);
		});
		return {
			open: async (e, t) => {
				await r("open", [e, t], [e.buffer]);
			},
			metadata: async () => en(await r("metadata", [!0])),
			imageData: () => r("imageData", []),
			terminate: () => t.terminate()
		};
	}(e.assetUrl(`dist/${se}/worker.js`)), n = function(e) {
		let t = /* @__PURE__ */ new Set(), n = [], r = /* @__PURE__ */ new Set(), i, a = !1, o = () => {
			let n = e();
			return t.add(n), n;
		}, s = (e) => {
			t.delete(e), r.delete(e), e.terminate();
		}, c = () => {
			if (i = void 0, n.length === t.size) for (let e of [...r]) {
				n.splice(n.indexOf(e), 1);
				try {
					n.push(o());
				} catch (e) {
					console.warn("[libraw] an instance couldn't be replaced", e);
				}
				s(e);
			}
		};
		return {
			warm() {
				try {
					for (; t.size < 3;) n.push(o());
				} catch (e) {
					console.warn("[libraw] an instance couldn't be started", e);
				}
			},
			acquire() {
				return clearTimeout(i), i = void 0, n.pop() ?? o();
			},
			release(e, o = 0) {
				!a && t.has(e) && (o > tn && r.add(e), n.push(e), r.size > 0 && n.length === t.size && (i ??= setTimeout(c, nn)));
			},
			discard: s,
			dispose() {
				a = !0, clearTimeout(i);
				for (let e of [...t]) s(e);
				n.length = 0;
			}
		};
	}(t);
	Q = () => n.dispose(), e.registerSettings({
		title: "LibRaw Decoder",
		fields: on,
		keywords: [
			"RAW",
			"decoder",
			"Fujifilm",
			"X-Trans",
			"LibRaw"
		]
	}), e.library.registerDecoder(sn({
		pool: n,
		start: t,
		fujifilmFaster: () => e.settings.get(Z, "best") === "faster",
		cores: () => globalThis.navigator?.hardwareConcurrency
	}));
}
function t() {
	Q?.(), Q = null;
}
export { rn as DECODER_ID, an as EXTENSIONS, Z as FUJIFILM_SETTING, e as activate, t as deactivate, sn as libRawDecoder };

//# sourceMappingURL=index.js.map