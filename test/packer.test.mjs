import test from 'node:test';
import assert from 'node:assert/strict';
import { Container, COLORS, classifyVolume, randomBox, EPS } from '../src/packer.js';

const mk = (color, w = 0.15, h = 0.1, d = 0.15) => ({ w, h, d, volume: w * h * d, color });
const small = () => new Container({ width: 0.15, depth: 0.15, maxHeight: 1 });

function put(c, box) {
  const s = c.findSlot(box);
  assert.ok(s.ok, 'deveria caber');
  c.place(box, s);
  return s;
}

test('classificação por volume', () => {
  assert.equal(classifyVolume(0.05), COLORS.red);
  assert.equal(classifyVolume(0.02), COLORS.green);
  assert.equal(classifyVolume(0.005), COLORS.blue);
});

test('mesma cor empilha', () => {
  for (const col of Object.values(COLORS)) {
    const c = small();
    put(c, mk(col));
    const s = put(c, mk(col));
    assert.ok(Math.abs(s.y - 0.1) < EPS);
  }
});

test('azul sobre verde/vermelha e verde sobre vermelha', () => {
  let c = small(); put(c, mk(COLORS.red));   assert.ok(c.findSlot(mk(COLORS.blue)).ok);
  c = small();     put(c, mk(COLORS.green)); assert.ok(c.findSlot(mk(COLORS.blue)).ok);
  c = small();     put(c, mk(COLORS.red));   assert.ok(c.findSlot(mk(COLORS.green)).ok);
});

test('regra de cor violada é recusada', () => {
  let c = small(); put(c, mk(COLORS.blue));
  assert.deepEqual(c.findSlot(mk(COLORS.red)),   { ok: false, reason: 'color' });
  assert.deepEqual(c.findSlot(mk(COLORS.green)), { ok: false, reason: 'color' });
  c = small(); put(c, mk(COLORS.green));
  assert.deepEqual(c.findSlot(mk(COLORS.red)),   { ok: false, reason: 'color' });
});

test('limite de altura', () => {
  const c = new Container({ width: 0.15, depth: 0.15, maxHeight: 0.15 });
  put(c, mk(COLORS.red));
  assert.deepEqual(c.findSlot(mk(COLORS.red)), { ok: false, reason: 'height' });
});

test('estresse: nenhuma caixa viola regra de cor nem altura', () => {
  const c = new Container({ width: 1.2, depth: 0.8, maxHeight: 1.0 });
  for (let n = 0; n < 400; n++) {
    const b = randomBox();
    const s = c.findSlot(b);
    if (s.ok) c.place(b, s);
  }
  assert.ok(c.boxes.length > 10);
  for (const b of c.boxes) {
    assert.ok(b.y + b.h <= c.maxHeight + EPS);
    if (b.y < EPS) continue;
    for (const a of c.boxes) {
      const overlap = a.col < b.col + b.cw && b.col < a.col + a.cw && a.row < b.row + b.cd && b.row < a.row + a.cd;
      if (overlap && Math.abs(a.y + a.h - b.y) < EPS) {
        assert.ok(a.color.rank >= b.color.rank, 'caixa sobre cor de rank menor');
      }
    }
  }
});
