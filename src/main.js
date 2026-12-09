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

/* ------------------------------------------------------------------ *
 *  Fluxo dos módulos
 * ------------------------------------------------------------------ */
function startMode(mode) {
  state.mode = mode;
  const cfg = MODES[mode];
  disposeGroup(stage);
  state.container = new Container(cfg);
  visual = buildVisual(cfg);
  boxesGroup = new THREE.Group();
  guideGroup = new THREE.Group();
  stage.add(visual.group, boxesGroup, guideGroup);
  state.pending = null;
  state.info = null;
  state.ghost = null;
  state.rejected = 0;
  state.anims.length = 0;
  beginPlacing();
}

function beginPlacing() {
  state.placing = true;
  state.wantAnchor = false;
  state.anchor?.delete();
  state.anchor = null;
  refreshHud();
}

function confirmPlacement() {
  state.placing = false;
  state.wantAnchor = true; // a Anchor é criada no próximo frame
  reticle.visible = false;
  toast(`${MODES[state.mode].thing[0].toUpperCase()}${MODES[state.mode].thing.slice(1)} fixado${state.mode === 'picking' ? 'a' : ''}.`, 'ok', 1800);
  refreshHud();
}

function clearGuide() {
  disposeGroup(guideGroup);
  state.ghost = null;
}

function commit(box, slot) {
  state.container.place(box, slot);
  const p = state.container.toLocal(slot);
  const mesh = makeBoxMesh(box.color.hex, slot.sx, slot.sy, slot.sz);
  mesh.position.set(p.x, p.y + 0.3, p.z);
  boxesGroup.add(mesh);
  state.anims.push({ mesh, toY: p.y, t0: performance.now() });
  state.info = { box, slot, status: 'placed' };
}

function showGuide(box, slot) {
  const p = state.container.toLocal(slot);
  const ghost = makeBoxMesh(box.color.hex, slot.sx, slot.sy, slot.sz);
  ghost.material.transparent = true;
  ghost.material.opacity = 0.5;
  ghost.position.set(p.x, p.y, p.z);
  guideGroup.add(ghost);
  state.ghost = ghost;
  state.info = { box, slot, status: 'guide' };
}

function reject(box, slot) {
  const cfg = MODES[state.mode];
  state.rejected++;
  state.flashUntil = performance.now() + 1500;
  state.info = { box, slot, status: 'rejected' };

  // Caixa recusada fica "flutuando" ao lado, destacada em rosa
  const geo = new THREE.BoxGeometry(box.w, box.h, box.d);
  const mark = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff2d95, transparent: true, opacity: 0.3 }));
  mark.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xff2d95 })));
  mark.position.set(cfg.width / 2 + 0.3 + box.w / 2, box.h / 2, 0);
  guideGroup.add(mark);

  navigator.vibrate?.(150);
  toast(REASONS[slot.reason](box), 'bad', 5000);
}

// Cubagem: toque = sorteia e empilha. Picking: toque 1 = guia, toque 2 = confirma.
function drawBox() {
  clearGuide();
  const box = randomBox();
  const slot = state.container.findSlot(box);
  if (state.mode === 'cubagem') {
    slot.ok ? commit(box, slot) : reject(box, slot);
  } else {
    state.pending = { box, slot };
    slot.ok ? showGuide(box, slot) : reject(box, slot);
  }
  refreshHud();
}

function confirmPending() {
  const p = state.pending;
  if (!p) return drawBox();
  clearGuide();
  state.pending = null;
  if (p.slot.ok) {
    commit(p.box, p.slot);
  } else {
    state.info = { ...state.info, status: 'discarded' };
    toast('Caixa descartada. Toque para sortear a próxima.', 'info', 2000);
  }
  refreshHud();
}

function onSelect() {
  if (!renderer.xr.isPresenting) return;
  if (state.placing) {
    if (reticleOK) confirmPlacement();
    return;
  }
  state.mode === 'picking' ? confirmPending() : drawBox();
}
renderer.xr.getController(0).addEventListener('select', onSelect);
scene.add(renderer.xr.getController(0));

