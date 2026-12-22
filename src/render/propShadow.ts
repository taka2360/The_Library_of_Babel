import * as THREE from 'three';
import { P, lampPositions } from '../world/layout';
import type { Shared } from './fog';

// 小物の影。小物は室ごとに違い、動くものもあるので、いる室と両隣の、小物だけの奥行きを別に描く。
// 建物の影（shadow.ts）と掛け合わせて使う。並べ直した直後はすべての面を、そのあとは毎フレーム数面ずつ描き直す。

const PAD = 1.1, NEAR = 0.1, FAR = 12, COLS = 4, ROWS = 9;

export const PROP_SHADOW_GLSL = /* glsl */ `
uniform highp sampler2DShadow uPropShadow;
uniform vec4 uPropOn; // 小物の影のある室（左隣・いる室・右隣）, 1 画素の大きさ（視野の単位）
float propShadow(vec3 d, vec3 n, int lamp, int room, float turn) {
  vec3 a = abs(d), g = n; vec2 q; float m, f;
  d += n * (0.004 + 0.006 * max(a.x, max(a.y, a.z))); a = abs(d);
  if (a.x >= a.y && a.x >= a.z) { float s = d.x > 0.0 ? 1.0 : -1.0; f = d.x > 0.0 ? 0.0 : 1.0; m = a.x; q = vec2(s * d.z, d.y); }
  else if (a.y >= a.z) { float s = d.y > 0.0 ? 1.0 : -1.0; f = d.y > 0.0 ? 2.0 : 3.0; m = a.y; q = vec2(s * d.x, d.z); }
  else { float s = d.z > 0.0 ? 1.0 : -1.0; f = d.z > 0.0 ? 4.0 : 5.0; m = a.z; q = vec2(-s * d.x, d.y); }
  if (m > ${FAR.toFixed(1)} - 1.0) return 1.0;
  m = max(m, 0.12); q /= m;
  f += float(lamp) * 6.0;
  vec2 tile = vec2(mod(f, 4.0), floor(f * 0.25) + 3.0 * float(room)) + 0.5;
  float z = max(m - 0.004 - m * uPropOn.w, 0.11), v = 0.0, w = max(0.011, uPropOn.w * 1.1), lim = ${PAD.toFixed(2)} - uPropOn.w * 1.5;
  z = ${(((FAR + NEAR) / (FAR - NEAR)) * 0.5 + 0.5).toFixed(8)} - ${((FAR * NEAR) / (FAR - NEAR)).toFixed(8)} / z;
  int N = uShadowQ.y > 4.0 ? 6 : 2;
  for (int i = 0; i < N; i++) v += textureLod(uPropShadow, vec3((tile + clamp(q + disc(i, float(N), turn + 0.9) * w, -lim, lim) * ${(0.5 / PAD).toFixed(8)}) * vec2(${(1 / COLS).toFixed(8)}, ${(1 / ROWS).toFixed(8)}), z), 0.0);
  return v / float(N);
}
`;

export class PropShadows {
  readonly uniforms: Shared = { uPropShadow: { value: null }, uPropOn: { value: new THREE.Vector4(0, 0, 0, 0.005) } };
  private rt: THREE.WebGLRenderTarget; private cam = new THREE.PerspectiveCamera((Math.atan(PAD) * 360) / Math.PI, 1, NEAR, FAR);
  private at = 0; private lamps = lampPositions(); private turns: THREE.Quaternion[]; private size = 0; private quality = true;

  constructor() {
    this.rt = new THREE.WebGLRenderTarget(COLS, ROWS, { format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const d = new THREE.DepthTexture(COLS, ROWS, THREE.UnsignedIntType);
    d.compareFunction = THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter;
    this.rt.depthTexture = d; this.uniforms.uPropShadow.value = d;
    this.cam.layers.set(1); // 小物の、奥行き用の形だけ（props.ts）
    this.turns = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((q, i) => {
      const f = new THREE.Vector3(q[0], q[1], q[2]), u = i === 2 || i === 3 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.clone().cross(u), u, f.clone().negate()));
    });
    this.resize(384);
  }
  /** 1 面の画素数。0 = 使わない */
  resize(size: number) { this.quality = size > 0; if (!size || size === this.size) return; this.size = size; this.rt.setSize(size * COLS, size * ROWS); this.uniforms.uPropOn.value.w = (2 * PAD) / size; this.dirty = true; this.blank = true; }
  private dirty = true;
  /** まだ一度も描いていないか。中身のない奥行きの絵を渡すと、小物の影を使わない所まで、何も描かれなくなる */ private blank = true;

  /** near = 小物のある室（-1, 0, 1）、fresh = 並べ直した直後か */
  update(renderer: THREE.WebGLRenderer, group: THREE.Object3D, near: readonly boolean[], fresh: boolean) {
    if (this.blank) {
      this.blank = false;
      const old = renderer.getRenderTarget(), rt = this.rt; rt.scissorTest = false; rt.viewport.set(0, 0, rt.width, rt.height);
      renderer.setRenderTarget(rt); renderer.clear(); renderer.setRenderTarget(old);
    }
    const on = this.uniforms.uPropOn.value as THREE.Vector4, use = near.map((v) => v && this.quality);
    on.x = +use[0]; on.y = +use[1]; on.z = +use[2];
    if (!use.some(Boolean)) { this.dirty = true; return; }
    const faces: number[] = [];
    if (fresh || this.dirty) { for (let k = 0; k < 36; k++) if (use[Math.floor(k / 12)]) faces.push(k); this.dirty = false; }
    else { // いる室は毎フレーム 3 面、隣は 1 面ずつ
      this.at++;
      if (use[1]) for (let k = 0; k < 3; k++) faces.push(12 + ((this.at * 3 + k) % 12));
      const s = this.at % 2 ? 0 : 2; if (use[s]) faces.push(s * 12 + ((this.at >> 1) % 12));
    }
    const old = renderer.getRenderTarget(), rt = this.rt, c = this.cam, S = this.size;
    for (const k of faces) {
      const room = Math.floor(k / 12), lamp = Math.floor(k / 6) % 2, x = (k % 4) * S, y = Math.floor(k / 4) * S, p = this.lamps[lamp];
      c.position.set(p[0] + (room - 1) * P, p[1], p[2]); c.quaternion.copy(this.turns[k % 6]); c.updateMatrixWorld(true);
      rt.viewport.set(x, y, S, S); rt.scissor.set(x, y, S, S); rt.scissorTest = true;
      renderer.setRenderTarget(rt); renderer.render(group, c);
    }
    renderer.setRenderTarget(old);
  }
}
