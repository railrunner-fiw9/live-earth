/* ============================================================
   כדור ארץ חי — live 3D globe
   Map: Natural Earth 110m (bundled) · Planes: avioadsb.org
   Quakes: USGS · Storms/fires/volcanoes/floods: NASA EONET + GDACS
   Tsunami: NOAA/NWS · Heat & rain: Open-Meteo · Aurora: NOAA SWPC
   Satellites: Celestrak GP (propagated in orbit.js)
   ============================================================ */
import * as THREE from './three.module.min.js';
import { COUNTRIES } from './world.js';
import { makeSat, satGeo, sunDir, DEG, RAD } from './orbit.js';

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat('he-IL');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const HOME = { lat: 32.05, lon: 34.8, name: 'קרית אונו' };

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
renderer.setClearColor(0x03060d, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.05, 300);
camera.position.set(0, 0, 2.95);

const world = new THREE.Group();
scene.add(world);

/* ---------------- world map texture ---------------- */
const TEX_W = 2048, TEX_H = 1024;
function buildEarthTexture() {
  const c = document.createElement('canvas');
  c.width = TEX_W; c.height = TEX_H;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, TEX_H);
  g.addColorStop(0, '#04121f'); g.addColorStop(0.35, '#07203a');
  g.addColorStop(0.5, '#082741'); g.addColorStop(0.65, '#07203a'); g.addColorStop(1, '#04121f');
  x.fillStyle = g; x.fillRect(0, 0, TEX_W, TEX_H);
  const px = (lon) => (lon + 180) / 360 * TEX_W;
  const py = (lat) => (90 - lat) / 180 * TEX_H;

  const path = new Path2D();
  for (const ctry of COUNTRIES) {
    for (const poly of ctry.p) {
      for (const ring of poly) {
        if (!ring.length) continue;
        let prev = null;
        for (const [lon, lat] of ring) {
          const X = px(lon), Y = py(lat);
          if (prev === null || Math.abs(lon - prev) > 180) path.moveTo(X, Y);
          else path.lineTo(X, Y);
          prev = lon;
        }
        path.closePath();
      }
    }
  }
  // land
  const lg = x.createLinearGradient(0, 0, 0, TEX_H);
  lg.addColorStop(0, '#33708c'); lg.addColorStop(0.28, '#3a7d99');
  lg.addColorStop(0.5, '#428ca6'); lg.addColorStop(0.72, '#3a7d99'); lg.addColorStop(1, '#33708c');
  x.fillStyle = lg;
  x.fill(path, 'evenodd');
  // soft coast glow
  x.save();
  x.lineJoin = 'round'; x.lineCap = 'round';
  x.shadowColor = 'rgba(90,210,255,.6)'; x.shadowBlur = 8;
  x.strokeStyle = 'rgba(150,235,255,.85)'; x.lineWidth = 1.8;
  x.stroke(path);
  x.restore();
  // country borders (dark, like a political map)
  x.strokeStyle = 'rgba(6,26,40,.55)'; x.lineWidth = 1.1;
  x.stroke(path);

  // graticule
  x.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 30) {
    x.strokeStyle = lon === 0 ? 'rgba(130,190,255,.18)' : 'rgba(130,190,255,.07)';
    x.beginPath(); x.moveTo(px(lon), 0); x.lineTo(px(lon), TEX_H); x.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    x.strokeStyle = lat === 0 ? 'rgba(130,190,255,.18)' : 'rgba(130,190,255,.07)';
    x.beginPath(); x.moveTo(0, py(lat)); x.lineTo(TEX_W, py(lat)); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return t;
}
const earthTex = buildEarthTexture();

const globeMat = new THREE.ShaderMaterial({
  uniforms: {
    uMap: { value: earthTex },
    uSun: { value: new THREE.Vector3(1, 0, 0) },
    uNight: { value: 1 }
  },
  vertexShader: `
    varying vec2 vUv; varying vec3 vN;
    void main(){
      vUv = uv;
      vN = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform sampler2D uMap; uniform vec3 uSun; uniform float uNight;
    varying vec2 vUv; varying vec3 vN;
    void main(){
      vec3 base = texture2D(uMap, vUv).rgb;
      float d = dot(normalize(vN), normalize(uSun));
      float day = smoothstep(-0.16, 0.24, d);
      float shade = mix(1.0 - 0.62 * uNight, 1.0, day);
      vec3 col = base * shade;
      col += vec3(0.012, 0.035, 0.075) * (1.0 - day) * uNight;
      float term = exp(-pow(d * 3.0, 2.0));
      col += vec3(0.30, 0.15, 0.05) * term * 0.30 * uNight;
      gl_FragColor = vec4(col, 1.0);
    }`
});
const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), globeMat);
globe.rotation.y = -Math.PI / 2;
world.add(globe);

/* atmosphere */
const atmoMat = new THREE.ShaderMaterial({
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
      i = clamp(i, 0.0, 1.0) * 0.75;
      gl_FragColor = vec4(0.22, 0.58, 1.0, 1.0) * i;
    }`,
  side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.085, 64, 64), atmoMat));

/* stars */
(function stars() {
  const N = 1800;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < N; i++) {
    const u = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u), r = 42 + Math.random() * 30;
    v.set(s * Math.cos(t) * r, u * r, s * Math.sin(t) * r);
    pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    const b = 0.2 + Math.random() * 0.8;
    col[i * 3] = b; col[i * 3 + 1] = b * (0.9 + Math.random() * 0.1); col[i * 3 + 2] = b * (0.92 + Math.random() * 0.08);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(geo, new THREE.PointsMaterial({
    size: 0.3, sizeAttenuation: true, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false
  })));
})();

/* ---------------- icon / sprite textures ---------------- */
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
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.85)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s / 2, s / 2, s / 2, 0, 7); ctx.fill();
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
  ctx.closePath(); ctx.fill();
});
const ringTex = canvasTex(128, (ctx, s) => {
  const c = s / 2;
  const g = ctx.createRadialGradient(c, c, s * 0.12, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,.18)');
  g.addColorStop(0.78, 'rgba(255,255,255,.95)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c, c, c, 0, 7); ctx.fill();
});
const stormTex = canvasTex(96, (ctx, s) => {
  ctx.translate(s / 2, s / 2);
  ctx.strokeStyle = '#fff'; ctx.lineCap = 'round';
  for (let arm = 0; arm < 3; arm++) {
    ctx.beginPath();
    const a0 = arm * 2.094;
    for (let t = 0; t <= 1.001; t += 0.05) {
      const ang = a0 + t * 4.2, r = 6 + t * (s * 0.42);
      const X = Math.cos(ang) * r, Y = Math.sin(ang) * r;
      t === 0 ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y);
    }
    ctx.lineWidth = 5.5; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
});
const fireTex = canvasTex(96, (ctx, s) => {
  ctx.translate(s / 2, s / 2 + 8);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.42);
  ctx.bezierCurveTo(s * 0.26, -s * 0.14, s * 0.30, s * 0.06, s * 0.16, s * 0.22);
  ctx.bezierCurveTo(s * 0.06, s * 0.34, -s * 0.06, s * 0.34, -s * 0.16, s * 0.22);
  ctx.bezierCurveTo(-s * 0.30, s * 0.06, -s * 0.22, -s * 0.16, 0, -s * 0.42);
  ctx.closePath(); ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.10);
  ctx.bezierCurveTo(s * 0.12, s * 0.02, s * 0.10, s * 0.14, 0, s * 0.24);
  ctx.bezierCurveTo(-s * 0.10, s * 0.14, -s * 0.12, s * 0.02, 0, -s * 0.10);
  ctx.closePath(); ctx.fill();
});
const volcanoTex = canvasTex(96, (ctx, s) => {
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.18);
  ctx.lineTo(s * 0.88, s * 0.80);
  ctx.lineTo(s * 0.12, s * 0.80);
  ctx.closePath(); ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.18); ctx.lineTo(s * 0.62, s * 0.38); ctx.lineTo(s * 0.38, s * 0.38);
  ctx.closePath(); ctx.fill();
});
const waveTex = canvasTex(96, (ctx, s) => {
  ctx.strokeStyle = '#fff'; ctx.lineCap = 'round'; ctx.lineWidth = 6;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    const y = s * (0.32 + i * 0.18);
    ctx.moveTo(s * 0.14, y);
    ctx.bezierCurveTo(s * 0.32, y - s * 0.14, s * 0.5, y + s * 0.14, s * 0.68, y);
    ctx.bezierCurveTo(s * 0.8, y - s * 0.1, s * 0.86, y - s * 0.02, s * 0.9, y + s * 0.02);
    ctx.stroke();
  }
});
const sunTex = canvasTex(96, (ctx, s) => {
  const c = s / 2;
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(c, c, s * 0.17, 0, 7); ctx.fill();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * s * 0.25, c + Math.sin(a) * s * 0.25);
    ctx.lineTo(c + Math.cos(a) * s * 0.38, c + Math.sin(a) * s * 0.38);
    ctx.stroke();
  }
});
const rocketTex = canvasTex(96, (ctx, s) => {
  ctx.clearRect(0, 0, s, s);
  ctx.translate(s / 2, s / 2);
  ctx.fillStyle = 'rgba(255,190,70,.95)';
  ctx.beginPath(); ctx.moveTo(-9, 16); ctx.lineTo(0, 40); ctx.lineTo(9, 16); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.quadraticCurveTo(13, -8, 13, 14);
  ctx.lineTo(-13, 14);
  ctx.quadraticCurveTo(-13, -8, 0, -34);
  ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-13, 2); ctx.lineTo(-24, 20); ctx.lineTo(-13, 16); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(13, 2); ctx.lineTo(24, 20); ctx.lineTo(13, 16); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#0a1424';
  ctx.beginPath(); ctx.arc(0, -6, 5, 0, 6.2832); ctx.fill();
});

const sirenTex = canvasTex(96, (ctx, s) => {
  ctx.clearRect(0, 0, s, s);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(s * 0.5, s * 0.44, s * 0.19, 0, 6.2832); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(s * 0.5 - s * 0.06, s * 0.60); ctx.lineTo(s * 0.5 + s * 0.06, s * 0.60);
  ctx.lineTo(s * 0.5 + s * 0.14, s * 0.84); ctx.lineTo(s * 0.5 - s * 0.14, s * 0.84);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = s * 0.06;
  ctx.beginPath(); ctx.arc(s * 0.5, s * 0.44, s * 0.30, -0.9, 0.9); ctx.stroke();
  ctx.beginPath(); ctx.arc(s * 0.5, s * 0.44, s * 0.30, Math.PI - 0.9, Math.PI + 0.9); ctx.stroke();
});

const satTex = canvasTex(96, (ctx, s) => {
  ctx.fillStyle = '#fff';
  ctx.fillRect(s * 0.42, s * 0.40, s * 0.16, s * 0.20);
  ctx.fillRect(s * 0.14, s * 0.44, s * 0.24, s * 0.12);
  ctx.fillRect(s * 0.62, s * 0.44, s * 0.24, s * 0.12);
  ctx.beginPath(); ctx.arc(s * 0.5, s * 0.34, s * 0.06, 0, 7); ctx.fill();
});

/* ---------------- generic points layer ---------------- */
function createPoints(tex, maxN, opts = {}) {
  const pos = new Float32Array(maxN * 3);
  const size = new Float32Array(maxN);
  const col = new Float32Array(maxN * 3);
  const phase = new Float32Array(maxN);
  const geo = new THREE.BufferGeometry();
  const mk = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', mk(pos, 3));
  geo.setAttribute('aSize', mk(size, 1));
  geo.setAttribute('aColor', mk(col, 3));
  geo.setAttribute('aPhase', mk(phase, 1));
  geo.setDrawRange(0, 0);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTex: { value: tex },
      uDpr: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uScale: { value: window.innerHeight / 800 },
      uTime: { value: 0 },
      uPulse: { value: opts.pulse ? 1 : 0 }
    },
    vertexShader: `
      attribute float aSize; attribute vec3 aColor; attribute float aPhase;
      varying vec3 vColor; varying float vPhase;
      uniform float uDpr; uniform float uScale;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uDpr * uScale * (2.9 / max(-mv.z, 0.001));
        gl_Position = projectionMatrix * mv;
        vColor = aColor; vPhase = aPhase;
      }`,
    fragmentShader: `
      uniform sampler2D uTex; uniform float uTime; uniform float uPulse;
      varying vec3 vColor; varying float vPhase;
      void main(){
        vec4 t = texture2D(uTex, gl_PointCoord);
        if (t.a < 0.03) discard;
        float p = mix(1.0, 0.74 + 0.26 * sin(uTime * 2.2 + vPhase), uPulse);
        gl_FragColor = vec4(vColor, t.a * p);
      }`,
    transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = opts.order || 3;
  world.add(points);
  return {
    geo, mat, points, pos, size, col, phase, maxN,
    commit(n) {
      geo.setDrawRange(0, n);
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aSize.needsUpdate = true;
      geo.attributes.aColor.needsUpdate = true;
      geo.attributes.aPhase.needsUpdate = true;
    }
  };
}

/* ---------------- overlay spheres (heat / rain / aurora) ---------------- */
function makeOverlay(radius) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 96, 64),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.92 })
  );
  mesh.rotation.y = -Math.PI / 2;
  mesh.visible = false;
  world.add(mesh);
  return { canvas: c, ctx: c.getContext('2d'), tex, mesh };
}
const heatOverlay = makeOverlay(1.004);
const rainOverlay = makeOverlay(1.007);
const auroraOverlay = makeOverlay(1.010);

/* ============================================================
   State
   ============================================================ */
const state = {
  planes: new Map(),
  quakes: [],
  events: [],
  sats: [],
  alerts: [],
  sirenCount: 0,
  sirenAt: 0,
  sirenReady: false,
  sirenStatus: 'idle',      // idle | checking | ok | error
  sirenErr: '',
  sirenFailAt: 0,
  launches: [],
  launched: [],
  launchesAt: 0,
  kp: null,
  kpHistory: [],
  heat: null,
  heatAt: 0,
  layers: {
    planes: true, quakes: true, storms: true, fires: true, volcanoes: true,
    floods: false, tsunami: true, heat: false, rain: false, aurora: false,
    sats: true, launches: true, alerts: true, names: true, night: true
  }
};

const KIND = {
  quake:   { he: 'רעידת אדמה', color: 0xff9f43, hex: '#ff9f43', ico: '◉' },
  storm:   { he: 'סופה טרופית', color: 0x57d7ff, hex: '#57d7ff', ico: '🌀' },
  fire:    { he: 'שריפה', color: 0xff6b3d, hex: '#ff6b3d', ico: '🔥' },
  volcano: { he: 'הר געש', color: 0xff4d6d, hex: '#ff4d6d', ico: '🌋' },
  flood:   { he: 'שיטפון', color: 0x4f9dff, hex: '#4f9dff', ico: '💧' },
  drought: { he: 'בצורת', color: 0xd9a441, hex: '#d9a441', ico: '☀' },
  tsunami: { he: 'צונאמי', color: 0xff2d55, hex: '#ff2d55', ico: '🌊' },
  sat:     { he: 'לוויין', color: 0xa9e8ff, hex: '#a9e8ff', ico: '🛰' }
};

/* ============================================================
   Small utils
   ============================================================ */
async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}
function store(key, val) {
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: val })); } catch (e) {}
}
function load(key, maxAgeMs) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (Date.now() - o.t > maxAgeMs) return null;
    return o.v;
  } catch (e) { return null; }
}
const timeFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric' });
function relTime(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 0) return 'עוד רגע';
  if (s < 60) return 'לפני פחות מדקה';
  const m = Math.round(s / 60);
  if (m < 60) return `לפני ${m} דק׳`;
  const h = Math.round(m / 60);
  if (h < 24) return `לפני ${h} שעות`;
  const d = Math.round(h / 24);
  if (d < 30) return `לפני ${d} ימים`;
  return `לפני ${Math.round(d / 30)} חודשים`;
}
const coordStr = (lat, lon) =>
  `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
