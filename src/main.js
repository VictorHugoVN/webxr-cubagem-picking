import * as THREE from 'three';
import { ARButton } from 'three/addons/webxr/ARButton.js';
import { Container, randomBox, LIMITS } from './packer.js';

/* ------------------------------------------------------------------ *
 *  Configuração dos dois módulos
 * ------------------------------------------------------------------ */
const MODES = {
  cubagem: { kind: 'pallet', width: 1.2, depth: 0.8, maxHeight: 1.0, thing: 'o palete' },
  picking: { kind: 'truck',  width: 1.6, depth: 0.9, maxHeight: 0.9, thing: 'a caçamba' },
};

const REASONS = {
  color:  (b) => `Não é possível empilhar: a caixa ${b.color.name} não pode ficar sobre uma caixa de cor "mais leve". Ordem de baixo para cima: vermelha → verde → azul.`,
  height: () => 'Não é possível empilhar: altura máxima da carga atingida.',
  space:  () => 'Não é possível empilhar: sem espaço/apoio suficiente para esta caixa.',
};

/* ------------------------------------------------------------------ *
 *  DOM
 * ------------------------------------------------------------------ */
const $ = (id) => document.getElementById(id);
const el = {
  overlay: $('overlay'), toast: $('toast'), card: $('card'), stats: $('stats'),
  btnA: $('btnA'), btnB: $('btnB'), btnNext: $('btnNext'), btnMove: $('btnMove'),
  btnClear: $('btnClear'), btnExit: $('btnExit'),
};
// Toques na UI não devem virar "select" do XR (que empilharia caixas)
document.querySelectorAll('#overlay .ui').forEach((n) =>
  n.addEventListener('beforexrselect', (e) => e.preventDefault()));

const f3 = (v) => v.toFixed(3).replace('.', ',');
$('legend').innerHTML = `
  <h2>Regras</h2>
  <ul>
    <li>Cor pelo volume V (m³): <span class="dot red"></span>vermelha V &gt; ${f3(LIMITS.X)} ·
        <span class="dot green"></span>verde ${f3(LIMITS.Y)} &lt; V ≤ ${f3(LIMITS.X)} ·
        <span class="dot blue"></span>azul V ≤ ${f3(LIMITS.Y)}</li>
    <li>Pode empilhar sobre a mesma cor; azul sobre verde ou vermelha; verde sobre vermelha.</li>
    <li>Caixa precisa de pelo menos 70% de apoio e respeitar a altura máxima.</li>
  </ul>`;
if (!navigator.xr) {
  $('support').textContent = 'Este navegador não expõe a WebXR Device API. Use Chrome no Android (com Google Play Services para RA).';
}

/* ------------------------------------------------------------------ *
 *  Three.js + WebXR
 * ------------------------------------------------------------------ */
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.01, 20);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8888a0, 1.7));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(1, 3, 2);
scene.add(sun);

// Reticle do hit-test
const reticle = new THREE.Mesh(
  new THREE.RingGeometry(0.12, 0.15, 40).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
);
reticle.matrixAutoUpdate = false;
reticle.visible = false;
scene.add(reticle);

// "world" = origem do contêiner; segue o reticle até ser fixado e depois
// fica preso a uma Anchor (quando disponível) para não derivar.
const world = new THREE.Group();
world.matrixAutoUpdate = false;
world.visible = false;
scene.add(world);
const stage = new THREE.Group();
world.add(stage);

let visual = null;       // { group, edgesMat }
let boxesGroup = null;
let guideGroup = null;
let hitTestSource = null;
let reticleOK = false;

const state = {
  mode: 'cubagem',
  container: null,
  placing: true,
  wantAnchor: false,
  anchor: null,
  pending: null,   // picking: { box, slot }
  info: null,      // última caixa p/ o cartão { box, slot, status }
  ghost: null,
  rejected: 0,
  flashUntil: 0,
  anims: [],
};

/* ------------------------------------------------------------------ *
 *  Construção visual
 * ------------------------------------------------------------------ */
function disposeGroup(g) {
  g.traverse((o) => {
    o.geometry?.dispose();
    if (o.material) [].concat(o.material).forEach((m) => m.dispose());
  });
  g.clear();
}

