import * as THREE from 'three';
import type { Shared } from './fog';

// 磨いた床と水面への映り込み。床の下から見上げた絵を別に描いておき、床のシェーダーが、石の粗さと、
// 映るものの高さに応じてぼかしながら読む（足もとの手すりはくっきり、天井はやわらかく映る）。

export const MIRROR_GLSL = /* glsl */ `
uniform sampler2D uMirror; uniform mat4 uMirrorVP; uniform vec4 uMirrorQ; // 床の高さ（なければ -1e5）, 縦の画素数, 本数, 描いている最中か
bool mirrored(float y) { return uMirrorQ.w < 0.5 && abs(y - uMirrorQ.x) < 0.012; }
// w = 床の上の点、n = 床の凹凸、rough = 粗さ
vec3 mirrorLook(vec3 w, vec3 n, float rough, float dist, float turn) {
  vec4 q = uMirrorVP * vec4(w, 1.0); vec2 uv = q.xy / q.w * 0.5 + 0.5;
  // 映るものまでの道のり: 床から上の高さを、視線の傾きで割る
  float sn = max((cameraPosition.y - w.y) / dist, 0.05), up = textureLod(uMirror, uv, 2.0).a / sn;
  // 凹凸で、映る向きがずれる。遠いものほど大きくずれる
  vec4 q2 = uMirrorVP * vec4(w + vec3(n.x, 0.0, n.z) * 2.0 * min(up, 4.0) * dist / (dist + up), 1.0);
  uv = q2.xy / q2.w * 0.5 + 0.5;
  up = textureLod(uMirror, uv, 2.0).a / sn;
  float px = rough * rough * 1.5 * up / (dist + up) * uMirrorQ.y, lod = clamp(log2(max(px * 0.55, 1.0)), 0.0, 5.0);
  float aspect = float(textureSize(uMirror, 0).x) / uMirrorQ.y;
  vec3 c = vec3(0.0); float sum = 0.0; int N = int(uMirrorQ.z);
  for (int i = 0; i < N; i++) {
    vec2 o = disc(i, float(N), turn) * px / uMirrorQ.y;
    vec2 t = uv + o * vec2(1.0 / aspect, 1.0 + 1.2 * (1.0 - sn)); // 浅い角度では縦に伸びる
    vec3 s = textureLod(uMirror, clamp(t, 0.002, 0.998), lod).rgb; s = min(s, vec3(12.0));
    float k = 1.0 / (1.0 + max(s.r, max(s.g, s.b))); c += s * k; sum += k;
  }
  return c / sum;
}
`;

export class FloorMirror {
  readonly uniforms: Shared = { uMirror: { value: null }, uMirrorVP: { value: new THREE.Matrix4() }, uMirrorQ: { value: new THREE.Vector4(-1e5, 1, 6, 0) } };
  private rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  readonly eye = new THREE.PerspectiveCamera();
  /** 0 = 使わない。画面に対する解像度の比 */ scale = 0;
  /** いま使っているか */ on = false;
  private plane = new THREE.Plane(); private clip = new THREE.Vector4(); private q = new THREE.Vector4();

  /** 映す床の高さを決め、床の下の目を置く。床の見えない向きなら使わない */
  aim(cam: THREE.PerspectiveCamera, floor: number) {
    cam.updateMatrixWorld();
    const f = cam.getWorldDirection(new THREE.Vector3()), low = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)) - (cam.fov * Math.PI) / 360;
    this.on = this.scale > 0 && cam.position.y - floor > 0.12 && low < 0.02;
    if (!this.on) { this.uniforms.uMirrorQ.value.x = -1e5; return; }
    const e = this.eye, up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    e.position.set(cam.position.x, 2 * floor - cam.position.y, cam.position.z);
    e.up.set(up.x, -up.y, up.z); e.lookAt(e.position.x + f.x, e.position.y - f.y, e.position.z + f.z);
    e.near = cam.near; e.far = cam.far; e.fov = cam.fov; e.aspect = cam.aspect;
    e.projectionMatrix.copy(cam.projectionMatrix); e.updateMatrixWorld(true); e.matrixWorldInverse.copy(e.matrixWorld).invert();
    this.uniforms.uMirrorQ.value.x = floor;
  }
  /** view = 映り込みだけに現れる建物の Layers の番号（world/streaming.ts） */
  constructor(view: number) { this.eye.layers.enable(view); }

  /** aim のあと、本描画の前に呼ぶ。cam の射影（画素の中のずらしを含む）をそのまま使う */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, w: number, h: number) {
    if (!this.on) return;
    const a = Math.max(1, Math.round(w * this.scale)), b = Math.max(1, Math.round(h * this.scale)), e = this.eye, u = this.uniforms;
    if (this.rt.width !== a || this.rt.height !== b) this.rt.setSize(a, b);
    e.projectionMatrix.copy(cam.projectionMatrix);
    u.uMirrorVP.value.multiplyMatrices(e.projectionMatrix, e.matrixWorldInverse);
    // 床より下のものを描かないよう、手前の切り口を床の面に合わせる
    this.plane.set(new THREE.Vector3(0, 1, 0), -(u.uMirrorQ.value.x - 0.002)).applyMatrix4(e.matrixWorldInverse);
    const p = e.projectionMatrix, c = this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant), q = this.q;
    q.set((Math.sign(c.x) + p.elements[8]) / p.elements[0], (Math.sign(c.y) + p.elements[9]) / p.elements[5], -1, (1 + p.elements[10]) / p.elements[14]);
    c.multiplyScalar(2 / c.dot(q));
    p.elements[2] = c.x; p.elements[6] = c.y; p.elements[10] = c.z + 1; p.elements[14] = c.w;
    e.projectionMatrixInverse.copy(p).invert();
    const old = renderer.getRenderTarget();
    u.uMirror.value = null; u.uMirrorQ.value.w = 1; u.uMirrorQ.value.y = b;
    renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(scene, e);
    renderer.setRenderTarget(old);
    u.uMirror.value = this.rt.texture; u.uMirrorQ.value.w = 0;
  }
}