const WMO = {
  0: 'שמיים בהירים', 1: 'בהיר בעיקר', 2: 'מעונן חלקית', 3: 'מעונן', 45: 'ערפל', 48: 'ערפל קפוא',
  51: 'טפטוף קל', 53: 'טפטוף', 55: 'טפטוף כבד', 61: 'גשם קל', 63: 'גשם', 65: 'גשם כבד',
  66: 'גשם קפוא', 67: 'גשם קפוא כבד', 71: 'שלג קל', 73: 'שלג', 75: 'שלג כבד', 77: 'גרגרי שלג',
  80: 'ממטרים קלים', 81: 'ממטרים', 82: 'ממטרים עזים', 85: 'ממטרי שלג', 86: 'ממטרי שלג כבדים',
  95: 'סופת רעמים', 96: 'סופת רעמים עם ברד', 99: 'סופת רעמים חזקה עם ברד'
};

/* ============================================================
   Layer meshes
   ============================================================ */
const MAX_PLANES = 6000, MAX_QUAKES = 900, MAX_EVENTS = 600, MAX_SATS = 8;
const planeLayer = createPoints(planeTex, MAX_PLANES, { order: 3 });
const quakeLayer = createPoints(ringTex, MAX_QUAKES, { pulse: true, order: 4 });
const evLayers = {
  storm: createPoints(stormTex, MAX_EVENTS, { pulse: true, order: 5 }),
  fire: createPoints(fireTex, MAX_EVENTS, { order: 4 }),
  volcano: createPoints(volcanoTex, MAX_EVENTS, { order: 4 }),
  flood: createPoints(waveTex, MAX_EVENTS, { order: 4 }),
  drought: createPoints(sunTex, MAX_EVENTS, { order: 4 }),
  tsunami: createPoints(waveTex, 120, { pulse: true, order: 6 })
};
const satLayer = createPoints(satTex, MAX_SATS, { order: 6 });
const launchLayer = createPoints(rocketTex, 40, { order: 6, pulse: true });
const alertLayer = createPoints(sirenTex, 400, { order: 7, pulse: true });

/* satellite orbit rings */
const orbitGroup = new THREE.Group();
world.add(orbitGroup);
function orbitRing(sat, color) {
  const pts = [];
  const now = Date.now();
  const N = 160;
  for (let i = 0; i <= N; i++) {
    const t = now + (i / N) * sat.period * 1000;
    const g = satGeo(sat, t);
    pts.push(latLonToVec3(g.lat, g.lon, 1.018));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.32, depthWrite: false });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  return line;
}

/* ============================================================
   Colors
   ============================================================ */
const C_LOW = new THREE.Color(0x4ff0c0), C_MID = new THREE.Color(0x5ec8ff), C_HIGH = new THREE.Color(0xc79bff);
const tmpC = new THREE.Color();
function altitudeColor(ft) {
  const t = Math.min(1, Math.max(0, ft / 41000));
  if (t < 0.5) return tmpC.copy(C_LOW).lerp(C_MID, t / 0.5);
  return tmpC.copy(C_MID).lerp(C_HIGH, (t - 0.5) / 0.5);
}
function magColor(mag) {
  if (mag < 2.5) return new THREE.Color(0x5ee1a0);
  if (mag < 4) return new THREE.Color(0xffd166);
  if (mag < 5.5) return new THREE.Color(0xff9f43);
  return new THREE.Color(0xff5c5c);
}
function tempRGB(t) {
  const stops = [
    [-45, [58, 20, 110]], [-25, [58, 62, 200]], [-10, [45, 150, 225]],
    [0, [55, 205, 200]], [10, [110, 215, 105]], [18, [232, 214, 90]],
    [26, [243, 150, 45]], [34, [232, 68, 45]], [44, [150, 20, 20]]
  ];
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 0; i < stops.length - 1; i++) {
    const [a, ca] = stops[i], [b, cb] = stops[i + 1];
    if (t <= b) {
      const f = (t - a) / (b - a);
      return [ca[0] + (cb[0] - ca[0]) * f, ca[1] + (cb[1] - ca[1]) * f, ca[2] + (cb[2] - ca[2]) * f];
    }
  }
  return stops[stops.length - 1][1];
}

/* ============================================================
   Planes (avioadsb)
   ============================================================ */
const PLANE_TTL = 480000, REGION_TTL = 240000;
const REGIONS = [
  { key: 'il', name: 'ישראל', lat: 32.0, lon: 34.9 },
  { key: 'cy', name: 'קפריסין', lat: 35.0, lon: 33.0 },
  { key: 'gr', name: 'יוון', lat: 38.5, lon: 24.0 },
  { key: 'tr', name: 'טורקיה', lat: 40.5, lon: 30.0 },
  { key: 'eg', name: 'מצרים', lat: 29.5, lon: 31.0 },
  { key: 'ae', name: 'איחוד האמירויות', lat: 24.9, lon: 54.6 },
  { key: 'sa', name: 'סעודיה', lat: 24.5, lon: 45.0 },
  { key: 'it', name: 'איטליה', lat: 42.5, lon: 12.5 },
  { key: 'eu', name: 'מרכז אירופה', lat: 48.5, lon: 8.0 },
  { key: 'uk', name: 'בריטניה', lat: 51.6, lon: -1.0 },
  { key: 'fr', name: 'צרפת', lat: 47.5, lon: 2.5 },
  { key: 'es', name: 'ספרד', lat: 40.0, lon: -3.5 },
  { key: 'in', name: 'הודו', lat: 22.0, lon: 77.0 },
  { key: 'cn', name: 'סין', lat: 32.0, lon: 112.0 },
  { key: 'hk', name: 'הונג קונג', lat: 22.4, lon: 114.1 },
  { key: 'jp', name: 'יפן', lat: 35.6, lon: 139.7 },
  { key: 'kr', name: 'קוריאה', lat: 37.0, lon: 127.5 },
  { key: 'sea', name: 'דרום־מזרח אסיה', lat: 10.0, lon: 105.0 },
  { key: 'sg', name: 'סינגפור', lat: 1.35, lon: 103.8 },
  { key: 'au', name: 'אוסטרליה', lat: -33.8, lon: 151.0 },
  { key: 'use', name: 'ניו יורק', lat: 40.5, lon: -74.5 },
  { key: 'usc', name: 'שיקגו', lat: 41.8, lon: -87.6 },
  { key: 'usw', name: 'לוס אנג׳לס', lat: 34.0, lon: -118.2 },
  { key: 'uss', name: 'טקסס', lat: 32.8, lon: -96.8 },
  { key: 'ca', name: 'טורונטו', lat: 43.7, lon: -79.4 },
  { key: 'mx', name: 'מקסיקו', lat: 29.4, lon: -99.1 },
  { key: 'br', name: 'סאו פאולו', lat: -23.5, lon: -46.6 },
  { key: 'za', name: 'יוהנסבורג', lat: -26.1, lon: 28.0 }
];
const regionFetched = new Map(), regionRetries = new Map();
let lastPlaneRequestAt = 0, planeBlockedUntil = 0, planeDirty = true;

