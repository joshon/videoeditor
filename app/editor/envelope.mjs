// Volume curves. Shared by the editor (engine.js: drawing, editing, playback)
// and the server (server.js: export), so what you hear is what you export.
//
//   clip.env = [{ t, db, i?: [dt, ddb], o?: [dt, ddb] }, …]   sorted by t
//
// t is media time (seconds into the clip's source file), so trimming or
// splitting a clip never slides its curve against the sound. db is the level at
// that point. i / o are the Bezier handles into and out of the point, as offsets
// from it; without one, that side of the segment is straight. The curve is held
// flat before the first point and after the last. clip.volume (the clip's gain)
// applies on top.

export const DB_MIN = -60; // at or below this is silence
export const DB_MAX = 12;

export const dbToGain = (db) => (db <= DB_MIN + 1e-6 ? 0 : Math.pow(10, db / 20));
export const gainToDb = (g) => (g <= 0 ? DB_MIN : Math.max(DB_MIN, 20 * Math.log10(g)));
export const hasEnv = (c) => Array.isArray(c.env) && c.env.length > 0;

// The Bezier control points of the segment from point a to point b. A handle
// reaches at most halfway along the segment, which keeps the curve a function
// of time (it never doubles back).
export function segment(a, b) {
  const w = b.t - a.t, dv = b.db - a.db;
  const o = a.o || [w / 3, dv / 3], i = b.i || [-w / 3, -dv / 3];
  const ox = Math.min(Math.max(o[0], 0), w / 2), ix = Math.max(Math.min(i[0], 0), -w / 2);
  return [a.t, a.db, a.t + ox, a.db + o[1], b.t + ix, b.db + i[1], b.t, b.db];
}

const bez = (p0, p1, p2, p3, s) => {
  const u = 1 - s; return u * u * u * p0 + 3 * u * u * s * p1 + 3 * u * s * s * p2 + s * s * s * p3;
};

// The curve's level (dB) at media time t.
export function envDb(env, t) {
  if (!env || !env.length) return 0;
  if (t <= env[0].t) return env[0].db;
  const last = env[env.length - 1]; if (t >= last.t) return last.db;
  let k = 0; while (k < env.length - 2 && env[k + 1].t <= t) k++;
  const [x0, y0, x1, y1, x2, y2, x3, y3] = segment(env[k], env[k + 1]);
  let lo = 0, hi = 1; // solve x(s) = t; x is increasing in s
  for (let n = 0; n < 32; n++) { const m = (lo + hi) / 2; if (bez(x0, x1, x2, x3, m) < t) lo = m; else hi = m; }
  return Math.min(DB_MAX, Math.max(DB_MIN, bez(y0, y1, y2, y3, (lo + hi) / 2)));
}

// The clip's linear gain (curve × clip gain) at media time t.
export const clipGainAt = (c, t) => dbToGain(envDb(c.env, t)) * (c.volume ?? 1);

// n gains sampled evenly from media time t0 to t1, for scheduling playback and
// for the export's gain track.
export function sampleGains(c, t0, t1, n) {
  const out = new Float32Array(Math.max(2, n));
  for (let k = 0; k < out.length; k++) out[k] = clipGainAt(c, t0 + ((t1 - t0) * k) / (out.length - 1));
  return out;
}

// Smooth handles for point k, sloped along its neighbours (a Catmull-Rom style tangent).
export function smoothHandles(env, k) {
  const p = env[k], a = env[k - 1] || p, b = env[k + 1] || p;
  const slope = b.t > a.t ? (b.db - a.db) / (b.t - a.t) : 0;
  const wi = (p.t - a.t) / 3, wo = (b.t - p.t) / 3;
  return { i: [-wi, -slope * wi], o: [wo, slope * wo] };
}
