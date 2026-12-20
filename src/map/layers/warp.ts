// 第Ⅵ層の「空間の曲がり」。view 座標の点を、半径 uR の球の中へ押し込める。
// uK = 0 で恒等、uK = 1 で r → R·tanh(r/R)。中心の近くはほとんど変わらず、遠くのものほど球の縁へ詰め込まれる。
// 平らな格子がこの写像で曲がっていくと、やがて第Ⅶ層の双曲空間（ポアンカレ球）と見分けがつかなくなる。

export const warpGlsl = /* glsl */ `
uniform float uK; uniform float uR;
vec3 warp(vec3 p, out float s) {
  float r = length(p);
  s = 1.0;
  if (uK < 1e-4 || r < 1e-7) return p;
  float th = tanh(min(r / uR, 12.0));
  float f = mix(r, uR * th, uK);
  s = mix(1.0, 1.0 - th * th, uK);
  return p * (f / r);
}`;

export function warpJs(x: number, y: number, z: number, k: number, R: number): [number, number, number] {
  const r = Math.hypot(x, y, z);
  if (k < 1e-4 || r < 1e-9) return [x, y, z];
  const f = r + (R * Math.tanh(Math.min(r / R, 12)) - r) * k;
  return [x * f / r, y * f / r, z * f / r];
}