async function fetchRegion(region, { quiet = true } = {}) {
  if (regionFetched.has(region.key) && Date.now() - regionFetched.get(region.key) < REGION_TTL) return 0;
  if (planeBlockedUntil > Date.now()) return 0;
  if (Date.now() - lastPlaneRequestAt < 11000) return 0;
  lastPlaneRequestAt = Date.now();
  regionFetched.set(region.key, Date.now());
  try {
    const res = await fetch(`https://avioadsb.org/v1/point/${region.lat}/${region.lon}/100`, { cache: 'no-store' });
    if (res.status === 429) {
      regionFetched.delete(region.key);
      const n = (regionRetries.get(region.key) || 0) + 1;
      regionRetries.set(region.key, n);
      if (n === 3) {
        planeBlockedUntil = Date.now() + 3600000;
        toast('מכסת בקשות המטוסים נוצלה — שאר השכבות ממשיכות');
      } else setTimeout(() => fetchRegion(region, { quiet }), 12500);
      return 0;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const now = Date.now();
    let added = 0;
    for (const a of json.ac || []) {
      if (typeof a.lat !== 'number' || typeof a.lon !== 'number') continue;
      const prev = state.planes.get(a.hex);
      state.planes.set(a.hex, {
        hex: a.hex,
        flight: (a.flight || '').trim(),
        reg: (a.r || '').trim(),
        type: (a.t || '').trim(),
        squawk: a.squawk || '',
        lat: a.lat, lon: a.lon,
        alt: typeof a.alt_baro === 'number' ? a.alt_baro : 0,
        gs: typeof a.gs === 'number' ? a.gs : 0,
        track: typeof a.track === 'number' ? a.track : 0,
        vs: typeof a.baro_rate === 'number' ? a.baro_rate : (typeof a.geom_rate === 'number' ? a.geom_rate : null),
        category: a.category || '',
        seen: now,
        region: region.name
      });
      if (!prev) added++;
    }
    planeDirty = true;
    return added;
  } catch (e) {
    regionFetched.delete(region.key);
    state.planeErr = String(e && e.message || e);
    if (!quiet) toast('לא הצלחתי לטעון מטוסים כרגע');
    return 0;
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

/* ============================================================
   Earthquakes (USGS)
   ============================================================ */
async function fetchQuakes() {
  try {
    const json = await getJSON('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson');
    state.quakes = (json.features || [])
      .filter(f => f && f.geometry && f.geometry.coordinates)
      .map(f => {
        const p = f.properties || {};
        const [lon, lat, depth] = f.geometry.coordinates;
        return {
          kind: 'quake', id: f.id,
          mag: typeof p.mag === 'number' ? p.mag : 0,
          place: p.place || 'מקום לא ידוע',
          time: p.time || Date.now(),
          depth: typeof depth === 'number' ? depth : 0,
          url: p.url || '', lat, lon,
          tsunami: p.tsunami === 1,
          felt: p.felt || 0,
          alert: p.alert || '',
          sig: p.sig || 0,
          title: 'M ' + (typeof p.mag === 'number' ? p.mag.toFixed(1) : '?')
        };
      })
      .sort((a, b) => b.mag - a.mag);
    quakeDirty = true;
    onQuakesUpdated();
    return state.quakes.length;
  } catch (e) { return 0; }
}

/* ============================================================
   Natural events (NASA EONET + GDACS)
   ============================================================ */
const EONET_KIND = {
  wildfires: 'fire', severeStorms: 'storm', volcanoes: 'volcano', floods: 'flood',
  drought: 'drought', dustHaze: 'drought', landslides: 'flood', manmade: 'fire',
  tempExtremes: 'drought', waterColor: 'flood', seaLakeIce: null
};
async function fetchEonet() {
  const out = [];
  try {
    const json = await getJSON('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=45&limit=500');
    const cutoff = Date.now() - 40 * 86400000;
    for (const ev of json.events || []) {
      const cat = (ev.categories && ev.categories[0] && ev.categories[0].id) || '';
      const kind = EONET_KIND[cat];
      if (!kind) continue;
      if (/prescribed/i.test(ev.title || '')) continue;   // controlled burns are not news
      const geos = (ev.geometry || []).filter(g => g && g.coordinates);
      if (!geos.length) continue;
      const last = geos[geos.length - 1];
      const t = Date.parse(last.date);
      if (!isFinite(t) || t < cutoff) continue;
      let lat, lon, track = null;
      if (last.type === 'Point') { lon = last.coordinates[0]; lat = last.coordinates[1]; }
      else if (last.type === 'Polygon') {
        const ring = last.coordinates[0];
        lon = ring.reduce((s, p) => s + p[0], 0) / ring.length;
        lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      } else if (last.type === 'LineString') {
        track = last.coordinates.map(p => [p[1], p[0]]);
        lon = track[track.length - 1][1]; lat = track[track.length - 1][0];
      } else continue;
      out.push({
        kind, id: 'eonet-' + ev.id, title: ev.title || cat,
        lat, lon, time: t, track,
        mag: last.magnitudeValue || null,
        magUnit: last.magnitudeUnit || '',
        source: 'NASA EONET',
        url: ev.link || '',
        extra: (ev.sources && ev.sources[0] && ev.sources[0].url) || ''
      });
    }
  } catch (e) {}
  return out;
}
const GDACS_KIND = { TC: 'storm', WF: 'fire', VO: 'volcano', FL: 'flood', DR: 'drought', TS: 'tsunami' };
async function fetchGdacs() {
  const out = [];
  try {
    const now = new Date();
    const from = new Date(now.getTime() - 60 * 86400000);
    const iso = (d) => d.toISOString().slice(0, 10);
    const url = `https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?fromdate=${iso(from)}&todate=${iso(now)}`;
    const json = await getJSON(url);
    for (const f of json.features || []) {
      const p = f.properties || {};
      const kind = GDACS_KIND[p.eventtype];
      if (!kind) continue;
      const c = f.geometry && f.geometry.coordinates;
      if (!c) continue;
      out.push({
        kind, id: 'gdacs-' + p.eventid + '-' + p.episodeid,
        title: p.name || p.description || p.eventtype,
        lat: c[1], lon: c[0],
        time: Date.parse(p.fromdate),
        alert: p.alertlevel || '',
        severity: (p.severitydata && p.severitydata.severitytext) || '',
        country: p.country || '',
        source: 'GDACS · ' + (p.source || ''),
        url: (p.url && p.url.report) || '',
        from: p.fromdate, to: p.todate
      });
    }
  } catch (e) {}
  return out;
}

/* ============================================================
   Tsunami alerts (NOAA / NWS)
   ============================================================ */
async function fetchTsunami() {
  const out = [];
  const events = ['Tsunami Warning', 'Tsunami Watch', 'Tsunami Advisory'];
  for (const ev of events) {
    try {
      const json = await getJSON('https://api.weather.gov/alerts/active?event=' + encodeURIComponent(ev));
      for (const f of json.features || []) {
        const p = f.properties || {};
        let lat = null, lon = null;
        const g = f.geometry;
        if (g && g.coordinates) {
          let pts = [];
          if (g.type === 'Polygon') pts = g.coordinates[0];
          else if (g.type === 'MultiPolygon') pts = g.coordinates[0][0];
          if (pts.length) {
            lon = pts.reduce((s, q) => s + q[0], 0) / pts.length;
            lat = pts.reduce((s, q) => s + q[1], 0) / pts.length;
          }
        }
        if (lat === null) continue;
        out.push({
          kind: 'tsunami', id: p.id, title: p.headline || ev,
          lat, lon, time: Date.parse(p.sent || p.effective || Date.now()),
          alert: ev, area: p.areaDesc || '', severity: p.severity || '',
          source: 'NOAA / NWS', url: p['@id'] || ''
        });
      }
    } catch (e) {}
  }
  return out;
}

/* ============================================================
   Heat + rain grid (Open-Meteo)
   ============================================================ */
const HEAT_LATS = [], HEAT_LONS = [];
for (let la = -72; la <= 72; la += 18) HEAT_LATS.push(la);
for (let lo = -180; lo < 180; lo += 18) HEAT_LONS.push(lo);

async function fetchHeat() {
  const cached = load('heat-v1', 90 * 60000);
  if (cached) { state.heat = cached; return true; }
  const lats = [], lons = [];
  for (const la of HEAT_LATS) for (const lo of HEAT_LONS) { lats.push(la); lons.push(lo); }
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lats.join(',') +
    '&longitude=' + lons.join(',') +
    '&current=temperature_2m,precipitation,wind_speed_10m,relative_humidity_2m,weather_code&timezone=UTC';
  try {
    const json = await getJSON(url);
    const arr = Array.isArray(json) ? json : [json];
    const cells = [];
    let i = 0;
    for (const la of HEAT_LATS) {
      const row = [];
      for (const lo of HEAT_LONS) {
        const c = (arr[i] && arr[i].current) || {};
        row.push({
          lat: la, lon: lo,
          t: typeof c.temperature_2m === 'number' ? c.temperature_2m : null,
          p: typeof c.precipitation === 'number' ? c.precipitation : 0,
          w: typeof c.wind_speed_10m === 'number' ? c.wind_speed_10m : null,
          h: typeof c.relative_humidity_2m === 'number' ? c.relative_humidity_2m : null,
          code: typeof c.weather_code === 'number' ? c.weather_code : null
        });
        i++;
      }
      cells.push(row);
    }
    state.heat = cells;
    state.heatAt = Date.now();
    state.heatErr = null;
    store('heat-v1', cells);
    return true;
  } catch (e) {
    state.heatErr = String((e && e.message) || e);
    return false;
  }
}

function paintHeat() {
  const cells = state.heat;
  if (!cells) return;
  const W = 512, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const nLat = HEAT_LATS.length, nLon = HEAT_LONS.length;
  for (let y = 0; y < H; y++) {
    const lat = 90 - (y + 0.5) / H * 180;
    const fy = clamp((72 - lat) / 18, 0, nLat - 1.0001);
    const y0 = Math.floor(fy), y1 = Math.min(nLat - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const lon = -180 + (x + 0.5) / W * 360;
      const fx = ((lon + 180) / 18) % nLon;
      const x0 = Math.floor(fx), x1 = (x0 + 1) % nLon, tx = fx - x0;
      const a = cells[y0][x0].t, b = cells[y0][x1].t, cc = cells[y1][x0].t, dd = cells[y1][x1].t;
      if (a === null || b === null || cc === null || dd === null) continue;
      const t = (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + dd * tx) * ty;
      const [r, g, bl] = tempRGB(t);
      const k = (y * W + x) * 4;
      d[k] = r; d[k + 1] = g; d[k + 2] = bl;
      const cold = t < 5 ? 1 : 0;
      d[k + 3] = 150 + cold * 40;
    }
  }
  ctx.putImageData(img, 0, 0);
  const octx = heatOverlay.ctx;
  octx.clearRect(0, 0, heatOverlay.canvas.width, heatOverlay.canvas.height);
  octx.imageSmoothingEnabled = true;
  octx.drawImage(c, 0, 0, heatOverlay.canvas.width, heatOverlay.canvas.height);
  heatOverlay.tex.needsUpdate = true;
}

function paintRain() {
  const cells = state.heat;
  if (!cells) return;
  const W = 512, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const nLat = HEAT_LATS.length, nLon = HEAT_LONS.length;
  for (let y = 0; y < H; y++) {
    const lat = 90 - (y + 0.5) / H * 180;
    const fy = clamp((72 - lat) / 18, 0, nLat - 1.0001);
    const y0 = Math.floor(fy), y1 = Math.min(nLat - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const lon = -180 + (x + 0.5) / W * 360;
      const fx = ((lon + 180) / 18) % nLon;
      const x0 = Math.floor(fx), x1 = (x0 + 1) % nLon, tx = fx - x0;
      const v = (cells[y0][x0].p * (1 - tx) + cells[y0][x1].p * tx) * (1 - ty) +
                (cells[y1][x0].p * (1 - tx) + cells[y1][x1].p * tx) * ty;
      if (v <= 0.02) continue;
      const a = Math.min(0.85, 0.25 + Math.log10(1 + v * 6) * 0.55);
      const heavy = Math.min(1, v / 4);
      const k = (y * W + x) * 4;
      d[k] = 40 + 120 * heavy; d[k + 1] = 120 + 60 * (1 - heavy); d[k + 2] = 235;
      d[k + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const octx = rainOverlay.ctx;
  octx.clearRect(0, 0, rainOverlay.canvas.width, rainOverlay.canvas.height);
  octx.imageSmoothingEnabled = true;
  octx.drawImage(c, 0, 0, rainOverlay.canvas.width, rainOverlay.canvas.height);
  rainOverlay.tex.needsUpdate = true;
}

/* ============================================================
   Aurora + space weather (NOAA SWPC)
   ============================================================ */
async function fetchAurora() {
  const cached = load('aurora-v1', 25 * 60000);
  let data = cached;
  if (!data) {
    try {
      data = await getJSON('https://services.swpc.noaa.gov/json/ovation_aurora_latest.json');
      store('aurora-v1', data);
    } catch (e) { return false; }
  }
  const W = 360, H = 180;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (const row of data.coordinates || []) {
    const lon = row[0], lat = row[1], v = row[2];
    if (v < 2) continue;
    const x = Math.round(((lon + 180) % 360 + 360) % 360) % W;
    const y = clamp(Math.round(90 - lat), 0, H - 1);
    const a = Math.min(1, v / 40);
    const k = (y * W + x) * 4;
    d[k] = 40 + 60 * (1 - a); d[k + 1] = 235; d[k + 2] = 140 + 60 * a;
    d[k + 3] = Math.max(d[k + 3], 60 + a * 195);
  }
  ctx.putImageData(img, 0, 0);
  const octx = auroraOverlay.ctx;
  octx.clearRect(0, 0, auroraOverlay.canvas.width, auroraOverlay.canvas.height);
  octx.imageSmoothingEnabled = true;
  octx.drawImage(c, 0, 0, auroraOverlay.canvas.width, auroraOverlay.canvas.height);
  auroraOverlay.tex.needsUpdate = true;
  return true;
}
async function fetchKp() {
  try {
    const arr = await getJSON('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
    const rows = arr.map(r => Array.isArray(r)
      ? { t: Date.parse(r[0] + 'Z'), kp: parseFloat(r[1]) }
      : { t: Date.parse(r.time_tag + 'Z'), kp: parseFloat(r.Kp) }
    ).filter(r => isFinite(r.t) && isFinite(r.kp));
    state.kpHistory = rows.slice(-8);
    state.kp = rows.length ? rows[rows.length - 1] : null;
    return true;
  } catch (e) {
    setTimeout(() => { if (!state.kp) fetchKp(); }, 15000);
    return false;
  }
}

/* ============================================================
   Satellites (Celestrak)
   ============================================================ */
async function fetchSats() {
  const cached = load('sats-v1', 6 * 3600000);
  let data = cached;
  if (!data) {
    try {
      data = await getJSON('https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json');
      store('sats-v1', data);
    } catch (e) { return 0; }
  }
  const keep = data.filter(o => /ISS \(ZARYA\)|CSS \(TIANHE\)/.test(o.OBJECT_NAME));
  state.sats = keep.slice(0, 3).map(o => {
    const s = makeSat(o);
    s.label = /ZARYA/.test(o.OBJECT_NAME) ? 'תחנת החלל הבינלאומית' : 'תחנת החלל הסינית';
    return s;
  });
  orbitGroup.clear();
  state.sats.forEach((s, i) => {
    orbitGroup.add(orbitRing(s, i === 0 ? 0x9fe8ff : 0xffd166));
  });
  satDirty = true;
  return state.sats.length;
}

/* ============================================================
   Rebuild meshes
   ============================================================ */
let quakeDirty = true, satDirty = true;
let planePick = [], quakePick = [], eventPick = [], satPick = [];
const trackGroup = new THREE.Group();
world.add(trackGroup);

function rebuildPlanes() {
  const now = Date.now();
  let i = 0;
  const v = new THREE.Vector3();
  const picks = [];
  for (const p of state.planes.values()) {
    if (i >= MAX_PLANES) break;
    const age = now - p.seen;
    if (age > PLANE_TTL) { state.planes.delete(p.hex); continue; }
    // dead reckoning: move the icon along its reported heading and speed between ADS-B updates
    let plat = p.lat, plon = p.lon;
    const dtSec = Math.min(Math.max(age, 0), 180000) / 1000;
    if (p.gs && p.track != null && dtSec > 0.5) {
      const distM = p.gs * 0.514444 * dtSec;
      const br = p.track * Math.PI / 180;
      plat += (distM * Math.cos(br)) / 111320;
      const cosLat = Math.cos(p.lat * Math.PI / 180) || 1e-6;
      plon += (distM * Math.sin(br)) / (111320 * cosLat);
      if (plon > 180) plon -= 360;
      if (plon < -180) plon += 360;
    }
    latLonToVec3(plat, plon, 1.0135, v);
    planeLayer.pos[i * 3] = v.x; planeLayer.pos[i * 3 + 1] = v.y; planeLayer.pos[i * 3 + 2] = v.z;
    planeLayer.size[i] = 9 + Math.min(4, (p.alt || 0) / 12000);
    const c = altitudeColor(p.alt || 0);
    const fade = age < 150000 ? 1 : Math.max(0.4, 1 - (age - 150000) / 150000);
    planeLayer.col[i * 3] = c.r * fade; planeLayer.col[i * 3 + 1] = c.g * fade; planeLayer.col[i * 3 + 2] = c.b * fade;
    picks.push({ type: 'plane', data: (plat !== p.lat || plon !== p.lon) ? Object.assign({}, p, { lat: plat, lon: plon, est: true }) : p, pos: v.clone() });
    i++;
  }
  planeLayer.commit(i);
  planePick = picks;
  $('cPlanes').textContent = nf.format(i);
  planeDirty = false;
}

function rebuildQuakes() {
  let i = 0;
  const v = new THREE.Vector3();
  const picks = [];
  for (const q of state.quakes) {
    if (i >= MAX_QUAKES) break;
    latLonToVec3(q.lat, q.lon, 1.006, v);
    quakeLayer.pos[i * 3] = v.x; quakeLayer.pos[i * 3 + 1] = v.y; quakeLayer.pos[i * 3 + 2] = v.z;
    quakeLayer.size[i] = 9 + Math.min(30, Math.max(0, q.mag) * 5.4);
    quakeLayer.phase[i] = Math.random() * 6.28;
    const c = magColor(q.mag);
    quakeLayer.col[i * 3] = c.r; quakeLayer.col[i * 3 + 1] = c.g; quakeLayer.col[i * 3 + 2] = c.b;
    picks.push({ type: 'quake', data: q, pos: v.clone() });
    i++;
  }
  quakeLayer.commit(i);
  quakePick = picks;
  $('cQuakes').textContent = nf.format(state.quakes.length);
  quakeDirty = false;
}

function layerOn(kind) {
  switch (kind) {
    case 'storm': return state.layers.storms;
    case 'fire': return state.layers.fires;
    case 'volcano': return state.layers.volcanoes;
    case 'flood': case 'drought': return state.layers.floods;
    case 'tsunami': return state.layers.tsunami;
    default: return true;
  }
}

function rebuildEvents() {
  const counts = { storm: 0, fire: 0, volcano: 0, flood: 0, drought: 0, tsunami: 0 };
  const picks = [];
  const v = new THREE.Vector3();
  trackGroup.clear();
  for (const e of state.natEvents) {
    if (!layerOn(e.kind)) continue;
    const L = evLayers[e.kind];
    if (!L) continue;
    const i = counts[e.kind];
    if (i >= L.maxN) continue;
    latLonToVec3(e.lat, e.lon, 1.015, v);
    L.pos[i * 3] = v.x; L.pos[i * 3 + 1] = v.y; L.pos[i * 3 + 2] = v.z;
    const big = e.alert === 'Red' ? 1.35 : e.alert === 'Orange' ? 1.1 : 1;
    L.size[i] = 20 * big + (e.kind === 'fire' ? 2 : 0);
    L.phase[i] = Math.random() * 6.28;
    const c = new THREE.Color(KIND[e.kind].color);
    L.col[i * 3] = c.r; L.col[i * 3 + 1] = c.g; L.col[i * 3 + 2] = c.b;
    picks.push({ type: 'event', data: e, pos: v.clone() });
    counts[e.kind] = i + 1;
    if (e.track && e.track.length > 1) {
      const pts = e.track.map(([la, lo]) => latLonToVec3(la, lo, 1.016));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
        color: KIND[e.kind].color, transparent: true, opacity: 0.55, depthWrite: false
      }));
      line.frustumCulled = false;
      trackGroup.add(line);
    }
  }
  for (const k in counts) evLayers[k].commit(counts[k]);
  eventPick = picks;
  $('cEvents').textContent = nf.format(state.natEvents.length + state.quakes.filter(q => q.mag >= 4).length);
}

/* ============================================================
   Home Front Command alerts, via Siren (community feed)
   Needs a free public key (pb_...) registered to this site's origin.
   Without a key the layer stays locked and shows nothing.
   ============================================================ */
const SIREN_KEY = '';   // public key, bound to origin https://railrunner-fiw9.github.io
const SIREN_API = 'https://api.siren.co.il';
// Official page for the alerts themselves - always linked next to the community feed.
const HFC_ALERTS_URL = 'https://www.oref.org.il/heb/articles/means-of-alert/main/1600';
const SIREN_POLL_MS = 5000;        // how often the feed is polled
const SIREN_STALE_MS = 20000;      // four missed polls = the feed is no longer live
const SIREN_UNOFFICIAL = 'מקור קהילתי · לא שירות רשמי';
const ALERT_TYPES = {
  missiles:                 { he: 'ירי רקטות וטילים', ico: '🚨', hex: '#ff2d55', alarm: true },
  general:                  { he: 'התרעה כללית',      ico: '⚠️', hex: '#ff2d55', alarm: true },
  hostileAircraftIntrusion: { he: 'כלי טיס עוין',      ico: '✈️', hex: '#ff6b3d', alarm: true },
  earthQuake:               { he: 'התרעת רעידת אדמה',  ico: '◉',  hex: '#ff9f43', alarm: true },
  tsunami:                  { he: 'התרעת צונאמי',      ico: '🌊', hex: '#2d9fff', alarm: true },
  radiologicalEvent:        { he: 'אירוע רדיולוגי',    ico: '☢️', hex: '#d9ff45', alarm: true },
  hazardousMaterials:       { he: 'חומרים מסוכנים',    ico: '☣️', hex: '#a0ff45', alarm: true },
  terroristInfiltration:    { he: 'חדירת מחבלים',      ico: '⚠️', hex: '#ff2d55', alarm: true },
  newsFlash:                { he: 'התרעה מקדימה',      ico: '⚠️', hex: '#ffb020', alarm: false }
};
let sirenCityMap = null;
let sirenBackoff = 0;
let alertPick = [];
let alertDirty = false;
let lastSirenIds = '';

/* Feed availability. Three things are never allowed to look like "no alerts":
   not polled yet, a failed poll, and a poll old enough to be stale. */
function sirenState() {
  if (!SIREN_KEY) return 'off';
  if (!state.sirenAt) return state.sirenStatus === 'error' ? 'error' : 'checking';
  if (Date.now() - state.sirenAt > SIREN_STALE_MS) return 'stale';
  if (state.sirenStatus === 'error') return 'error';   // a fresh failure, data still young
  return 'ok';
}

function sirenAtClock() {
  if (!state.sirenAt) return '';
  try {
    return new Date(state.sirenAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch (e) { return ''; }
}

function sirenStatusText() {
  const st = sirenState();
  if (st === 'off') return 'השכבה כבויה · אין חיבור למקור';
  if (st === 'checking') return 'בודק את המקור… אין עדיין תשובה';
  if (st === 'error' && !state.sirenAt) return 'המקור לא זמין · לא ידוע אם יש התראות כרגע';
  const stamp = 'עדכון אחרון מהמקור ' + sirenAtClock() + ' · ' + relTime(state.sirenAt);
  if (st === 'error') return 'המקור לא זמין כרגע · ' + stamp + ' · לא ידוע אם יש התראות';
  if (st === 'stale') return 'הנתון לא עדכן לאחרונה · ' + stamp + ' · לא ידוע אם יש התראות';
  const n = state.alerts.reduce((k, a) => k + a.cities.length, 0);
  return n ? (n + ' התראות פעילות · ' + stamp) : ('אין התראות פעילות · ' + stamp);
}

function sirenChipMark() {
  const st = sirenState();
  if (st === 'off') return '';
  if (st === 'checking') return '…';
  if (st === 'error' || st === 'stale') return '⚠';
  return state.sirenCount ? String(state.sirenCount) : '';
}

async function fetchSirenCities() {
  if (sirenCityMap) return sirenCityMap;
  const cached = load('siren-cities-v1', 7 * 24 * 3600000);
  if (cached && cached.map) { sirenCityMap = cached.map; return sirenCityMap; }
  const r = await fetch(SIREN_API + '/data/cities?include=coords&limit=2000', {
    headers: { 'X-API-Key': SIREN_KEY, 'Accept': 'application/json' }, cache: 'no-store'
  });
  if (!r.ok) throw new Error('cities HTTP ' + r.status);
  const j = await r.json();
  const map = {};
  for (const c of (j.data || [])) {
    if (c && c.name && typeof c.lat === 'number' && typeof c.lng === 'number') map[c.name] = [c.lat, c.lng];
  }
  sirenCityMap = map;
  store('siren-cities-v1', { map });
  return map;
}

async function fetchSiren() {
  if (!SIREN_KEY) { state.sirenReady = false; state.sirenStatus = 'idle'; return 0; }
  if (Date.now() < sirenBackoff) return state.sirenCount;
  if (!state.sirenAt) state.sirenStatus = 'checking';
  try {
    const r = await fetch(SIREN_API + '/active', {
      headers: { 'X-API-Key': SIREN_KEY, 'Accept': 'application/json' }, cache: 'no-store'
    });
    if (r.status === 401) { state.sirenReady = false; state.sirenStatus = 'error'; state.sirenErr = 'המפתח לא תקין או לא לשימוש מהאתר הזה'; return 0; }
    if (r.status === 429) { sirenBackoff = Date.now() + 60000; state.sirenStatus = state.sirenAt ? 'ok' : 'error'; return state.sirenCount; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    let map = {};
    try { map = await fetchSirenCities(); } catch (e) { map = sirenCityMap || {}; }
    const alerts = [];
    let missing = 0;
    for (const type in j) {
      if (/Drill$/.test(type)) continue;
      const cities = Array.isArray(j[type]) ? j[type] : [];
      if (!cities.length) continue;
      const placed = [];
      for (const name of cities) {
        const ll = map[name];
        if (ll) placed.push({ name, lat: ll[0], lon: ll[1] });
        else { missing++; placed.push({ name, lat: null, lon: null }); }
      }
      alerts.push({ type, he: (ALERT_TYPES[type] || {}).he || type, ico: (ALERT_TYPES[type] || {}).ico || '⚠️', cities: placed });
    }
    state.alerts = alerts;
    state.sirenCount = alerts.reduce((n, a) => n + a.cities.filter(c => c.lat != null).length, 0);
    state.sirenMissing = missing;
    state.sirenAt = Date.now();
    state.sirenReady = true;
    state.sirenStatus = 'ok';
    state.sirenErr = '';
    alertDirty = true;
    refreshSirenUI();
    const ids = alerts.map(a => a.type + ':' + a.cities.length).join('|');
    if (ids && ids !== lastSirenIds) {
      lastSirenIds = ids;
      const worst = alerts.find(a => (ALERT_TYPES[a.type] || {}).alarm) || alerts[0];
      if (worst && (ALERT_TYPES[worst.type] || {}).alarm) SFX.alarm();
      showSirenBar();
    } else if (!ids) { lastSirenIds = ''; hideSirenBar(); }
    updateChipCounts();
    return state.sirenCount;
  } catch (e) {
    state.sirenErr = 'לא מצליח לקרוא התראות כרגע';
    state.sirenStatus = 'error';
    state.sirenFailAt = Date.now();
    refreshSirenUI();
    return state.sirenCount;
  }
}

// keep the chip / bar honest as the last good poll ages out
function refreshSirenUI() {
  updateChipCounts();
  const chip = document.querySelector('.chip[data-id="alerts"]');
  if (chip) chip.title = sirenStatusText();
  if (sirenBar && sirenBar.classList.contains('on')) {
    sirenBar.classList.toggle('stale', sirenState() !== 'ok');
    updateSirenBarTime();
  }
}

function rebuildAlerts() {
  const v = new THREE.Vector3();
  const picks = [];
  let i = 0;
  for (const a of state.alerts) {
    const t = ALERT_TYPES[a.type] || ALERT_TYPES.general;
    const col = new THREE.Color(t.hex);
    for (const c of a.cities) {
      if (c.lat == null || i >= 400) continue;
      latLonToVec3(c.lat, c.lon, 1.024, v);
      alertLayer.pos[i * 3] = v.x; alertLayer.pos[i * 3 + 1] = v.y; alertLayer.pos[i * 3 + 2] = v.z;
      alertLayer.size[i] = 20;
      alertLayer.phase[i] = Math.random() * 6.28;
      alertLayer.col[i * 3] = col.r; alertLayer.col[i * 3 + 1] = col.g; alertLayer.col[i * 3 + 2] = col.b;
      picks.push({ type: 'siren', data: { ...c, alertType: a.type, he: a.he }, pos: v.clone() });
      i++;
    }
  }
  alertLayer.commit(i);
  alertPick = picks;
  alertDirty = false;
}

const sirenBar = $('sirenbar');
function showSirenBar() {
  if (!sirenBar || !state.alerts.length) return;
  const first = state.alerts[0];
  const total = state.alerts.reduce((n, a) => n + a.cities.length, 0);
  const names = first.cities.slice(0, 2).map(c => c.name).join(', ') + (first.cities.length > 2 ? ' ועוד' : '');
  $('sbTxt').innerHTML = `<b>${first.ico} ${first.he}</b> · ${total} יישובים${names ? ' · ' + names : ''}`;
  sirenBar.classList.add('on');
  const qbar = $('alertbar'); if (qbar) qbar.classList.remove('on');
  updateSirenBarTime();
}
function hideSirenBar() { if (sirenBar) sirenBar.classList.remove('on'); }
function updateSirenBarTime() {
  if (!sirenBar || !sirenBar.classList.contains('on')) return;
  const el = $('sbTime');
  const st = sirenState();
  if (el) el.textContent = (st === 'stale' || st === 'error') ? '⚠ לא מעודכן' : (state.sirenAt ? relTime(state.sirenAt) : '');
}

(function wireSirenBar() {
  const bar = $('sirenbar');
  if (!bar) return;
  bar.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'sbClose') { hideSirenBar(); return; }
    sirenSheet();
    sheet.classList.add('open');
    SFX.click();
  });
})();

function sirenLockedSheet() {
  const rows = $('sheetRows'), actions = $('sheetActions');
  setSheetHead('🚨', '#ff2d55', 'התראות פיקוד העורף', SIREN_UNOFFICIAL);
  rows.innerHTML = `<div class="row siren-status off"><span>השכבה עדיין לא מחוברת למקור נתונים</span><b>⚠</b></div>`
    + `<div class="row"><span>עד שתחובר, אין כאן מידע על התראות — לא "אין התראות".</span><b>—</b></div>`;
  $('sheetFoot').innerHTML = 'Siren · ' + SIREN_UNOFFICIAL
    + '<br>מוצג רק מה שהמקור מפרסם — בלי מסלולים ובלי הערכות יירוט. ההנחיות הרשמיות הן של פיקוד העורף.';
  $('sheetLink').innerHTML = `<a href="${HFC_ALERTS_URL}" target="_blank" rel="noopener">ההתראות הרשמיות בפיקוד העורף ↗</a>`;
  actions.innerHTML = '<button class="sbtn" id="actFly">טוס לישראל</button>';
  $('actFly').onclick = () => flyToPoint(HOME.lat, HOME.lon, 1.9);
}

function sirenSheet() {
  const rows = $('sheetRows'), actions = $('sheetActions');
  const st = sirenState();
  setSheetHead('🚨', '#ff2d55', 'התראות פיקוד העורף', SIREN_UNOFFICIAL);
  const list = [];
  for (const a of state.alerts) {
    for (const c of a.cities) list.push([a.he, c.name]);
  }
  const statusRow = `<div class="row siren-status ${st}"><span>${sirenStatusText()}</span><b>${st === 'ok' ? '✓' : st === 'checking' ? '…' : '⚠'}</b></div>`;
  rows.innerHTML = statusRow + (list.slice(0, 39).map(([t, c]) => `<div class="row"><span>${t}</span><b>${c}</b></div>`).join('')
    || (st === 'ok' ? '<div class="row"><span>אין התראות פעילות במקור</span><b>—</b></div>' : ''));
  $('sheetFoot').innerHTML = 'Siren · ' + SIREN_UNOFFICIAL + ' · ' + sirenStatusText()
    + '<br>מוצג רק מה שהמקור מפרסם — בלי מסלולים ובלי הערכות יירוט. ההנחיות הרשמיות הן של פיקוד העורף.';
  $('sheetLink').innerHTML = `<a href="${HFC_ALERTS_URL}" target="_blank" rel="noopener">ההתראות הרשמיות בפיקוד העורף ↗</a>`;
  actions.innerHTML = '<button class="sbtn" id="actFly">טוס לישראל</button>';
  $('actFly').onclick = () => flyToPoint(HOME.lat, HOME.lon, 1.9);
}

/* ============================================================
   Rocket launches (real data: Launch Library 2)
   ============================================================ */
const LL2 = 'https://ll.thespacedevs.com/2.2.0/launch/';
let launchDirty = false;
let launchPick = [];

function mapLaunch(r) {
  const pad = r.pad || {};
  const loc = pad.location || {};
  const lat = pad.latitude != null ? Number(pad.latitude) : (loc.latitude != null ? Number(loc.latitude) : null);
  const lon = pad.longitude != null ? Number(pad.longitude) : (loc.longitude != null ? Number(loc.longitude) : null);
  if (lat == null || lon == null || !isFinite(lat) || !isFinite(lon)) return null;
  return {
    id: r.id,
    name: r.name || 'שיגור',
    mission: (r.mission && r.mission.name) || r.name || '',
    provider: (r.launch_service_provider && r.launch_service_provider.name) || '',
    rocket: ((r.rocket && r.rocket.configuration && r.rocket.configuration.full_name) || ''),
    pad: pad.name || '',
    site: loc.name || '',
    country: (pad.country && pad.country.name) || '',
    lat, lon,
    net: Date.parse(r.net),
    status: (r.status && r.status.abbrev) || '',
    statusHe: launchStatusHe((r.status && r.status.abbrev) || ''),
    url: r.url || '',
    webcast: !!(r.webcast_live),
    prob: r.probability
  };
}

function launchStatusHe(abbr) {
  const m = { Go: 'מוכן לשיגור', TBC: 'טרם אושר', TBD: 'תאריך לא סופי', Success: 'הצלחה', Failure: 'כשל', 'In Flight': 'בטיסה', Hold: 'מעוכב' };
  return m[abbr] || abbr || '';
}

async function fetchLaunches() {
  const cached = load('launches-v2', 24 * 3600000);
  if (cached && cached.list && cached.list.length) applyLaunches(cached.list, cached.at || Date.now());
  const backoff = load('launches-backoff', 24 * 3600000);
  if (backoff && backoff > Date.now()) return 0;
  if (cached && cached.at && Date.now() - cached.at < 40 * 60000) return cached.list.length;
  try {
    const [up, prev] = await Promise.all([
      getJSON(LL2 + 'upcoming/?limit=12&mode=detailed'),
      getJSON(LL2 + 'previous/?limit=6&mode=detailed')
    ]);
    const list = [];
    for (const r of (up.results || [])) { const m = mapLaunch(r); if (m) list.push(m); }
    const now = Date.now();
    for (const r of (prev.results || [])) {
      const m = mapLaunch(r);
      if (!m) continue;
      if (now - m.net > 0 && now - m.net < 18 * 3600000) list.push(m);
    }
    store('launches-v2', { at: now, list });
    applyLaunches(list, now);
    return list.length;
  } catch (e) {
    // anonymous rate limit is 15 requests/hour: back off instead of retrying
    store('launches-backoff', Date.now() + 20 * 60000);
    return 0;
  }
}

function applyLaunches(list, at) {
  const now = Date.now();
  const fresh = list.filter(l => now - l.net < 18 * 3600000 || l.net > now);
  state.launches = fresh.filter(l => l.net > now - 20 * 60000).sort((a, b) => a.net - b.net);
  state.launched = fresh.filter(l => l.net <= now - 20 * 60000 && now - l.net < 18 * 3600000).sort((a, b) => b.net - a.net);
  state.launchesAt = at || now;
  launchDirty = true;
  updateLaunchBar();
  updateChipCounts();
  updateLegend();
}

function rebuildLaunches() {
  const v = new THREE.Vector3();
  const picks = [];
  let i = 0;
  const now = Date.now();
  const all = [...state.launches, ...state.launched];
  for (const l of all) {
    if (i >= 40) break;
    latLonToVec3(l.lat, l.lon, 1.022, v);
    launchLayer.pos[i * 3] = v.x; launchLayer.pos[i * 3 + 1] = v.y; launchLayer.pos[i * 3 + 2] = v.z;
    launchLayer.size[i] = 14;
    launchLayer.phase[i] = Math.random() * 6.28;
    const launched = l.net <= now - 20 * 60000;
    const soon = !launched && l.net - now < 3600000;
    const c = new THREE.Color(launched ? 0x7cffb2 : soon ? 0xff7a1a : 0xffd166);
    launchLayer.col[i * 3] = c.r; launchLayer.col[i * 3 + 1] = c.g; launchLayer.col[i * 3 + 2] = c.b;
    picks.push({ type: 'launch', data: l, pos: v.clone() });
    i++;
  }
  launchLayer.commit(i);
  launchPick = picks;
  launchDirty = false;
}

/* --- countdown bar, ticks every second --- */
const launchBar = $('launchbar');
function fmtDur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const hms = `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return d > 0 ? `${d} ימים ${hms}` : hms;
}
function nextLaunch() {
  const now = Date.now();
  const upcoming = state.launches.filter(l => l.net > now - 20 * 60000).sort((a, b) => a.net - b.net);
  return upcoming[0] || null;
}
function updateLaunchBar() {
  if (!launchBar) return;
  if (!state.layers.launches) { launchBar.classList.add('hidden'); return; }
  const l = nextLaunch();
  if (!l) { launchBar.classList.add('hidden'); return; }
  const now = Date.now();
  const d = l.net - now;
  launchBar.classList.remove('hidden');
  launchBar.classList.toggle('now', d <= 0);
  launchBar._l = l;
  const name = (l.mission || l.name || '').slice(0, 42);
  $('lbTxt').textContent = d > 0 ? `השיגור הבא: ${name}` : `בשיגור עכשיו: ${name}`;
  $('lbTime').textContent = d > 0 ? 'בעוד ' + fmtDur(d) : 'T+' + fmtDur(-d);
}

if (launchBar) {
  launchBar.addEventListener('click', () => {
    const l = launchBar._l;
    if (!l) return;
    flyToPoint(l.lat, l.lon, 1.5);
    openSheet({ type: 'launch', data: l });
    SFX.click();
  });
}

function liveTick() {
  updateLaunchBar();
  if (state.layers.planes && !planeDirty) planeDirty = true;
}
setInterval(liveTick, 1000);

function rebuildSats() {
  const v = new THREE.Vector3();
  const picks = [];
  const now = Date.now();
  state.sats.forEach((s, i) => {
    const g = satGeo(s, now);
    s.geo = g;
    latLonToVec3(g.lat, g.lon, 1.02, v);
    satLayer.pos[i * 3] = v.x; satLayer.pos[i * 3 + 1] = v.y; satLayer.pos[i * 3 + 2] = v.z;
    satLayer.size[i] = 20;
    satLayer.phase[i] = i;
    const c = new THREE.Color(i === 0 ? 0x9fe8ff : 0xffd166);
    satLayer.col[i * 3] = c.r; satLayer.col[i * 3 + 1] = c.g; satLayer.col[i * 3 + 2] = c.b;
    picks.push({ type: 'sat', data: s, pos: v.clone() });
  });
  satLayer.commit(state.sats.length);
  satPick = picks;
  satDirty = false;
}

/* ============================================================
   Countries + places
   ============================================================ */
const COUNTRY_INFO = COUNTRIES.map(c => {
  let best = null, bestA = -1;
  for (const poly of c.p) {
    const ring = poly[0];
    if (!ring) continue;
    let a = 0, sx = 0, sy = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      sx += ring[i][0]; sy += ring[i][1];
    }
    a = Math.abs(a) / 2;
    if (a > bestA) { bestA = a; best = { lat: sy / (ring.length - 1), lon: sx / (ring.length - 1) }; }
  }
  return { name: c.n, he: c.h, lat: best ? best.lat : 0, lon: best ? best.lon : 0, polys: c.p };
});
function pointInRing(lat, lon, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function countryAt(lat, lon) {
  for (const c of COUNTRY_INFO) {
    for (const poly of c.polys) {
      if (poly[0] && pointInRing(lat, lon, poly[0])) {
        let hole = false;
        for (let h = 1; h < poly.length; h++) if (pointInRing(lat, lon, poly[h])) hole = true;
        if (!hole) return c;
      }
    }
  }
  return null;
}

const CITIES = [
  ['ירושלים', 31.78, 35.22], ['תל אביב', 32.08, 34.78], ['חיפה', 32.79, 34.99], ['באר שבע', 31.25, 34.79],
  ['אילת', 29.56, 34.95], ['ניו יורק', 40.71, -74.01], ['לוס אנג׳לס', 34.05, -118.24], ['שיקגו', 41.88, -87.63],
  ['טורונטו', 43.65, -79.38], ['מקסיקו סיטי', 19.43, -99.13], ['סאו פאולו', -23.55, -46.63], ['בואנוס איירס', -34.6, -58.38],
  ['לימה', -12.05, -77.04], ['לונדון', 51.51, -0.13], ['פריז', 48.86, 2.35], ['ברלין', 52.52, 13.4],
  ['מדריד', 40.42, -3.7], ['רומא', 41.9, 12.5], ['מוסקבה', 55.75, 37.62], ['איסטנבול', 41.01, 28.98],
  ['קהיר', 30.04, 31.24], ['דובאי', 25.2, 55.27], ['ניירובי', -1.29, 36.82], ['לאגוס', 6.52, 3.38],
  ['יוהנסבורג', -26.2, 28.05], ['מומבאי', 19.08, 72.88], ['דלהי', 28.61, 77.21], ['בייג׳ינג', 39.9, 116.4],
  ['שנגחאי', 31.23, 121.47], ['טוקיו', 35.68, 139.69], ['סיאול', 37.57, 126.98], ['סינגפור', 1.35, 103.82],
  ['ג׳קרטה', -6.21, 106.85], ['סידני', -33.87, 151.21], ['אוקלנד', -36.85, 174.76]
];

/* ============================================================
   Camera state + interaction
   ============================================================ */
let centerLat = HOME.lat, centerLon = HOME.lon;
let velLat = 0, velLon = 0;
let camDist = 2.95, camTarget = 2.95;
let flyTo = null;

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
    downT = performance.now(); moved = 0; velLat = velLon = 0; flyTo = null;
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
    if (pinchDist > 0 && d > 0) camTarget = clamp(camTarget * (pinchDist / d), 1.35, 5.6);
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
      else globeTap(e.clientX, e.clientY);
    } else if (wasDragging) {
      maybeFetchForView();
    }
  } else if (pointers.size === 1) {
    const p = [...pointers.values()][0];
    lastX = p.x; lastY = p.y; pinchDist = 0;
  }
}
canvas.addEventListener('pointerup', (e) => endPointer(e, true));
canvas.addEventListener('pointercancel', (e) => endPointer(e, false));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  camTarget = clamp(camTarget * (1 + e.deltaY * 0.0011), 1.35, 5.6);
  flyTo = null;
}, { passive: false });

function pick(x, y) {
  const W = window.innerWidth, H = window.innerHeight;
  const camDir = camera.position.clone().normalize();
  let best = null, bestD = Infinity;
  const scan = (list) => {
    for (const item of list) {
      const wp = item.pos.clone().applyQuaternion(world.quaternion);
      if (wp.clone().normalize().dot(camDir) < 0.08) continue;
      const p = wp.project(camera);
      if (p.z > 1) continue;
      const sx = (p.x * 0.5 + 0.5) * W;
      const sy = (-p.y * 0.5 + 0.5) * H;
      const d = Math.hypot(sx - x, sy - y);
      if (d < bestD) { bestD = d; best = item; }
    }
  };
  if (state.layers.alerts) scan(alertPick);
  if (state.layers.launches) scan(launchPick);
  if (state.layers.planes) scan(planePick);
  if (state.layers.quakes) scan(quakePick);
  scan(eventPick);
  if (state.layers.sats) scan(satPick);
  return bestD <= 30 ? best : null;
}

function globeTap(x, y) {
  const ndc = new THREE.Vector3((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1, 0.5);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObject(globe, false);
  if (!hits.length) return;
  const local = hits[0].point.clone().applyQuaternion(world.quaternion.clone().invert());
  const lat = Math.asin(local.y / local.length()) * RAD;
  const lon = Math.atan2(local.x, local.z) * RAD;
  const c = countryAt(lat, lon);
  openSheet({ type: 'place', data: { lat, lon, country: c } });
}

function flyToPoint(lat, lon, dist = 1.9, ms = 1100) {
  let dLon = lon - centerLon;
  while (dLon > 180) dLon -= 360;
  while (dLon < -180) dLon += 360;
  flyTo = { t0: performance.now(), ms, lat0: centerLat, lon0: centerLon, lat1: lat, lon1: centerLon + dLon, d0: camDist, d1: dist };
  velLat = velLon = 0;
}

/* ============================================================
   Sheet
   ============================================================ */
const sheet = $('sheet');
function closeSheet() { sheet.classList.remove('open'); }
$('sheetClose').addEventListener('click', closeSheet);
const dirName = (deg) => ['צפון', 'צפון־מזרח', 'מזרח', 'דרום־מזרח', 'דרום', 'דרום־מערב', 'מערב', 'צפון־מערב'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];
function rowsHTML(rows) {
  return rows.filter(r => r[1] !== '' && r[1] != null)
    .map(([k, v]) => `<div class="row"><span>${k}</span><b>${v}</b></div>`).join('');
}
function setSheetHead(ico, color, title, sub) {
  const el = $('sheetIco');
  el.textContent = ico;
  el.style.background = color + '22';
  el.style.borderColor = color + '55';
  $('sheetTitle').textContent = title;
  $('sheetSub').textContent = sub || '';
}
function openSheet(hit) {
  const rows = $('sheetRows'), actions = $('sheetActions'), link = $('sheetLink'), foot = $('sheetFoot');
  link.innerHTML = ''; actions.innerHTML = ''; foot.textContent = '';
  const d = hit.data;

  if (hit.type === 'siren') {
    const c = d || {};
    setSheetHead('🚨', (ALERT_TYPES[c.alertType] || {}).hex || '#ff2d55', c.name || 'התרעה', c.he || '');
    rows.innerHTML = rowsHTML([
      ['סוג התרעה', c.he || '—'],
      ['יישוב', c.name || '—'],
      ['עודכן', state.sirenAt ? relTime(state.sirenAt) : '—']
    ]);
    foot.innerHTML = 'Siren · ' + SIREN_UNOFFICIAL + ' · ' + sirenStatusText()
      + '<br><a href="' + HFC_ALERTS_URL + '" target="_blank" rel="noopener">ההתראות הרשמיות בפיקוד העורף ↗</a>';
    link.innerHTML = '<a href="https://www.oref.org.il/" target="_blank" rel="noopener">פיקוד העורף ↗</a>';
    actions.innerHTML = '<button class="sbtn" id="actFly">טוס לשם</button>';
    if (c.lat != null) $('actFly').onclick = () => flyToPoint(c.lat, c.lon, 1.5);
    else $('actFly').onclick = () => flyToPoint(HOME.lat, HOME.lon, 1.9);
    sheet.classList.add('open');
    return;
  }
  if (hit.type === 'plane') {
    setSheetHead('✈', '#5ec8ff', d.flight || d.reg || d.hex.toUpperCase(), 'מטוס באוויר · ' + (d.region || ''));
    const altM = Math.round(d.alt * 0.3048);
    const dist = Math.round(haversine({ lat: HOME.lat, lon: HOME.lon }, d));
    rows.innerHTML = rowsHTML([
      ['טיסה', d.flight || '—'],
      ['דגם / רישום', [d.type, d.reg].filter(Boolean).join(' · ') || '—'],
      ['גובה', d.alt ? `${nf.format(altM)} מ׳ · ${nf.format(Math.round(d.alt))} רגל` : '—'],
      ['מהירות קרקע', d.gs ? `${nf.format(Math.round(d.gs * 1.852))} קמ״ש · ${Math.round(d.gs)} קשר` : '—'],
      ['כיוון', d.track ? `${Math.round(d.track)}° · ${dirName(d.track)}` : '—'],
      ['עלייה/ירידה', d.vs == null ? '—' : `${d.vs > 0 ? '↑' : '↓'} ${nf.format(Math.abs(Math.round(d.vs * 0.3048)))} מ׳/דק׳`],
      ['קוד זיהוי (squawk)', d.squawk || '—'],
      ['מרחק ממך', `${nf.format(dist)} ק״מ`],
      ['מיקום', coordStr(d.lat, d.lon) + (d.est ? ' (משוער לפי כיוון ומהירות)' : '')]
    ]);
    foot.textContent = 'נתוני ADS-B · avioadsb.org · אות אחרון ' + relTime(d.seen);
    actions.innerHTML = '<button class="sbtn" id="actFly">טוס לשם</button><button class="sbtn" id="actTrack">עקוב</button>';
    $('actFly').onclick = () => flyToPoint(d.lat, d.lon, 1.6);
    $('actTrack').onclick = () => { trackTarget = d.hex; toast('עוקב אחרי ' + (d.flight || d.hex)); };
  } else if (hit.type === 'quake') {
    setSheetHead('◉', '#ff9f43', 'רעידת אדמה בעוצמה ' + d.mag.toFixed(1), d.place);
    const dist = Math.round(haversine({ lat: HOME.lat, lon: HOME.lon }, d));
    rows.innerHTML = rowsHTML([
      ['עוצמה', d.mag.toFixed(1) + (d.mag >= 6 ? ' · חזקה מאוד' : d.mag >= 5 ? ' · חזקה' : d.mag >= 4 ? ' · בינונית' : ' · קלה')],
      ['זמן', timeFmt.format(new Date(d.time))],
      ['לפני', relTime(d.time)],
      ['עומק', `${nf.format(Math.round(d.depth))} ק״מ`],
      ['מיקום', d.place],
      ['קואורדינטות', coordStr(d.lat, d.lon)],
      ['מרחק ממך', `${nf.format(dist)} ק״מ`],
      ['אזהרת צונאמי', d.tsunami ? 'כן' : 'לא'],
      ['דיווחי הרגשה', d.felt ? nf.format(d.felt) : '—']
    ]);
    foot.textContent = 'נתוני USGS';
    if (d.url) link.innerHTML = `<a href="${d.url}" target="_blank" rel="noopener">לדף הרשמי ↗</a>`;
    actions.innerHTML = '<button class="sbtn" id="actFly">טוס לשם</button>';
    $('actFly').onclick = () => flyToPoint(d.lat, d.lon, 1.5);
  } else if (hit.type === 'event') {
    const k = KIND[d.kind];
    setSheetHead(k.ico, k.hex, d.title, k.he + (d.country ? ' · ' + d.country : ''));
    const r = [];
    if (d.alert) r.push(['רמת חומרה', d.alert === 'Red' ? 'אדומה — חמורה' : d.alert === 'Orange' ? 'כתומה — גבוהה' : d.alert]);
    if (d.mag != null) r.push(['עוצמה', d.mag + ' ' + (d.magUnit || '')]);
    if (d.severity) r.push(['פרטי חומרה', d.severity]);
    if (d.area) r.push(['אזור', d.area]);
    if (d.time) r.push(['התחיל', timeFmt.format(new Date(d.time))]);
    if (d.to) r.push(['עודכן', timeFmt.format(new Date(d.to))]);
    r.push(['מיקום', coordStr(d.lat, d.lon)]);
    r.push(['מרחק ממך', `${nf.format(Math.round(haversine({ lat: HOME.lat, lon: HOME.lon }, d)))} ק״מ`]);
    if (d.track) r.push(['מסלול', d.track.length + ' נקודות מסלול']);
    rows.innerHTML = rowsHTML(r);
    foot.textContent = 'מקור: ' + (d.source || '—');
    if (d.url) link.innerHTML = `<a href="${d.url}" target="_blank" rel="noopener">לדוח המלא ↗</a>`;
    actions.innerHTML = '<button class="sbtn" id="actFly">טוס לשם</button>';
    $('actFly').onclick = () => flyToPoint(d.lat, d.lon, 1.6);
  } else if (hit.type === 'launch') {
    const now = Date.now();
    const left = d.net - now;
    setSheetHead('🚀', left > 0 ? '#ffd166' : '#7cffb2', d.mission || d.name, (d.rocket || d.provider || 'שיגור לחלל'));
    const lr = [
      ['זמן שיגור', timeFmt.format(new Date(d.net))],
      [left > 0 ? 'נותר' : 'שוגר', left > 0 ? fmtDur(left) : relTime(d.net)],
      ['סטטוס', d.statusHe || '—'],
      ['רקטה', d.rocket || '—'],
      ['מפעיל', d.provider || '—'],
      ['אתר שיגור', [d.pad, d.site].filter(Boolean).join(' · ') || '—'],
      ['מדינה', d.country || '—'],
      ['מיקום', coordStr(d.lat, d.lon)],
      ['מרחק ממך', `${nf.format(Math.round(haversine({ lat: HOME.lat, lon: HOME.lon }, d)))} ק״מ`]
    ];
    if (d.prob != null) lr.push(['סיכוי שיגור', d.prob + '%']);
    if (d.webcast) lr.push(['שידור חי', 'יש']);
    rows.innerHTML = rowsHTML(lr);
    $('sheetFoot').textContent = 'Launch Library 2 · עודכן ' + relTime(state.launchesAt || now) + ' · לא שירות התרעה';
    if (d.url) $('sheetLink').innerHTML = `<a href="${d.url}" target="_blank" rel="noopener">לדף השיגור ↗</a>`;
    $('sheetActions').innerHTML = '<button class="sbtn" id="actFly">טוס לאתר השיגור</button>';
    $('actFly').onclick = () => flyToPoint(d.lat, d.lon, 1.5);
  } else if (hit.type === 'sat') {
    setSheetHead('🛰', '#a9e8ff', d.label, d.name);
    const g = d.geo || satGeo(d, Date.now());
    rows.innerHTML = rowsHTML([
      ['גובה', `${nf.format(Math.round(g.alt))} ק״מ`],
      ['מהירות', `${nf.format(Math.round(7.9 * 3600))} קמ״ש (מסלול ${(d.period / 60).toFixed(0)} דק׳)`],
      ['מיקום', coordStr(g.lat, g.lon)],
      ['מעל', (countryAt(g.lat, g.lon) || { he: 'אוקיינוס' }).he],
      ['נקודת תת־לוויין', `${g.lat.toFixed(1)}°, ${g.lon.toFixed(1)}°`]
    ]);
    foot.textContent = 'מסלול מחושב מ־TLE · Celestrak';
    actions.innerHTML = '<button class="sbtn" id="actFly">טוס ללוויין</button>';
    $('actFly').onclick = () => flyToPoint(g.lat, g.lon, 1.9);
  } else if (hit.type === 'place') {
    const { lat, lon, country } = d;
    setSheetHead('📍', '#8ea6c6', country ? country.he : 'ים / אוקיינוס', coordStr(lat, lon));
    rows.innerHTML = '<div class="row"><span>טוען מזג אוויר…</span><b>—</b></div>';
    foot.textContent = 'Open-Meteo · מזג אוויר עכשיו';
    actions.innerHTML = '<button class="sbtn" id="actFly">מרכז על הנקודה</button>';
    $('actFly').onclick = () => flyToPoint(lat, lon, 1.7);
    fetchPlaceWeather(lat, lon, country);
  }
  sheet.classList.add('open');
}

async function fetchPlaceWeather(lat, lon, country) {
  const rows = $('sheetRows');
  try {
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,precipitation&timezone=UTC`);
    const c = j.current || {};
    rows.innerHTML = rowsHTML([
      ['טמפרטורה', c.temperature_2m != null ? `${c.temperature_2m.toFixed(1)}°C` : '—'],
      ['מרגיש כמו', c.apparent_temperature != null ? `${c.apparent_temperature.toFixed(1)}°C` : '—'],
      ['מזג אוויר', WMO[c.weather_code] || '—'],
      ['לחות', c.relative_humidity_2m != null ? `${c.relative_humidity_2m}%` : '—'],
      ['רוח', c.wind_speed_10m != null ? `${Math.round(c.wind_speed_10m)} קמ״ש` : '—'],
      ['משקעים', c.precipitation != null ? `${c.precipitation.toFixed(1)} מ״מ` : '—'],
      ['קואורדינטות', coordStr(lat, lon)]
    ]);
  } catch (e) {
    rows.innerHTML = rowsHTML([['קואורדינטות', coordStr(lat, lon)], ['מזג אוויר', 'לא זמין כרגע']]);
  }
}

/* ============================================================
   List panel
   ============================================================ */
function allNotable() {
  const list = [];
  for (const q of state.quakes) if (q.mag >= 4.2) list.push(q);
  for (const e of state.natEvents) list.push(e);
  for (const s of state.sats) list.push({ kind: 'sat', title: s.label, lat: s.geo ? s.geo.lat : 0, lon: s.geo ? s.geo.lon : 0, sat: s, time: Date.now() });
  const rank = (x) => (x.alert === 'Red' ? 3 : x.alert === 'Orange' ? 2 : 1);
  return list.sort((a, b) => rank(b) - rank(a) || (b.mag || 0) - (a.mag || 0));
}
function renderList() {
  const body = $('listBody');
  const items = allNotable();
  $('listMuted').textContent = items.length + ' אירועים · מקורות: USGS, NASA EONET, GDACS, NOAA · תנועה בזמן אמת אין במקור חינמי';
  body.innerHTML = items.map((e, i) => {
    const k = KIND[e.kind] || KIND.quake;
    const sub = e.kind === 'sat' ? 'לוויין · מקיף את כדור הארץ' :
      [e.place || e.country || e.area || '', e.mag ? 'M ' + e.mag : '', e.alert || ''].filter(Boolean).join(' · ');
    return `<div class="lrow" data-i="${i}"><div class="li" style="color:${k.hex}">${k.ico}</div>
      <div class="lt"><b>${e.title || k.he}</b><small>${sub}</small></div>
      <div class="lr">${e.time ? relTime(e.time) : ''}</div></div>`;
  }).join('');
  [...body.querySelectorAll('.lrow')].forEach(row => {
    row.addEventListener('click', () => {
      const e = items[+row.dataset.i];
      if (!e) return;
      closeList();
      if (e.kind === 'sat') { openSheet({ type: 'sat', data: e.sat }); flyToPoint(e.lat, e.lon, 1.9); return; }
      const hit = { type: e.kind === 'quake' ? 'quake' : 'event', data: e };
      openSheet(hit);
      flyToPoint(e.lat, e.lon, 1.6);
    });
  });
}
const listEl = $('list');
function openList() { renderList(); listEl.classList.add('open'); }
function closeList() { listEl.classList.remove('open'); }
$('listClose').addEventListener('click', closeList);

/* ============================================================
   Layers UI
   ============================================================ */
const LAYER_DEFS = [
  { id: 'planes', label: 'מטוסים', ico: '✈', count: () => planePick.length },
  { id: 'quakes', label: 'רעידות', ico: '◉', count: () => state.quakes.length },
  { id: 'storms', label: 'סופות', ico: '🌀', count: () => state.natEvents.filter(e => e.kind === 'storm').length },
  { id: 'fires', label: 'שריפות', ico: '🔥', count: () => state.natEvents.filter(e => e.kind === 'fire').length },
  { id: 'volcanoes', label: 'געש', ico: '🌋', count: () => state.natEvents.filter(e => e.kind === 'volcano').length },
  { id: 'floods', label: 'שיטפונות', ico: '💧', count: () => state.natEvents.filter(e => e.kind === 'flood' || e.kind === 'drought').length },
  { id: 'tsunami', label: 'צונאמי', ico: '🌊', count: () => state.natEvents.filter(e => e.kind === 'tsunami').length },
  { id: 'heat', label: 'חום', ico: '🌡', count: () => (state.heat ? 1 : 0) },
  { id: 'rain', label: 'גשם', ico: '🌧', count: () => (state.heat ? 1 : 0) },
  { id: 'aurora', label: 'זוהר הקוטב', ico: '🟢', count: () => (state.kp ? 'Kp ' + state.kp.kp.toFixed(1) : 0) },
  { id: 'alerts', label: 'התראות', ico: '🚨', count: () => state.sirenCount || 0, mark: () => sirenChipMark() },
  { id: 'launches', label: 'שיגורים', ico: '🚀', count: () => state.launches.length + state.launched.length },
  { id: 'sats', label: 'לוויינים', ico: '🛰', count: () => state.sats.length },
  { id: 'names', label: 'שמות', ico: '🔤', count: () => 0 },
  { id: 'night', label: 'לילה', ico: '🌓', count: () => 0 }
];
function buildChips() {
  const wrap = $('chips');
  wrap.innerHTML = LAYER_DEFS.map(l =>
    `<div class="chip ${state.layers[l.id] ? 'on' : 'off'}" data-id="${l.id}"><span class="ico">${l.ico}</span>${l.label}<span class="n" data-n="${l.id}"></span></div>`
  ).join('');
  wrap.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => toggleLayer(chip.dataset.id));
  });
}
function updateChipCounts() {
  for (const l of LAYER_DEFS) {
    const el = document.querySelector(`[data-n="${l.id}"]`);
    if (!el) continue;
    if (l.mark) { el.textContent = l.mark(); continue; }
    const v = l.count();
    el.textContent = v ? String(v) : '';
  }
}
async function toggleLayer(id) {
  if (id === 'alerts' && !SIREN_KEY) {
    sirenLockedSheet();
    sheet.classList.add('open');
    SFX.click();
    return;
  }
  if (id === 'alerts' && state.layers.alerts) {
    // already on: a second tap opens the source / status sheet instead of turning it off
    sirenSheet();
    sheet.classList.add('open');
    SFX.click();
    return;
  }
  state.layers[id] = !state.layers[id];
  const chip = document.querySelector(`.chip[data-id="${id}"]`);
  if (chip) { chip.classList.toggle('on', state.layers[id]); chip.classList.toggle('off', !state.layers[id]); }
  if (id === 'heat' || id === 'rain') {
    if (state.layers.heat || state.layers.rain) {
      if (!state.heat) {
        toast('טוען טמפרטורות מכל העולם…');
        const ok = await fetchHeat();
        if (!ok) toast('לא הצלחתי לטעון טמפרטורות');
      }
      if (state.heat) { paintHeat(); paintRain(); }
    }
  }
  if (id === 'aurora' && state.layers.aurora) {
    toast('טוען תחזית זוהר הקוטב…');
    await fetchAurora();
    toast(state.kp ? ('זוהר הקוטב · Kp ' + state.kp.kp.toFixed(1) + ' — חזק יותר ככל שה-Kp גבוה') : 'זוהר הקוטב נטען');
  }
  if (id === 'sats' && state.layers.sats && !state.sats.length) await fetchSats();
  applyLayerVisibility();
  updateLegend();
  updateChipCounts();
}
function applyLayerVisibility() {
  planeLayer.points.visible = state.layers.planes;
  quakeLayer.points.visible = state.layers.quakes;
  for (const k in evLayers) {
    let vis = false;
    if (k === 'storm') vis = state.layers.storms;
    else if (k === 'fire') vis = state.layers.fires;
    else if (k === 'volcano') vis = state.layers.volcanoes;
    else if (k === 'flood' || k === 'drought') vis = state.layers.floods;
    else if (k === 'tsunami') vis = state.layers.tsunami;
    evLayers[k].points.visible = vis;
  }
  alertLayer.points.visible = state.layers.alerts;
  launchLayer.points.visible = state.layers.launches;
  satLayer.points.visible = state.layers.sats;
  orbitGroup.visible = state.layers.sats;
  heatOverlay.mesh.visible = state.layers.heat && !!state.heat;
  rainOverlay.mesh.visible = state.layers.rain && !!state.heat;
  auroraOverlay.mesh.visible = state.layers.aurora;
  labelsEl.style.display = state.layers.names ? '' : 'none';
}
function updateLegend() {
  const parts = [];
  if (state.layers.planes) parts.push('<span><i style="background:#4ff0c0"></i>נמוך</span><span><i style="background:#5ec8ff"></i>בינוני</span><span><i style="background:#c79bff"></i>גבוה — גובה טיסה</span>');
  if (state.layers.quakes) parts.push('<span><i style="background:#5ee1a0"></i>M2.5</span><span><i style="background:#ffd166"></i>M4</span><span><i style="background:#ff9f43"></i>M5.5</span><span><i style="background:#ff5c5c"></i>M6+</span>');
  if (state.layers.heat) parts.push('<span><i style="background:#3b3ecf"></i>קר</span><span><i style="background:#6bd769"></i>נוח</span><span><i style="background:#f3962d"></i>חם</span><span><i style="background:#a01515"></i>חם מאוד</span>');
  if (state.layers.rain) parts.push('<span><i style="background:#2f7fff"></i>גשם</span>');
  if (state.layers.aurora) parts.push('<span><i style="background:#35ff9e"></i>זוהר הקוטב</span>');
  $('legend').innerHTML = parts.join('');
}

