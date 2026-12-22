// 小さな計算の道具。

export const TAU = Math.PI * 2;
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** a から b にかけて、0 から 1 へなめらかに */
export const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** 負の数でも 0..n に収まる余り */
export const mod = (a: number, n: number) => ((a % n) + n) % n;
