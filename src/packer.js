// Lógica pura (sem Three.js): classificação por volume, sorteio de caixas
// e algoritmo de empilhamento sobre um mapa de alturas (heightmap).

export const CELL = 0.05; // resolução da grade (m)
export const EPS = 1e-4;

// Limiares de volume (m³). Vermelha: V > X | Verde: Y < V <= X | Azul: V <= Y
export const LIMITS = { X: 0.03, Y: 0.01 };

// Fração mínima da base que precisa estar apoiada para a caixa ser estável
export const SUPPORT_MIN = 0.7;

// rank: quanto maior, mais "pesada" (vai por baixo)
export const COLORS = {
  red:   { key: 'red',   name: 'vermelha', hex: 0xe53935, rank: 3 },
  green: { key: 'green', name: 'verde',    hex: 0x43a047, rank: 2 },
  blue:  { key: 'blue',  name: 'azul',     hex: 0x1e88e5, rank: 1 },
};

export function classifyVolume(v, limits = LIMITS) {
  if (v > limits.X) return COLORS.red;
  if (v > limits.Y) return COLORS.green;
  return COLORS.blue;
}

const rndInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/** Caixa com largura, altura e profundidade aleatórias (múltiplos de CELL). */
export function randomBox() {
  const w = rndInt(3, 9) * CELL; // 15–45 cm
  const d = rndInt(3, 9) * CELL; // 15–45 cm
  const h = rndInt(2, 8) * CELL; // 10–40 cm
  const volume = w * h * d;
  return { w, h, d, volume, color: classifyVolume(volume) };
}

export class Container {
  constructor({ width, depth, maxHeight }) {
    this.width = width;
    this.depth = depth;
    this.maxHeight = maxHeight;
    this.cols = Math.round(width / CELL);
    this.rows = Math.round(depth / CELL);
    this.reset();
  }

  reset() {
    const n = this.cols * this.rows;
    this.top = new Float32Array(n);   // altura do topo em cada célula
    this.rank = new Uint8Array(n);    // rank da caixa que forma o topo
    this.boxes = [];
    this.usedVolume = 0;
  }

  get volume() {
    return this.width * this.depth * this.maxHeight;
  }

  /**
   * Procura onde a caixa cabe respeitando:
   *  - apoio mínimo (SUPPORT_MIN) e limite de altura;
   *  - regra de cores: só pode ficar sobre caixa de rank >= ao seu
   *    (mesma cor; azul sobre verde/vermelha; verde sobre vermelha).
   * Prefere o nível mais baixo, depois o canto (cabine) mais próximo.
   * Retorna { ok:true, ...slot } ou { ok:false, reason:'color'|'height'|'space' }.
   */
  findSlot(box) {
    const orientations = [{ sx: box.w, sz: box.d, rotated: false }];
    if (Math.abs(box.w - box.d) > EPS) {
      orientations.push({ sx: box.d, sz: box.w, rotated: true });
    }

    let best = null;
    let bestScore = Infinity;
    const fail = { color: false, height: false };

    for (const o of orientations) {
      const cw = Math.round(o.sx / CELL);
      const cd = Math.round(o.sz / CELL);
      if (cw > this.cols || cd > this.rows) continue;

      for (let c = 0; c <= this.cols - cw; c++) {
        for (let r = 0; r <= this.rows - cd; r++) {
          let maxH = 0;
          for (let rr = r; rr < r + cd; rr++) {
            for (let cc = c; cc < c + cw; cc++) {
              const h = this.top[rr * this.cols + cc];
              if (h > maxH) maxH = h;
            }
          }

          if (maxH > EPS) {
            let supported = 0;
            let minRank = 99;
            for (let rr = r; rr < r + cd; rr++) {
              for (let cc = c; cc < c + cw; cc++) {
                const i = rr * this.cols + cc;
                if (Math.abs(this.top[i] - maxH) < EPS) {
                  supported++;
                  if (this.rank[i] < minRank) minRank = this.rank[i];
                }
              }
            }
            if (supported / (cw * cd) < SUPPORT_MIN) continue;      // instável
            if (minRank < box.color.rank) { fail.color = true; continue; } // regra de cor
          }

          if (maxH + box.h > this.maxHeight + EPS) { fail.height = true; continue; }

          const score = maxH * 1e6 + c * 100 + r;
          if (score < bestScore) {
            bestScore = score;
            best = { ok: true, col: c, row: r, cw, cd, y: maxH, sx: o.sx, sy: box.h, sz: o.sz, rotated: o.rotated };
          }
        }
      }
    }

    if (best) return best;
    return { ok: false, reason: fail.color ? 'color' : fail.height ? 'height' : 'space' };
  }

  place(box, slot) {
    const topY = slot.y + slot.sy;
    for (let rr = slot.row; rr < slot.row + slot.cd; rr++) {
      for (let cc = slot.col; cc < slot.col + slot.cw; cc++) {
        const i = rr * this.cols + cc;
        this.top[i] = topY;
        this.rank[i] = box.color.rank;
      }
    }
    this.boxes.push({ color: box.color, col: slot.col, row: slot.row, cw: slot.cw, cd: slot.cd, y: slot.y, h: slot.sy });
    this.usedVolume += box.volume;
  }

  /** Centro da caixa no espaço local do contêiner (origem no centro da base). */
  toLocal(slot) {
    return {
      x: (slot.col + slot.cw / 2) * CELL - this.width / 2,
      y: slot.y + slot.sy / 2,
      z: (slot.row + slot.cd / 2) * CELL - this.depth / 2,
    };
  }
}