/* ============================================================
   Labels (countries + cities)
   ============================================================ */
const labelsEl = document.createElement('div');
labelsEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:4;overflow:hidden';
document.body.appendChild(labelsEl);
const labelPool = [];
for (let i = 0; i < 64; i++) {
  const d = document.createElement('div');
  d.style.cssText = 'position:absolute;left:0;top:0;font-size:11px;color:#e6f0fb;text-shadow:0 1px 4px #000,0 0 2px #000,0 0 6px rgba(0,0,0,.8);white-space:nowrap;transform:translate(-50%,-50%);opacity:0;letter-spacing:.2px;font-weight:600';
  labelsEl.appendChild(d);
  labelPool.push(d);
}
function updateLabels() {
  if (!state.layers.names) return;
  const W = window.innerWidth, H = window.innerHeight;
  const camDir = camera.position.clone().normalize();
  const cands = [];
  if (camDist < 3.1) {
    for (const c of COUNTRY_INFO) {
      const v = latLonToVec3(c.lat, c.lon, 1.002);
      const wp = v.clone().applyQuaternion(world.quaternion);
      const dot = wp.clone().normalize().dot(camDir);
      if (dot < 0.35) continue;
      cands.push({ text: c.he, v, dot, kind: 0 });
    }
  }
  if (camDist < 1.95) {
    for (const [name, lat, lon] of CITIES) {
      const v = latLonToVec3(lat, lon, 1.002);
      const wp = v.clone().applyQuaternion(world.quaternion);
      const dot = wp.clone().normalize().dot(camDir);
      if (dot < 0.4) continue;
      cands.push({ text: name, v, dot, kind: 1 });
    }
  }
  cands.sort((a, b) => b.dot - a.dot);
  const placed = [];
  for (const c of cands) {
    if (placed.length >= labelPool.length) break;
    const wp = c.v.clone().applyQuaternion(world.quaternion).project(camera);
    const x = (wp.x * 0.5 + 0.5) * W, y = (-wp.y * 0.5 + 0.5) * H;
    if (x < -40 || x > W + 40 || y < -20 || y > H + 20) continue;
    const minD = c.kind === 1 ? 34 : 26;
    let clash = false;
    for (const p of placed) {
      if (Math.abs(p.x - x) < minD && Math.abs(p.y - y) < 15) { clash = true; break; }
    }
    if (clash) continue;
    placed.push({ x, y, text: c.text, kind: c.kind });
  }
  labelPool.forEach((el, i) => {
    const c = placed[i];
    if (!c) { el.style.opacity = 0; return; }
    el.style.transform = `translate(-50%,-50%) translate(${c.x.toFixed(1)}px,${c.y.toFixed(1)}px)`;
    el.textContent = c.text;
    el.style.opacity = c.kind === 1 ? 0.95 : 0.8;
    el.style.fontSize = c.kind === 1 ? '11px' : '10.5px';
    el.style.color = c.kind === 1 ? '#ffe9a8' : '#dcebfb';
  });
}

