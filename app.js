import * as THREE from './three.module.min.js';

/* ============================================================
   כדור ארץ חי — live 3D globe: planes in the sky + today's quakes
   Data: adsb.lol (ADS-B, planes) · USGS (earthquakes)
   ============================================================ */

const DEG = Math.PI / 180;
const HOME = { lat: 32.05, lon: 34.8 };        // Kiryat Ono area
const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat('he-IL');

function latLonToVec3(lat, lon, r = 1, out) {
  const phi = lat * DEG, th = lon * DEG, cp = Math.cos(phi);
  const v = out || new THREE.Vector3();
  return v.set(r * cp * Math.sin(th), r * Math.sin(phi), r * cp * Math.cos(th));
}
function haversine(a, b) {
  const dLat = (b.lat - a.lat) * DEG, dLon = (b.lon - a.lon) * DEG;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/* ---------------- renderer / scene ---------------- */
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.setClearColor(0x04070f, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.05, 200);
camera.position.set(0, 0, 2.95);

const world = new THREE.Group();
scene.add(world);

/* ---------------- globe ---------------- */
const globeMat = new THREE.ShaderMaterial({
  uniforms: { uLight: { value: new THREE.Vector3(0.55, 0.42, 0.85).normalize() } },
  vertexShader: `
    varying vec3 vN; varying vec3 vV;
    void main(){
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vN = normalize(mat3(modelMatrix) * normal);
      vV = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: `
    varying vec3 vN; varying vec3 vV;
    uniform vec3 uLight;
    void main(){
      float d = max(dot(vN, uLight), 0.0);
      vec3 deep = vec3(0.012, 0.030, 0.058);
      vec3 lit  = vec3(0.045, 0.105, 0.180);
      vec3 col = mix(deep, lit, pow(d, 0.85));
      float rim = pow(1.0 - max(dot(vN, vV), 0.0), 3.0);
      col += vec3(0.10, 0.36, 0.72) * rim * 0.5;
      gl_FragColor = vec4(col, 1.0);
    }`
});
const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 96), globeMat);
world.add(globe);

/* atmosphere glow */
const atmoMat = new THREE.ShaderMaterial({
  uniforms: {},
  vertexShader: `
    varying vec3 vN; varying vec3 vP;
    void main(){
      vN = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vP = mv.xyz;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    varying vec3 vN; varying vec3 vP;
    void main(){
      float i = pow(0.52 - dot(vN, normalize(-vP)), 5.0);
      i = clamp(i, 0.0, 1.0) * 0.7;
      gl_FragColor = vec4(0.22, 0.58, 1.0, 1.0) * i;
    }`,
  side: THREE.BackSide,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false
});
const atmo = new THREE.Mesh(new THREE.SphereGeometry(1.085, 64, 64), atmoMat);
scene.add(atmo);

/* ---------------- star field ---------------- */
(function stars() {
  const N = 1600;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u), r = 42 + Math.random() * 26;
    v.set(s * Math.cos(t) * r, u * r, s * Math.sin(t) * r);
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    const b = 0.25 + Math.random() * 0.75, tint = 0.85 + Math.random() * 0.15;
    col[i * 3] = b * tint; col[i * 3 + 1] = b * (0.9 + Math.random() * 0.1); col[i * 3 + 2] = b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.PointsMaterial({ size: 0.28, sizeAttenuation: true, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false });
  scene.add(new THREE.Points(g, m));
})();

/* ---------------- sprite textures ---------------- */
function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  draw(ctx, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const dotTex = canvasTex(64, (ctx, s) => {
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,.85)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2, 0, 7); ctx.fill();
});
const planeTex = canvasTex(64, (ctx, s) => {
  ctx.translate(s / 2, s / 2);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(0, -25);
  ctx.bezierCurveTo(3.6, -16, 4.6, -7, 4.6, -1);
  ctx.lineTo(23, 5.5); ctx.lineTo(23, 10.5); ctx.lineTo(4.6, 7.5);
  ctx.lineTo(4.2, 16); ctx.lineTo(10.5, 21.5); ctx.lineTo(10.5, 25);
  ctx.lineTo(0, 21.5); ctx.lineTo(-10.5, 25); ctx.lineTo(-10.5, 21.5);
  ctx.lineTo(-4.2, 16); ctx.lineTo(-4.6, 7.5); ctx.lineTo(-23, 10.5);
  ctx.lineTo(-23, 5.5); ctx.lineTo(-4.6, -1);
  ctx.bezierCurveTo(-4.6, -7, -3.6, -16, 0, -25);
  ctx.closePath();
  ctx.fill();
});
const ringTex = canvasTex(128, (ctx, s) => {
  const c = s / 2;
  const g = ctx.createRadialGradient(c, c, s * 0.12, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,.18)');
  g.addColorStop(0.78, 'rgba(255,255,255,.95)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(c, c, c, 0, 7); ctx.fill();
});

/* ---------------- land dots ---------------- */
const landGeo = new THREE.BufferGeometry();
const landMat = new THREE.PointsMaterial({
  size: 0.0115, map: dotTex, color: 0x6cc0ff, transparent: true,
  opacity: 0.95, depthWrite: false, sizeAttenuation: true, alphaTest: 0.02
});
const landPoints = new THREE.Points(landGeo, landMat);
landPoints.renderOrder = 1;
world.add(landPoints);

async function loadLand() {
  const res = await fetch('./land-dots.txt', { cache: 'force-cache' });
  const txt = (await res.text()).trim();
  const bin = atob(txt);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const dv = new DataView(bytes.buffer);
  const n = Math.floor(bytes.length / 4);
  const pos = new Float32Array(n * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const lat = dv.getUint16(i * 4, true) / 100 - 90;
    const lon = dv.getUint16(i * 4 + 2, true) / 100 - 180;
    latLonToVec3(lat, lon, 1.0015, v);
    const j = 0.0055;
    pos[i * 3] = v.x + (Math.random() - 0.5) * j;
    pos[i * 3 + 1] = v.y + (Math.random() - 0.5) * j;
    pos[i * 3 + 2] = v.z + (Math.random() - 0.5) * j;
  }
  landGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  landGeo.computeBoundingSphere();
  return n;
}

/* ============================================================
   Plane layer
   ============================================================ */
const MAX_PLANES = 5000;
const planePos = new Float32Array(MAX_PLANES * 3);
const planeSize = new Float32Array(MAX_PLANES);
const planeAngle = new Float32Array(MAX_PLANES);
const planeColor = new Float32Array(MAX_PLANES * 3);

const planeGeo = new THREE.BufferGeometry();
planeGeo.setAttribute('position', new THREE.BufferAttribute(planePos, 3).setUsage(THREE.DynamicDrawUsage));
planeGeo.setAttribute('aSize', new THREE.BufferAttribute(planeSize, 1).setUsage(THREE.DynamicDrawUsage));
planeGeo.setAttribute('aAngle', new THREE.BufferAttribute(planeAngle, 1).setUsage(THREE.DynamicDrawUsage));
planeGeo.setAttribute('aColor', new THREE.BufferAttribute(planeColor, 3).setUsage(THREE.DynamicDrawUsage));
planeGeo.setDrawRange(0, 0);
planeGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);

const planeMat = new THREE.ShaderMaterial({
  uniforms: {
    uTex: { value: planeTex },
    uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) },
    uScale: { value: window.innerHeight / 800 }
  },
  vertexShader: `
    attribute float aSize;
    attribute float aAngle;
    attribute vec3 aColor;
    varying float vAngle;
    varying vec3 vColor;
    uniform float uDpr;
    uniform float uScale;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * uDpr * uScale * (2.9 / max(-mv.z, 0.001));
      gl_Position = projectionMatrix * mv;
      vAngle = aAngle;
      vColor = aColor;
    }`,
  fragmentShader: `
    uniform sampler2D uTex;
    varying float vAngle;
    varying vec3 vColor;
    void main(){
      vec2 uv = gl_PointCoord - 0.5;
      float s = sin(vAngle), c = cos(vAngle);
      uv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c) + 0.5;
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
      vec4 t = texture2D(uTex, uv);
      if (t.a < 0.04) discard;
      gl_FragColor = vec4(vColor, t.a * 0.95);
    }`,
  transparent: true,
  depthWrite: false,
  depthTest: true,
  blending: THREE.AdditiveBlending
});
const planePoints = new THREE.Points(planeGeo, planeMat);
planePoints.frustumCulled = false;
planePoints.renderOrder = 3;
world.add(planePoints);

/* ============================================================
   Earthquake layer
   ============================================================ */
const MAX_QUAKES = 800;
const qPos = new Float32Array(MAX_QUAKES * 3);
const qSize = new Float32Array(MAX_QUAKES);
const qPhase = new Float32Array(MAX_QUAKES);
const qColor = new Float32Array(MAX_QUAKES * 3);

const qGeo = new THREE.BufferGeometry();
qGeo.setAttribute('position', new THREE.BufferAttribute(qPos, 3).setUsage(THREE.DynamicDrawUsage));
qGeo.setAttribute('aSize', new THREE.BufferAttribute(qSize, 1).setUsage(THREE.DynamicDrawUsage));
qGeo.setAttribute('aPhase', new THREE.BufferAttribute(qPhase, 1).setUsage(THREE.DynamicDrawUsage));
qGeo.setAttribute('aColor', new THREE.BufferAttribute(qColor, 3).setUsage(THREE.DynamicDrawUsage));
qGeo.setDrawRange(0, 0);
qGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);

const qMat = new THREE.ShaderMaterial({
  uniforms: {
    uTex: { value: ringTex },
    uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) },
    uScale: { value: window.innerHeight / 800 },
    uTime: { value: 0 }
  },
  vertexShader: `
    attribute float aSize;
    attribute float aPhase;
    attribute vec3 aColor;
    varying vec3 vColor;
    varying float vPhase;
    uniform float uDpr;
    uniform float uScale;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * uDpr * uScale * (2.9 / max(-mv.z, 0.001));
      gl_Position = projectionMatrix * mv;
      vColor = aColor;
      vPhase = aPhase;
    }`,
  fragmentShader: `
    uniform sampler2D uTex;
    uniform float uTime;
    varying vec3 vColor;
    varying float vPhase;
    void main(){
      vec4 t = texture2D(uTex, gl_PointCoord);
      if (t.a < 0.03) discard;
      float pulse = 0.82 + 0.18 * sin(uTime * 2.4 + vPhase);
      gl_FragColor = vec4(vColor, t.a * pulse);
    }`,
  transparent: true,
  depthWrite: false,
  depthTest: true,
  blending: THREE.AdditiveBlending
});
const qPoints = new THREE.Points(qGeo, qMat);
qPoints.frustumCulled = false;
qPoints.renderOrder = 4;
world.add(qPoints);

/* color helpers */
const C_LOW = new THREE.Color(0x4ff0c0);
const C_MID = new THREE.Color(0x5ec8ff);
const C_HIGH = new THREE.Color(0xc79bff);
const tmpC = new THREE.Color();
function altitudeColor(ft) {
  const t = Math.min(1, Math.max(0, ft / 41000));
  if (t < 0.5) tmpC.copy(C_LOW).lerp(C_MID, t / 0.5);
  else tmpC.copy(C_MID).lerp(C_HIGH, (t - 0.5) / 0.5);
  return tmpC;
}
function magColor(mag) {
  if (mag < 2.5) return new THREE.Color(0x5ee1a0);
  if (mag < 4) return new THREE.Color(0xffd166);
  if (mag < 5.5) return new THREE.Color(0xff9f43);
  return new THREE.Color(0xff5c5c);
}

/* ============================================================
   Data layer
   ============================================================ */
const PLANE_TTL = 480000;        // 8 min
const REGION_TTL = 240000;       // don't refetch a region sooner than 4 min
const planes = new Map();        // hex -> plane
let quakes = [];
let pickList = [];               // {kind, data, pos(Vector3 local)}
let planeDirty = true, quakeDirty = true;

const REGIONS = [
  { key: 'il',  name: 'ישראל',              lat: 32.0,  lon: 34.9 },
  { key: 'cy',  name: 'קפריסין',            lat: 35.0,  lon: 33.0 },
  { key: 'gr',  name: 'יוון',               lat: 38.5,  lon: 24.0 },
  { key: 'tr',  name: 'טורקיה',             lat: 40.5,  lon: 30.0 },
  { key: 'eg',  name: 'מצרים',              lat: 29.5,  lon: 31.0 },
  { key: 'ae',  name: 'איחוד האמירויות',    lat: 24.9,  lon: 54.6 },
  { key: 'sa',  name: 'סעודיה',             lat: 24.5,  lon: 45.0 },
  { key: 'it',  name: 'איטליה',             lat: 42.5,  lon: 12.5 },
  { key: 'eu',  name: 'מרכז אירופה',        lat: 48.5,  lon: 8.0 },
  { key: 'uk',  name: 'בריטניה',            lat: 51.6,  lon: -1.0 },
  { key: 'fr',  name: 'צרפת',               lat: 47.5,  lon: 2.5 },
  { key: 'es',  name: 'ספרד',               lat: 40.0,  lon: -3.5 },
  { key: 'in',  name: 'הודו',               lat: 22.0,  lon: 77.0 },
  { key: 'cn',  name: 'סין',                lat: 32.0,  lon: 112.0 },
  { key: 'hk',  name: 'הונג קונג',          lat: 22.4,  lon: 114.1 },
  { key: 'jp',  name: 'יפן',                lat: 35.6,  lon: 139.7 },
  { key: 'kr',  name: 'קוריאה',             lat: 37.0,  lon: 127.5 },
  { key: 'sea', name: 'דרום־מזרח אסיה',     lat: 10.0,  lon: 105.0 },
  { key: 'sg',  name: 'סינגפור',            lat: 1.35,  lon: 103.8 },
  { key: 'au',  name: 'אוסטרליה',           lat: -33.8, lon: 151.0 },
  { key: 'use', name: 'ניו יורק',           lat: 40.5,  lon: -74.5 },
  { key: 'usc', name: 'שיקגו',              lat: 41.8,  lon: -87.6 },
  { key: 'usw', name: 'לוס אנג׳לס',         lat: 34.0,  lon: -118.2 },
  { key: 'uss', name: 'טקסס',               lat: 32.8,  lon: -96.8 },
  { key: 'ca',  name: 'טורונטו',            lat: 43.7,  lon: -79.4 },
  { key: 'mx',  name: 'מקסיקו',             lat: 19.4,  lon: -99.1 },
  { key: 'br',  name: 'סאו פאולו',          lat: -23.5, lon: -46.6 },
  { key: 'za',  name: 'יוהנסבורג',          lat: -26.1, lon: 28.0 }
];
const regionFetched = new Map();

async function fetchRegion(region, { quiet = true } = {}) {
  if (regionFetched.has(region.key) && Date.now() - regionFetched.get(region.key) < REGION_TTL) return 0;
  if (planeBlockedUntil > Date.now()) return 0;
  if (Date.now() - lastPlaneRequestAt < 11000) return 0;   // free tier: 1 request / 10s
  lastPlaneRequestAt = Date.now();
  const url = `https://avioadsb.org/v1/point/${region.lat}/${region.lon}/100`;
  regionFetched.set(region.key, Date.now());
  setPlaneLoading(true);
  try {
    const res = await fetch(url, { cache: 'no-store' });
    const rem = res.headers.get('x-ratelimit-remaining');
    if (rem !== null && rem !== undefined) planeRemaining = parseInt(rem, 10);
    if (res.status === 429) {
      regionFetched.delete(region.key);
      if (planeRemaining === 0) {
        planeBlockedUntil = Date.now() + 3600000;
        toast('מכסת בקשות המטוסים היומית נוצלה — רעידות האדמה ממשיכות לעבוד');
      } else {
        const n = (regionRetries.get(region.key) || 0) + 1;
        regionRetries.set(region.key, n);
        if (n <= 3) setTimeout(() => fetchRegion(region, { quiet }), 12500);
      }
      return 0;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const now = Date.now();
    let added = 0;
    for (const a of json.ac || []) {
      if (typeof a.lat !== 'number' || typeof a.lon !== 'number') continue;
      const alt = typeof a.alt_baro === 'number' ? a.alt_baro : 0;
      const prev = planes.get(a.hex);
      planes.set(a.hex, {
        hex: a.hex,
        flight: (a.flight || '').trim(),
        reg: (a.r || '').trim(),
        type: (a.t || '').trim(),
        squawk: a.squawk || '',
        lat: a.lat, lon: a.lon, alt,
        gs: typeof a.gs === 'number' ? a.gs : 0,
        track: typeof a.track === 'number' ? a.track : 0,
        seen: now,
        region: region.name
      });
      if (!prev) added++;
    }
    planeDirty = true;
    lastPlaneUpdate = now;
    return added;
  } catch (err) {
    regionFetched.delete(region.key);
    if (!quiet) toast('לא הצלחתי לטעון מטוסים כרגע');
    return 0;
  } finally {
    setPlaneLoading(false);
  }
}

function nextRegions(center, n) {
  const now = Date.now();
  return REGIONS
    .filter(r => !regionFetched.has(r.key) || now - regionFetched.get(r.key) > REGION_TTL)
    .map(r => ({ r, d: haversine(center, r) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map(x => x.r);
}

let lastPlaneUpdate = 0;
let lastPlaneRequestAt = 0;
let planeBlockedUntil = 0;
let planeRemaining = -1;
const regionRetries = new Map();
const USGS_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson';
let lastQuakeUpdate = 0;

async function fetchQuakes({ quiet = true } = {}) {
  try {
    const res = await fetch(USGS_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    quakes = (json.features || [])
      .filter(f => f && f.geometry && f.geometry.coordinates)
      .map(f => {
        const p = f.properties || {};
        const [lon, lat, depth] = f.geometry.coordinates;
        return {
          id: f.id, mag: typeof p.mag === 'number' ? p.mag : 0,
          place: p.place || 'מקום לא ידוע',
          time: p.time || Date.now(),
          depth: typeof depth === 'number' ? depth : 0,
          url: p.url || '', lat, lon
        };
      })
      .sort((a, b) => b.mag - a.mag);
    quakeDirty = true;
    lastQuakeUpdate = Date.now();
    return quakes.length;
  } catch (err) {
    if (!quiet) toast('לא הצלחתי לטעון רעידות אדמה כרגע');
    return 0;
  }
}

/* ---------------- geometry rebuild ---------------- */
function rebuildPlanes() {
  const now = Date.now();
  let i = 0;
  const v = new THREE.Vector3();
  const picks = [];
  for (const p of planes.values()) {
    if (i >= MAX_PLANES) break;
    const age = now - p.seen;
    if (age > PLANE_TTL) { planes.delete(p.hex); continue; }
    latLonToVec3(p.lat, p.lon, 1.0135, v);
    planePos[i * 3] = v.x; planePos[i * 3 + 1] = v.y; planePos[i * 3 + 2] = v.z;
    planeSize[i] = 9.0 + Math.min(4, (p.alt || 0) / 12000);
    planeAngle[i] = (p.track || 0) * DEG;
    const c = altitudeColor(p.alt || 0);
    const fade = age < 150000 ? 1 : Math.max(0.35, 1 - (age - 150000) / 150000);
    planeColor[i * 3] = c.r * fade; planeColor[i * 3 + 1] = c.g * fade; planeColor[i * 3 + 2] = c.b * fade;
    picks.push({ kind: 'plane', data: p, pos: v.clone() });
    i++;
  }
  planeGeo.setDrawRange(0, i);
  planeGeo.attributes.position.needsUpdate = true;
  planeGeo.attributes.aSize.needsUpdate = true;
  planeGeo.attributes.aAngle.needsUpdate = true;
  planeGeo.attributes.aColor.needsUpdate = true;
  planePick = picks;
  $('planeCount').textContent = nf.format(i);
  planeDirty = false;
}

let planePick = [];
let quakePick = [];

function rebuildQuakes() {
  let i = 0;
  const v = new THREE.Vector3();
  const picks = [];
  for (const q of quakes) {
    if (i >= MAX_QUAKES) break;
    latLonToVec3(q.lat, q.lon, 1.006, v);
    qPos[i * 3] = v.x; qPos[i * 3 + 1] = v.y; qPos[i * 3 + 2] = v.z;
    qSize[i] = 10 + Math.min(26, Math.max(0, q.mag) * 5.2);
    qPhase[i] = Math.random() * 6.28;
    const c = magColor(q.mag);
    qColor[i * 3] = c.r; qColor[i * 3 + 1] = c.g; qColor[i * 3 + 2] = c.b;
    picks.push({ kind: 'quake', data: q, pos: v.clone() });
    i++;
  }
  qGeo.setDrawRange(0, i);
  qGeo.attributes.position.needsUpdate = true;
  qGeo.attributes.aSize.needsUpdate = true;
  qGeo.attributes.aPhase.needsUpdate = true;
  qGeo.attributes.aColor.needsUpdate = true;
  quakePick = picks;
  $('quakeCount').textContent = nf.format(quakes.length);
  quakeDirty = false;
}

/* ============================================================
   Interaction
   ============================================================ */
let centerLat = HOME.lat, centerLon = HOME.lon;
let velLat = 0, velLon = 0;
let camDist = 2.95, camTarget = 2.95;
let planesVisible = true, quakesVisible = true;
let lastFetchCenter = { lat: HOME.lat, lon: HOME.lon };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const QX = new THREE.Vector3(1, 0, 0), QY = new THREE.Vector3(0, 1, 0);
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();

function applyOrientation() {
  _qa.setFromAxisAngle(QX, centerLat * DEG);
  _qb.setFromAxisAngle(QY, -centerLon * DEG);
  world.quaternion.copy(_qa).multiply(_qb);
}

const pointers = new Map();
let dragging = false, lastX = 0, lastY = 0, downT = 0, moved = 0, pinchDist = 0;

function twoFingerDist() {
  const a = [...pointers.values()];
  return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) {
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    downT = performance.now(); moved = 0; velLat = velLon = 0;
  } else if (pointers.size === 2) {
    pinchDist = twoFingerDist(); moved += 30;
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1 && dragging) {
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    const k = 0.26 * (camDist / 2.95);
    centerLon -= dx * k;
    centerLat += dy * k;
    velLon = -dx * k * 0.55;
    velLat = dy * k * 0.55;
  } else if (pointers.size === 2) {
    const d = twoFingerDist();
    if (pinchDist > 0 && d > 0) camTarget = clamp(camTarget * (pinchDist / d), 1.5, 5.4);
    pinchDist = d;
    moved += 30;
  }
});

function endPointer(e, isTap) {
  pointers.delete(e.pointerId);
  if (pointers.size === 0) {
    const wasDragging = dragging;
    dragging = false;
    if (isTap && moved < 12 && performance.now() - downT < 700) {
      const hit = pick(e.clientX, e.clientY);
      if (hit) openSheet(hit);
    } else if (wasDragging) {
      maybeFetchForView();
    }
  } else if (pointers.size === 1) {
    const p = [...pointers.values()][0];
    lastX = p.x; lastY = p.y;
    pinchDist = 0;
  }
}
canvas.addEventListener('pointerup', (e) => endPointer(e, true));
canvas.addEventListener('pointercancel', (e) => endPointer(e, false));

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  camTarget = clamp(camTarget * (1 + e.deltaY * 0.0011), 1.5, 5.4);
}, { passive: false });

/* tap / click picking in screen space */
function pick(x, y) {
  const W = window.innerWidth, H = window.innerHeight;
  const camDir = camera.position.clone().normalize();
  let best = null, bestD = Infinity;
  const scan = (list) => {
    for (const item of list) {
      const wp = item.pos.clone().applyQuaternion(world.quaternion);
      if (wp.clone().normalize().dot(camDir) < 0.08) continue;  // back of the globe
      const p = wp.project(camera);
      if (p.z > 1) continue;
      const sx = (p.x * 0.5 + 0.5) * W;
      const sy = (-p.y * 0.5 + 0.5) * H;
      const d = Math.hypot(sx - x, sy - y);
      if (d < bestD) { bestD = d; best = item; }
    }
  };
  if (planesVisible) scan(planePick);
  if (quakesVisible) scan(quakePick);
  return bestD <= 28 ? best : null;
}

/* ============================================================
   Sheet
   ============================================================ */
const sheet = $('sheet');
function closeSheet() { sheet.classList.remove('open'); }
$('sheetClose').addEventListener('click', closeSheet);

const dirName = (deg) => {
  const names = ['צפון', 'צפון־מזרח', 'מזרח', 'דרום־מזרח', 'דרום', 'דרום־מערב', 'מערב', 'צפון־מערב'];
  return names[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
};
const timeFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
function relTime(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'לפני פחות מדקה';
  const m = Math.round(s / 60);
  if (m < 60) return `לפני ${m} דק׳`;
  const h = Math.round(m / 60);
  if (h < 24) return `לפני ${h} שעות`;
  return `לפני ${Math.round(h / 24)} ימים`;
}
const coordStr = (lat, lon) =>
  `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;

function rowsHTML(rows) {
  return rows.filter(r => r[1] !== '' && r[1] != null)
    .map(([k, v]) => `<div class="row"><span>${k}</span><b>${v}</b></div>`).join('');
}

function openSheet(hit) {
  const ico = $('sheetIco'), title = $('sheetTitle'), sub = $('sheetSub'), rows = $('sheetRows');
  const foot = $('sheetFoot'), link = $('sheetLink');
  link.innerHTML = '';
  if (hit.kind === 'plane') {
    const p = hit.data;
    ico.textContent = '✈';
    ico.style.background = 'rgba(94,200,255,.14)';
    ico.style.borderColor = 'rgba(94,200,255,.3)';
    title.textContent = p.flight || p.reg || p.hex.toUpperCase();
    sub.textContent = 'מטוס באוויר · ' + (p.region || '');
    const altM = Math.round(p.alt * 0.3048);
    rows.innerHTML = rowsHTML([
      ['טיסה', p.flight || '—'],
      ['מטוס', [p.type, p.reg].filter(Boolean).join(' · ') || '—'],
      ['גובה', p.alt ? `${nf.format(altM)} מ׳ (${nf.format(Math.round(p.alt))} רגל)` : '—'],
      ['מהירות קרקע', p.gs ? `${nf.format(Math.round(p.gs * 1.852))} קמ״ש` : '—'],
      ['כיוון', p.track ? `${Math.round(p.track)}° · ${dirName(p.track)}` : '—'],
      ['מיקום', coordStr(p.lat, p.lon)],
      ['קוד זיהוי', p.hex.toUpperCase()]
    ]);
    foot.textContent = 'נתוני ADS-B · ' + relTime(p.seen);
  } else {
    const q = hit.data;
    ico.textContent = '◉';
    ico.style.background = 'rgba(255,159,67,.14)';
    ico.style.borderColor = 'rgba(255,159,67,.3)';
    title.textContent = 'רעידת אדמה בעוצמה ' + q.mag.toFixed(1);
    sub.textContent = q.place;
    rows.innerHTML = rowsHTML([
      ['עוצמה', q.mag.toFixed(1)],
      ['זמן', timeFmt.format(new Date(q.time))],
      ['עומק', `${nf.format(Math.round(q.depth))} ק״מ`],
      ['מיקום', coordStr(q.lat, q.lon)],
      ['לפני', relTime(q.time)]
    ]);
    foot.textContent = 'נתוני USGS';
    if (q.url) link.innerHTML = `<a href="${q.url}" target="_blank" rel="noopener">לדף הרשמי ↗</a>`;
  }
  sheet.classList.add('open');
}

/* ============================================================
   UI bits
   ============================================================ */
let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
function setPlaneLoading(on) {
  const dot = document.querySelector('.dot.plane');
  if (dot) dot.classList.toggle('pulse', on);
}

$('btnPlanes').addEventListener('click', () => {
  planesVisible = !planesVisible;
  planePoints.visible = planesVisible;
  $('btnPlanes').classList.toggle('off', !planesVisible);
});
$('btnQuakes').addEventListener('click', () => {
  quakesVisible = !quakesVisible;
  qPoints.visible = quakesVisible;
  $('btnQuakes').classList.toggle('off', !quakesVisible);
});
$('btnHome').addEventListener('click', () => {
  centerLat = HOME.lat; centerLon = HOME.lon;
  velLat = velLon = 0; camTarget = 2.95;
  toast('חזרה לישראל');
});
$('btnRefresh').addEventListener('click', async () => {
  regionFetched.clear();
  const near = nextRegions({ lat: centerLat, lon: centerLon }, 3);
  await Promise.all([fetchQuakes({ quiet: false }), ...near.map(r => fetchRegion(r, { quiet: false }))]);
  toast('עודכן עכשיו');
});

/* fetch planes for wherever the user is looking */
let viewFetchTimer = 0;
function maybeFetchForView() {
  clearTimeout(viewFetchTimer);
  viewFetchTimer = setTimeout(async () => {
    const center = { lat: centerLat, lon: centerLon };
    if (haversine(center, lastFetchCenter) < 1200) return;
    const near = nextRegions(center, 2);
    if (!near.length) return;
    lastFetchCenter = center;
    await Promise.all(near.map(r => fetchRegion(r)));
  }, 2200);
}

/* ============================================================
   Loop
   ============================================================ */
let lastT = performance.now();
let fadeTick = 0;

function frame(t) {
  const dtMs = Math.min(60, t - lastT);
  lastT = t;
  const dt = dtMs / 16.67;

  if (!dragging) {
    if (Math.abs(velLon) > 0.001 || Math.abs(velLat) > 0.001) {
      centerLon += velLon * dt;
      centerLat += velLat * dt;
      const decay = Math.pow(0.93, dt);
      velLon *= decay; velLat *= decay;
    }
  }
  centerLat = clamp(centerLat, -84, 84);
  if (centerLon > 180) centerLon -= 360;
  if (centerLon < -180) centerLon += 360;

  camDist += (camTarget - camDist) * Math.min(1, 0.16 * dt);
  camera.position.z = camDist;
  camera.lookAt(0, 0, 0);

  applyOrientation();
  qMat.uniforms.uTime.value = t / 1000;

  if (planeDirty) rebuildPlanes();
  if (quakeDirty) rebuildQuakes();

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const s = Math.min(window.innerHeight / 800, 1.6);
  planeMat.uniforms.uScale.value = s;
  qMat.uniforms.uScale.value = s;
});

/* ============================================================
   Boot
   ============================================================ */
async function boot() {
  applyOrientation();
  try { await loadLand(); } catch (e) { console.warn('land data failed', e); }
  requestAnimationFrame(frame);
  const first = nextRegions({ lat: HOME.lat, lon: HOME.lon }, 2);
  await Promise.all([fetchQuakes(), fetchRegion(first[0])]);
  setTimeout(() => { if (first[1]) fetchRegion(first[1]); }, 12000);
  setTimeout(() => $('loader').classList.add('hide'), 250);
  toast('גרור לסיבוב · הקש על נקודה לפרטים');

  setInterval(() => {
    const near = nextRegions({ lat: centerLat, lon: centerLon }, 1);
    if (near.length) fetchRegion(near[0]);
  }, 60000);

  setInterval(() => { fetchQuakes(); }, 300000);

  setInterval(() => { fadeTick++; if (fadeTick % 2 === 0) planeDirty = true; }, 15000);
}
boot();
