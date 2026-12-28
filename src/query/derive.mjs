// Derived columns: a new column computed from one existing column by a named function (no user code is run).
// Date text is read the way the import stores it: 2002-12-11T03:00:00.000 (or a space instead of T). Result: Float64Array (NaN = empty/unreadable) or Array<string>.
const D = (s, i) => s.charCodeAt(i) - 48;
const two = (s, i) => { const a = D(s, i), b = D(s, i + 1); return (a >= 0 && a <= 9 && b >= 0 && b <= 9) ? a * 10 + b : NaN; };
const NUM_FNS = {
  year: (s) => { const a = two(s, 0), b = two(s, 2); return a === a && b === b && s.length >= 4 ? a * 100 + b : NaN; },
  month: (s) => (s.length >= 7 ? two(s, 5) : NaN),
  day: (s) => (s.length >= 10 ? two(s, 8) : NaN),
  hour: (s) => (s.length >= 13 ? two(s, 11) : NaN),
  minute: (s) => (s.length >= 16 ? two(s, 14) : NaN),
  length: (s) => s.length,
};
const TEXT_FNS = { upper: (s) => s.toUpperCase(), lower: (s) => s.toLowerCase(), trim: (s) => s.trim(), first: (s) => (s ? String.fromCodePoint(s.codePointAt(0)) : '') };
export const DERIVE_FUNCTIONS = [...Object.keys(NUM_FNS), ...Object.keys(TEXT_FNS)];
const VALUE_CONVERT = /^(number|latitude|longitude):(\d{1,2})$/;
export const isNumberDerive = (fn) => fn in NUM_FNS || VALUE_CONVERT.test(fn);
export function derive(src, n, fn) {
  const convert = VALUE_CONVERT.exec(fn);
  if (convert) {
    const kind = convert[1], decimals = +convert[2]; if (decimals > 10) throw new Error('Working precision must be between 0 and 10 decimal places.');
    const scale = 10 ** decimals, limit = kind === 'latitude' ? 90 : kind === 'longitude' ? 180 : Infinity, out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const raw = src[i]; if (raw == null || raw === '') { out[i] = NaN; continue; }
      const text = typeof raw === 'string' ? raw.trim() : String(raw);
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) { out[i] = NaN; continue; }
      const value = Number(text);
      if (!Number.isFinite(value) || value < -limit || value > limit) { out[i] = NaN; continue; }
      const scaled = value * scale, rounded = Number.isFinite(scaled) ? Math.round(scaled) / scale : value;
      out[i] = Number(rounded.toFixed(decimals));
    }
    return out;
  }
  if (fn in NUM_FNS) {
    const f = NUM_FNS[fn], out = new Float64Array(n);
    for (let i = 0; i < n; i++) { const s = src[i]; out[i] = typeof s === 'string' ? f(s) : NaN; }
    return out;
  }
  if (fn in TEXT_FNS) { const f = TEXT_FNS[fn], out = new Array(n); for (let i = 0; i < n; i++) { const s = src[i]; out[i] = typeof s === 'string' ? f(s) : ''; } return out; }
  throw new Error('Unknown function: ' + fn);
}