/* ============================================================
   Toast / clock / tour / search
   ============================================================ */
let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}
const clockEl = $('clock');
function tickClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const utc = String(now.getUTCHours()).padStart(2, '0') + ':' + String(now.getUTCMinutes()).padStart(2, '0');
  clockEl.textContent = `${hh}:${mm}:${ss} · UTC ${utc}`;
}
setInterval(tickClock, 1000);
tickClock();

let tourOn = false, tourTimer = 0, tourIdx = 0;
function tourStep() {
  const items = allNotable().filter(e => e.kind !== 'sat');
  if (!items.length) { toast('אין אירועים לסיור כרגע'); stopTour(); return; }
  const e = items[tourIdx % items.length];
  tourIdx++;
  flyToPoint(e.lat, e.lon, 1.55, 1600);
  openSheet({ type: e.kind === 'quake' ? 'quake' : 'event', data: e });
}
function startTour() {
  tourOn = true;
  $('btnTour').classList.add('on');
  $('btnTour').textContent = '⏸';
  tourIdx = 0;
  tourStep();
  tourTimer = setInterval(tourStep, 9000);
  toast('סיור אוטומטי בין האירועים');
}
function stopTour() {
  tourOn = false;
  clearInterval(tourTimer);
  $('btnTour').classList.remove('on');
  $('btnTour').textContent = '▶';
}
$('btnTour').addEventListener('click', () => (tourOn ? stopTour() : startTour()));

