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