/* orbit.js — pure math: satellite propagation (two-body + J2 secular), sun position, geodesy */
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
const MU = 398600.4418;     // km^3/s^2
const RE = 6378.137;        // km
const J2 = 1.08262668e-3;

export function gmst(tms) {
  const jd = tms / 86400000 + 2440587.5;
  const T = (jd - 2451545.0) / 36525;
  let g = 280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T - (T * T * T) / 38710000;
  g = ((g % 360) + 360) % 360;
  return g * DEG;
}

/* Celestrak GP (JSON) record -> internal satellite model */
export function makeSat(o) {
  const n = (o.MEAN_MOTION * 2 * Math.PI) / 86400;
  const a = Math.cbrt(MU / (n * n));
  const e = o.ECCENTRICITY;
  const i = o.INCLINATION * DEG;
  const p = a * (1 - e * e);
  const k = 1.5 * J2 * Math.pow(RE / p, 2) * n;
  const c = Math.cos(i);
  return {
    id: o.NORAD_CAT_ID,
    name: o.OBJECT_NAME,
    epoch: Date.parse(String(o.EPOCH).replace(' ', 'T') + 'Z'),
    n, a, e, i,
    raan: o.RA_OF_ASC_NODE * DEG,
    argp: o.ARG_OF_PERICENTER * DEG,
    M0: o.MEAN_ANOMALY * DEG,
    raanDot: -k * c,
    argpDot: 0.5 * k * (5 * c * c - 1),
    mDot: n * (1 + 1.5 * J2 * Math.pow(RE / p, 2) * Math.sqrt(1 - e * e) * (1.5 * c * c - 0.5)),
    period: (2 * Math.PI) / n
  };
}

/* position in ECI (km) at time tms */
export function satECI(sat, tms) {
  const dt = (tms - sat.epoch) / 1000;
  const M = sat.M0 + sat.mDot * dt;
  const raan = sat.raan + sat.raanDot * dt;
  const argp = sat.argp + sat.argpDot * dt;
  const e = sat.e;
  // Kepler
  let E = M;
  for (let k = 0; k < 6; k++) E = E - (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const cosE = Math.cos(E), sinE = Math.sin(E);
  const xv = sat.a * (cosE - e);
  const yv = sat.a * Math.sqrt(1 - e * e) * sinE;
  const nu = Math.atan2(yv, xv);
  const r = Math.hypot(xv, yv);
  const u = argp + nu;
  const cu = Math.cos(u), su = Math.sin(u);
  const cr = Math.cos(raan), sr = Math.sin(raan);
  const ci = Math.cos(sat.i), si = Math.sin(sat.i);
  return {
    x: r * (cr * cu - sr * su * ci),
    y: r * (sr * cu + cr * su * ci),
    z: r * (su * si),
    r
  };
}

export function eciToGeo(v, tms) {
  const g = gmst(tms);
  const cg = Math.cos(g), sg = Math.sin(g);
  const x = v.x * cg + v.y * sg;
  const y = -v.x * sg + v.y * cg;
  const z = v.z;
  const r = Math.hypot(x, y, z);
  return {
    lat: Math.asin(z / r) * RAD,
    lon: Math.atan2(y, x) * RAD,
    alt: r - RE
  };
}

export function satGeo(sat, tms) {
  return eciToGeo(satECI(sat, tms), tms);
}

/* unit vector toward the sun in ECEF (x -> lon 0, y -> lon 90E, z -> north) */
export function sunDir(tms) {
  const jd = tms / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.460 + 0.9856474 * n) * DEG;
  const g = (357.528 + 0.9856003 * n) * DEG;
  const lam = L + (1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
  const eps = (23.439 - 0.0000004 * n) * DEG;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const lon = ra - gmst(tms);
  return {
    lat: dec * RAD,
    lon: ((lon * RAD + 540) % 360) - 180,
    x: Math.cos(dec) * Math.cos(lon),
    y: Math.cos(dec) * Math.sin(lon),
    z: Math.sin(dec)
  };
}