const places = $('places');
function fillPlaces() {
  const opts = [];
  for (const c of COUNTRY_INFO) opts.push(`<option value="${c.he}">${c.name}</option>`);
  for (const [n] of CITIES) opts.push(`<option value="${n}"></option>`);
  places.innerHTML = opts.join('');
}
const searchInput = $('search');
searchInput.addEventListener('change', doSearch);
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
function doSearch() {
  const q = (searchInput.value || '').trim();
  if (!q) return;
  const c = COUNTRY_INFO.find(x => x.he === q || x.name.toLowerCase() === q.toLowerCase());
  if (c) { flyToPoint(c.lat, c.lon, 1.7); toast('טס ל' + c.he); hideSearch(); return; }
  const city = CITIES.find(x => x[0] === q);
  if (city) { flyToPoint(city[1], city[2], 1.35); toast('טס ל' + city[0]); hideSearch(); return; }
  const part = COUNTRY_INFO.find(x => x.he.includes(q) || x.name.toLowerCase().includes(q.toLowerCase()));
  if (part) { flyToPoint(part.lat, part.lon, 1.7); toast('טס ל' + part.he); hideSearch(); return; }
  toast('לא מצאתי את ' + q);
}
function showSearch() { hideAlert(); $('searchWrap').classList.add('on'); searchInput.focus(); }
function hideSearch() { $('searchWrap').classList.remove('on'); searchInput.blur(); }
$('btnSearch').addEventListener('click', () => {
  $('searchWrap').classList.contains('on') ? hideSearch() : showSearch();
});