function buildVisual(cfg) {
  const { width: W, depth: D, maxHeight: H } = cfg;
  const g = new THREE.Group();

  if (cfg.kind === 'pallet') {
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(W, 0.12, D),
      new THREE.MeshStandardMaterial({ color: 0xb08968, roughness: 0.9 }),
    );
    slab.position.y = -0.06;
    g.add(slab);
  } else {
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(W, 0.04, D),
      new THREE.MeshStandardMaterial({ color: 0x546e7a, roughness: 0.8 }),
    );
    floor.position.y = -0.02;
    g.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x90a4ae, transparent: true, opacity: 0.25, side: THREE.DoubleSide,
    });
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.03, H, D), wallMat);
    cab.position.set(-W / 2 - 0.015, H / 2, 0);
    g.add(cab);
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.03), wallMat);
      side.position.set(0, H / 2, s * (D / 2 + 0.015));
      g.add(side);
    }
    const tail = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.006, D),
      new THREE.MeshBasicMaterial({ color: 0xffc107 }),
    );
    tail.position.set(W / 2, 0.003, 0); // faixa da traseira (abertura)
    g.add(tail);
  }

  // Grade de 10 cm no piso
  const pts = [];
  for (let x = -W / 2; x <= W / 2 + 1e-6; x += 0.1) pts.push(x, 0.003, -D / 2, x, 0.003, D / 2);
  for (let z = -D / 2; z <= D / 2 + 1e-6; z += 0.1) pts.push(-W / 2, 0.003, z, W / 2, 0.003, z);
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 })));

  // Volume útil (cubagem) em wireframe
  const edgesMat = new THREE.LineBasicMaterial({ color: 0x7dd3fc });
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, D)), edgesMat);
  edges.position.y = H / 2;
  g.add(edges);

  return { group: g, edgesMat };
}

function makeBoxMesh(hex, sx, sy, sz) {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.6 }));
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x111111 })));
  return mesh;
}

/* ------------------------------------------------------------------ *
 *  HUD
 * ------------------------------------------------------------------ */
let toastTimer;
function toast(msg, kind = 'info', ms = 3500) {
  el.toast.textContent = msg;
  el.toast.className = `ui ${kind}`;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, ms);
}

const cm = (v) => Math.round(v * 100);
function boxDesc(b) {
  return `<span class="dot ${b.color.key}"></span><b>${b.color.name}</b> ${cm(b.w)}×${cm(b.h)}×${cm(b.d)} cm · V = ${f3(b.volume)} m³`;
}

function cardHtml() {
  const cfg = MODES[state.mode];
  const i = state.info;
  if (state.placing) return `<b>Aponte para o chão ou mesa.</b><br>Toque para fixar ${cfg.thing}.`;
  if (!i) return state.mode === 'cubagem' ? 'Toque na tela para empilhar uma caixa.' : 'Toque para sortear a próxima caixa.';
  const d = boxDesc(i.box);
  if (i.status === 'placed') return `${d}<br>Empilhada ✔ (altura ${cm(i.slot.y)} cm)`;
  if (i.status === 'guide') return `${d}<br><b>Coloque no local destacado</b> e toque para confirmar.`;
  if (i.status === 'rejected') return `${d}<br><span class="bad-text">NÃO É POSSÍVEL EMPILHAR</span>`;
  return `${d}<br>Descartada.`;
}

function refreshHud() {
  const c = state.container;
  const n = { red: 0, green: 0, blue: 0 };
  c.boxes.forEach((b) => n[b.color.key]++);
  const pct = ((100 * c.usedVolume) / c.volume).toFixed(1).replace('.', ',');
  el.stats.innerHTML =
    `Ocupação <b>${pct}%</b> · ${c.boxes.length} caixas · ` +
    `<span class="dot red"></span>${n.red} <span class="dot green"></span>${n.green} <span class="dot blue"></span>${n.blue}` +
    ` · ${state.rejected} recusada(s)`;
  el.card.innerHTML = cardHtml();
  el.btnA.classList.toggle('on', state.mode === 'cubagem');
  el.btnB.classList.toggle('on', state.mode === 'picking');
  el.btnNext.disabled = state.placing;
}