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