/* ============================================================
   Buttons
   ============================================================ */
$('btnHome').addEventListener('click', () => { flyToPoint(HOME.lat, HOME.lon, 2.2); toast('חזרה לישראל'); });
$('btnList').addEventListener('click', openList);
$('btnRefresh').addEventListener('click', async () => {
  regionFetched.clear();
  toast('מרענן…');
  await Promise.all([fetchQuakes(), refreshNatural(), fetchSats(), fetchKp()]);
  const near = nextRegions({ lat: centerLat, lon: centerLon }, 2);
  for (const r of near) await fetchRegion(r, { quiet: false });
  toast('עודכן עכשיו');
});

/* ============================================================
   Data refresh orchestration
   ============================================================ */
let trackTarget = null;
async function refreshNatural() {
  const [eon, gd, ts] = await Promise.all([fetchEonet(), fetchGdacs(), fetchTsunami()]);
  state.natEvents = [...gd, ...eon, ...ts];
  rebuildEvents();
  updateChipCounts();
}

let viewFetchTimer = 0, lastFetchCenter = { lat: HOME.lat, lon: HOME.lon };
function maybeFetchForView() {
  clearTimeout(viewFetchTimer);
  viewFetchTimer = setTimeout(() => {
    const center = { lat: centerLat, lon: centerLon };
    if (haversine(center, lastFetchCenter) < 1000) return;
    lastFetchCenter = center;
    const near = nextRegions(center, 2);
    near.forEach(r => fetchRegion(r));
  }, 2200);
}