el.btnA.addEventListener('click', () => startMode('cubagem'));
el.btnB.addEventListener('click', () => startMode('picking'));
el.btnNext.addEventListener('click', () => { if (!state.placing) drawBox(); });
el.btnMove.addEventListener('click', beginPlacing);
el.btnClear.addEventListener('click', () => startMode(state.mode));
el.btnExit.addEventListener('click', () => renderer.xr.getSession()?.end());

/* ------------------------------------------------------------------ *
 *  Sessão WebXR (immersive-ar + hit-test + dom-overlay + anchors)
 * ------------------------------------------------------------------ */
const arButton = ARButton.createButton(renderer, {
  requiredFeatures: ['hit-test'],
  optionalFeatures: ['dom-overlay', 'anchors'],
  domOverlay: { root: el.overlay },
});
Object.assign(arButton.style, {
  position: 'static', left: 'auto', bottom: 'auto', width: 'auto',
  padding: '14px 28px', fontSize: '16px', borderRadius: '10px',
});
$('start').appendChild(arButton);

renderer.xr.addEventListener('sessionstart', async () => {
  const session = renderer.xr.getSession();
  //el.overlay.style.display = 'block';
  startMode(state.mode);
  try {
    const viewer = await session.requestReferenceSpace('viewer');
    hitTestSource = await session.requestHitTestSource({ space: viewer });
  } catch (err) {
    toast('Falha ao iniciar o hit-test: ' + err.message, 'bad', 8000);
  }
});

renderer.xr.addEventListener('sessionend', () => {
  hitTestSource?.cancel();
  hitTestSource = null;
  state.anchor = null;
  reticle.visible = false;
  world.visible = false;
  //el.overlay.style.display = 'none';
});

/* ------------------------------------------------------------------ *
 *  Loop de render
 * ------------------------------------------------------------------ */
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

function render(_t, frame) {
  const now = performance.now();

  if (frame) {
    const refSpace = renderer.xr.getReferenceSpace();

    if (hitTestSource) {
      const results = frame.getHitTestResults(hitTestSource);
      reticleOK = false;
      if (results.length) {
        const pose = results[0].getPose(refSpace);
        // só superfícies horizontais (normal apontando para cima)
        if (pose && pose.transform.matrix[5] > 0.9) {
          reticleOK = true;
          reticle.matrix.fromArray(pose.transform.matrix);
        }
      }
      reticle.visible = state.placing && reticleOK;
      if (state.placing) {
        world.visible = reticleOK;
        if (reticleOK) {
          world.matrix.copy(reticle.matrix);
          world.matrixWorldNeedsUpdate = true;
        }
      }
    }

    // Fixa o contêiner com uma Anchor na pose onde o usuário confirmou
    if (state.wantAnchor && frame.createAnchor) {
      state.wantAnchor = false;
      world.matrix.decompose(_p, _q, _s);
      frame.createAnchor(new XRRigidTransform(
        { x: _p.x, y: _p.y, z: _p.z },
        { x: _q.x, y: _q.y, z: _q.z, w: _q.w },
      ), refSpace).then((a) => { state.anchor = a; }).catch(() => {});
    }
    if (!state.placing && state.anchor && frame.trackedAnchors?.has(state.anchor)) {
      const pose = frame.getPose(state.anchor.anchorSpace, refSpace);
      if (pose) {
        world.matrix.fromArray(pose.transform.matrix);
        world.matrixWorldNeedsUpdate = true;
      }
    }
  }

  // Animações: queda das caixas, pulso do guia, flash de recusa
  for (let i = state.anims.length - 1; i >= 0; i--) {
    const a = state.anims[i];
    const k = Math.min(1, (now - a.t0) / 280);
    a.mesh.position.y = a.toY + 0.3 * (1 - k) * (1 - k);
    if (k >= 1) state.anims.splice(i, 1);
  }
  if (state.ghost) state.ghost.material.opacity = 0.35 + 0.2 * Math.sin(now / 180);
  if (visual) visual.edgesMat.color.set(now < state.flashUntil ? 0xff2d95 : 0x7dd3fc);

  renderer.render(scene, camera);
}
renderer.setAnimationLoop(render);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});