/* ============================================================
   Live action: sound, quake shockwaves, alert bar
   ============================================================ */
const SFX = (() => {
  let ctx = null, master = null;
  let muted = load('le-mute-v1', 3650 * 24 * 3600000) === true;
  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.85;
    master.connect(ctx.destination);
    return ctx;
  }
  let unlocked = false;
  function resume() {
    unlocked = true;
    const c = ensure();
    if (c && c.state === 'suspended') c.resume();
  }
  function ramp(param, t0, a, d, peak) {
    param.setValueAtTime(0.0001, t0);
    param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
    param.exponentialRampToValueAtTime(0.0001, t0 + a + d);
  }
  // deep boom, louder and lower for stronger quakes
  function boom(mag) {
    if (!unlocked) return;
    const c = ensure(); if (!c || muted) return;
    const t0 = c.currentTime + 0.01;
    const strength = Math.min(1, 0.35 + Math.max(0, mag) / 8);
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(118, t0);
    o.frequency.exponentialRampToValueAtTime(34, t0 + 0.55);
    const g = c.createGain(); ramp(g.gain, t0, 0.012, 0.9, 0.5 * strength);
    o.connect(g).connect(master); o.start(t0); o.stop(t0 + 1.15);
    const len = Math.floor(c.sampleRate * 0.55);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.4);
    const src = c.createBufferSource(); src.buffer = buf;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380 + 520 * strength;
    const g2 = c.createGain(); g2.gain.value = 0.2 * strength;
    src.connect(lp).connect(g2).connect(master); src.start(t0);
  }
  function click() {
    if (!unlocked) return;
    const c = ensure(); if (!c || muted) return;
    const t0 = c.currentTime + 0.005;
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = 680;
    const g = c.createGain(); ramp(g.gain, t0, 0.004, 0.08, 0.08);
    o.connect(g).connect(master); o.start(t0); o.stop(t0 + 0.13);
  }
  function alarm() {
    if (!unlocked) return;
    const c = ensure(); if (!c || muted) return;
    const t0 = c.currentTime + 0.02;
    for (let k = 0; k < 3; k++) {
      const o = c.createOscillator(); o.type = 'square';
      o.frequency.setValueAtTime(760, t0 + k * 0.34);
      o.frequency.linearRampToValueAtTime(520, t0 + k * 0.34 + 0.28);
      const g = c.createGain();
      ramp(g.gain, t0 + k * 0.34, 0.01, 0.26, 0.14);
      o.connect(g).connect(master); o.start(t0 + k * 0.34); o.stop(t0 + k * 0.34 + 0.32);
    }
  }
  function setMuted(m) {
    muted = !!m;
    store('le-mute-v1', muted);
    if (master) master.gain.value = muted ? 0 : 0.85;
    const b = $('btnSound');
    if (b) { b.textContent = muted ? '🔇' : '🔊'; b.classList.toggle('on', !muted); }
  }
  return { resume, boom, click, alarm, setMuted, get muted() { return muted; } };
})();

/* --- expanding shockwave rings on the globe --- */
const shockGroup = new THREE.Group();
world.add(shockGroup);
const shocks = [];
const RING_GEO = new THREE.RingGeometry(0.9, 1, 64);
function spawnShock(lat, lon, mag) {
  if (shocks.length >= 10) {
    const old = shocks.shift();
    shockGroup.remove(old.m); old.m.material.dispose();
  }
  const mat = new THREE.MeshBasicMaterial({
    color: magColor(mag), transparent: true, opacity: 0.9,
    side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const m = new THREE.Mesh(RING_GEO, mat);
  m.position.copy(latLonToVec3(lat, lon, 1.009));
  m.lookAt(0, 0, 0);
  const s0 = 0.006 + Math.max(0, mag) * 0.003;
  m.scale.setScalar(s0);
  shockGroup.add(m);
  shocks.push({ m, t0: performance.now(), life: 1700 + Math.max(0, mag) * 180, s0, s1: s0 + 0.022 + Math.max(0, mag) * 0.0075 });
}
function updateShocks(t) {
  for (let i = shocks.length - 1; i >= 0; i--) {
    const s = shocks[i];
    const p = (t - s.t0) / s.life;
    if (p >= 1) {
      shockGroup.remove(s.m); s.m.material.dispose(); shocks.splice(i, 1); continue;
    }
    const e = 1 - Math.pow(1 - p, 2.2);
    s.m.scale.setScalar(s.s0 + (s.s1 - s.s0) * e);
    s.m.material.opacity = 0.85 * Math.pow(1 - p, 1.6);
  }
}

/* --- live alert bar for new strong quakes --- */
const seenQuakeIds = new Set();
const alertDismissed = new Set();
const ALERT_MIN_MAG = 4.0, ALERT_MAX_AGE = 90 * 60000, RING_MAX_AGE = 15 * 60000;
let alertQuakeId = null, alertHideTimer = 0;

function showAlert(q) {
  const bar = $('alertbar'); if (!bar) return;
  if (state.alerts && state.alerts.length) return;   // a real emergency alert owns the top of the screen
  alertQuakeId = q.id;
  bar._q = q;
  $('alertTxt').innerHTML = `<b>רעידת אדמה M${q.mag.toFixed(1)}</b> · ${q.place} · ${relTime(q.time)}`;
  bar.classList.add('on');
  const ck = $('clock'); if (ck) ck.style.opacity = '0';
  clearTimeout(alertHideTimer);
  alertHideTimer = setTimeout(() => hideAlert(), 14000);
}
function hideAlert() {
  const bar = $('alertbar'); if (bar) bar.classList.remove('on');
  const ck = $('clock'); if (ck) ck.style.opacity = '';
  alertQuakeId = null;
  clearTimeout(alertHideTimer);
}

function onQuakesUpdated() {
  const now = Date.now();
  const fresh = state.quakes.filter(q => !seenQuakeIds.has(q.id));
  state.quakes.forEach(q => seenQuakeIds.add(q.id));

  const recent = fresh
    .filter(q => now - q.time < RING_MAX_AGE)
    .sort((a, b) => a.time - b.time)
    .slice(-4);
  for (const q of recent) {
    spawnShock(q.lat, q.lon, q.mag);
    if (q.mag >= 3.5) SFX.boom(q.mag);
  }

  const cand = fresh
    .filter(q => q.mag >= ALERT_MIN_MAG && now - q.time < ALERT_MAX_AGE && !alertDismissed.has(q.id))
    .sort((a, b) => b.mag - a.mag)[0];
  if (cand) {
    showAlert(cand);
    if (cand.mag >= 5) SFX.boom(cand.mag + 1);
  } else if (alertQuakeId) {
    const still = state.quakes.find(q => q.id === alertQuakeId);
    if (!still || now - still.time > ALERT_MAX_AGE) hideAlert();
  }
}

(function wireLiveAction() {
  SFX.setMuted(SFX.muted);
  const bs = $('btnSound');
  if (bs) bs.addEventListener('click', () => { SFX.setMuted(!SFX.muted); if (!SFX.muted) SFX.click(); });
  const go = $('alertGo'), x = $('alertX');
  if (go) go.addEventListener('click', () => {
    const bar = $('alertbar'); const q = bar && bar._q;
    if (!q) return;
    flyToPoint(q.lat, q.lon, 1.5);
    openSheet({ type: 'quake', data: q });
    hideAlert();
  });
  if (x) x.addEventListener('click', () => {
    const bar = $('alertbar'); const q = bar && bar._q;
    if (q) alertDismissed.add(q.id);
    hideAlert();
  });
  window.addEventListener('pointerdown', () => SFX.resume(), { once: true, capture: true });
})();

/* ============================================================
   Frame loop
   ============================================================ */
const sunVec = new THREE.Vector3();
let lastT = performance.now(), labelTick = 0, satTick = 0;
function frame(t) {
  const dtMs = Math.min(60, t - lastT);
  lastT = t;
  const dt = dtMs / 16.67;

  if (flyTo) {
    const k = clamp((t - flyTo.t0) / flyTo.ms, 0, 1);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    centerLat = flyTo.lat0 + (flyTo.lat1 - flyTo.lat0) * e;
    centerLon = flyTo.lon0 + (flyTo.lon1 - flyTo.lon0) * e;
    camDist = flyTo.d0 + (flyTo.d1 - flyTo.d0) * e;
    camTarget = flyTo.d1;
    if (k >= 1) flyTo = null;
  } else if (!dragging) {
    if (Math.abs(velLon) > 0.001 || Math.abs(velLat) > 0.001) {
      centerLon += velLon * dt;
      centerLat += velLat * dt;
      const decay = Math.pow(0.93, dt);
      velLon *= decay; velLat *= decay;
    }
  }
  centerLat = clamp(centerLat, -85, 85);
  if (centerLon > 180) centerLon -= 360;
  if (centerLon < -180) centerLon += 360;
  if (!flyTo) camDist += (camTarget - camDist) * Math.min(1, 0.16 * dt);
  camera.position.z = camDist;
  camera.lookAt(0, 0, 0);

  applyOrientation();

  const s = sunDir(Date.now());
  sunVec.copy(latLonToVec3(s.lat, s.lon)).applyQuaternion(world.quaternion);
  globeMat.uniforms.uSun.value.copy(sunVec);
  globeMat.uniforms.uNight.value = state.layers.night ? 1 : 0;

  const tt = t / 1000;
  quakeLayer.mat.uniforms.uTime.value = tt;
  for (const k in evLayers) evLayers[k].mat.uniforms.uTime.value = tt;

  if (planeDirty) rebuildPlanes();
  if (launchDirty) rebuildLaunches();
  if (quakeDirty) rebuildQuakes();
  updateShocks(t);
  if (alertDirty) rebuildAlerts();

  if (state.layers.sats && state.sats.length) {
    if (t - satTick > 700) { rebuildSats(); satTick = t; }
  }
  if (t - labelTick > 160) { updateLabels(); labelTick = t; }

  if (trackTarget) {
    const p = state.planes.get(trackTarget);
    if (p && t - (frame._tt || 0) > 6000) { frame._tt = t; flyToPoint(p.lat, p.lon, 1.5, 2000); }
  }

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const s = Math.min(window.innerHeight / 800, 1.7);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const all = [planeLayer, quakeLayer, satLayer, ...Object.values(evLayers)];
  for (const L of all) { L.mat.uniforms.uScale.value = s; L.mat.uniforms.uDpr.value = dpr; }
});

/* ============================================================
   Boot
   ============================================================ */
async function boot() {
  state.natEvents = [];
  window.__le = state;
  window.__leDbg = { fetchHeat, paintHeat, paintRain, fetchAurora, fetchKp, fetchTsunami, refreshNatural, fetchSats };
  window.__leLive = { shocks, spawnShock, onQuakesUpdated, SFX, showAlert, hideAlert, planePick: () => planePick, launchPick: () => launchPick, updateLaunchBar, applyLaunches, setAlerts: (a) => { state.alerts = a; state.sirenCount = a.reduce((n,x)=>n+x.cities.filter(c=>c.lat!=null).length,0); state.sirenAt = Date.now(); state.sirenStatus = 'ok'; alertDirty = true; refreshSirenUI(); if (a.length) showSirenBar(); else hideSirenBar(); }, sirenState, sirenStatusText, sirenSheet, sirenLockedSheet, refreshSirenUI, alertPick: () => alertPick };
  if (!SIREN_KEY) state.layers.alerts = false;
  applyOrientation();
  buildChips();
  fillPlaces();
  updateLegend();
  applyLayerVisibility();

  // instant heat if cached
  const cachedHeat = load('heat-v1', 6 * 3600000);
  if (cachedHeat) { state.heat = cachedHeat; paintHeat(); paintRain(); }

  requestAnimationFrame(frame);

  const first = nextRegions({ lat: HOME.lat, lon: HOME.lon }, 2);
  await Promise.all([
    fetchQuakes().then(() => { quakeDirty = true; }),
    refreshNatural(),
    fetchSats(),
    fetchLaunches(),
    fetchSiren(),
    fetchKp(),
    first[0] ? fetchRegion(first[0]) : Promise.resolve(0)
  ]);
  if (first[1]) setTimeout(() => fetchRegion(first[1]), 12000);

  updateChipCounts();
  setTimeout(() => $('loader').classList.add('hide'), 350);
  toast('הקש על נקודה לפרטים · גרור לסיבוב · צבוט לזום');

  setInterval(() => { fetchQuakes(); }, 60000);
  setInterval(() => { refreshNatural(); }, 900000);
  setInterval(() => { fetchTsunami().then(list => { const others = state.natEvents.filter(e => e.kind !== 'tsunami'); state.natEvents = [...others, ...list]; rebuildEvents(); updateChipCounts(); }); }, 600000);
  setInterval(() => { fetchKp(); if (state.layers.aurora) fetchAurora(); }, 1800000);
  setInterval(() => { fetchSats(); }, 6 * 3600000);
  setInterval(() => { fetchLaunches(); }, 45 * 60000);
  setInterval(() => { if (SIREN_KEY && !document.hidden) fetchSiren(); }, SIREN_POLL_MS);
  setInterval(refreshSirenUI, 3000);
  setInterval(updateSirenBarTime, 1000);
  setInterval(() => {
    if (state.layers.heat || state.layers.rain) {
      fetchHeat().then(ok => { if (ok) { paintHeat(); paintRain(); } });
    }
  }, 5400000);
  setInterval(() => {
    const near = nextRegions({ lat: centerLat, lon: centerLon }, 1);
    if (near.length) fetchRegion(near[0]);
  }, 45000);
  setInterval(() => { if (planeDirty === false) planeDirty = true; }, 20000);
  setInterval(updateChipCounts, 5000);
}
boot();
