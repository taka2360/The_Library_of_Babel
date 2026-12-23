import * as THREE from 'three';
import { lerp, smooth } from '../../util/math';
import { bindGlsl, type Binding } from './bind';
import { GlowLines, SegBuilder } from './lines';

// 図書館の全体。
//
// 閲覧室は、縦・横・高さに同じ数（約 10^611,364 室ずつ）並ぶ。竪穴を抜けると、その座標の格子がまわりに現れる。
// 引くにつれて格子は曲がり、端と端が綴じ合わさって、画面に収まるころには入れ子の環になっている（写し方は bind.ts）。
// 階は環の一枚ずつ、回廊は環を編む輪の一本ずつ。環の外には、何もない。
// 現在地も、見つけた本も、はじめの六角形も、本当の座標の比のとおりの場所に置く（座標は一辺を 1 とした -0.5..0.5）。

// 環の一枚。一つの階のすべての室が、この面の上にある
const shellVert = /* glsl */ `
uniform float uY;
varying vec2 vQ; varying vec3 vN; varying vec3 vP; varying float vIn; varying vec4 vAt;
${bindGlsl}
void main() {
  vec3 q = vec3(position.x, uY, position.y), p = bind(q), a = bind(q + vec3(1e-3, 0.0, 0.0)) - p, b = bind(q + vec3(0.0, 0.0, 1e-3)) - p;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vQ = position.xy; vP = mv.xyz; vN = normalMatrix * normalize(cross(a, b));
  // 1 = 環の穴の側（投影の目から遠い側）
  vec4 at = vAt = onSphere(q), eye = vec4(uRot[0][3], uRot[1][3], uRot[2][3], uRot[3][3]);
  vIn = dot(at, eye) / max(length(at.xy) * length(eye.xy) + length(at.zw) * length(eye.zw), 1e-3);
  gl_Position = projectionMatrix * mv;
}`;
const shellFrag = /* glsl */ `
uniform float uA; uniform float uLine; uniform float uFold; uniform vec3 uTone; uniform float uFine; uniform vec3 uBand; uniform float uFill;
varying vec2 vQ; varying vec3 vN; varying vec3 vP; varying float vIn; varying vec4 vAt;
${bindGlsl}
float ln(float d, float px, float w) { return clamp(w * 0.5 + 0.5 - abs(d) / max(px, 1e-9), 0.0, 1.0); }
/** x を n 等分する線。詰まってきたら消す */
float rule(float x, float px, float n, float w) { return ln((fract(x * n + 0.5) - 0.5) / n, px, w) * smoothstep(2.6, 9.0, 1.0 / (n * px)); }
void main() {
  vec2 px = fwidth(vQ);
  float face = abs(dot(normalize(vN), normalize(-vP))), rim = pow(1.0 - face, 3.0);
  float near = mix(1.0, smoothstep(1.32, 0.74, -vP.z), uFold);
  // 帯: 隣りあう回廊の束だけを描く。uBand = (本数, 中心, 半幅)
  float m = 1.0, hem = 0.0;
  if (uBand.x > 0.0) {
    float d = abs(fract((vQ.y - uBand.y) * uBand.x + 0.5) - 0.5) * 2.0, pd = 2.0 * uBand.x * px.y;
    m = clamp((uBand.z - d) / pd + 0.5, 0.0, 1.0); hem = ln(d - uBand.z, pd, uLine * 1.3);
    // ほかの階の帯は、穴の側では薄れて消える。奥の環を隠さないように
    float open = 1.0 - smoothstep(-0.15, 0.75, vIn) * uFold * step(uFine, 0.9); m *= open; hem *= open;
    if (m + hem < 0.004) discard;
  }
  // 回廊（東西に伸びる輪）を濃く、それと直に交わる南北の線を淡く
  float major = rule(vQ.y, px.y, 24.0, uLine * 1.2) + 0.45 * rule(vQ.x, px.x, 24.0, uLine);
  float minor = rule(vQ.y, px.y, 120.0, uLine * 0.9) + 0.45 * rule(vQ.x, px.x, 120.0, uLine * 0.9)
    + 0.6 * (rule(vQ.y, px.y, 600.0, uLine * 0.9) + 0.45 * rule(vQ.x, px.x, 600.0, uLine * 0.9));   // 寄っているあいだは、もう一段細かく
  // 交わるところに、灯りの粒
  vec2 g = (fract(vQ * 120.0 + 0.5) - 0.5) / 120.0 / max(px, vec2(1e-9));
  float lamp = exp(-dot(g, g) * 0.8 / (uLine * uLine)) * smoothstep(4.0, 10.0, 1.0 / (120.0 * max(px.x, px.y)));
  vec3 col = uTone * (major * mix(0.10, 0.34, uFine) + minor * mix(0.075, 0.075, uFine) + lamp * uFine * 0.5 + (rim * 0.42 + 0.014) * uFold);
  col += vec3(1.0, 0.93, 0.82) * uFine * rim * rim * 0.45 * uFold;
  col = col * m + uTone * hem * 0.62;
  // 輪郭の 1 画素をやわらげる
  float soft = mix(1.0, smoothstep(0.0, 1.0, face / (1.6 * fwidth(face) + 1e-4)), uFold);
  gl_FragColor = vec4(col * (0.10 + 1.0 * near), uFill * m) * uA * soft * afar(vAt);
}`;

const haloVert = /* glsl */ `
uniform vec3 uCtr; uniform vec2 uHalo; varying vec2 vC;
void main() { vC = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(uCtr, 1.0); gl_Position.xy += position.xy * uHalo * gl_Position.w; }`;
const haloFrag = /* glsl */ `
uniform float uA; varying vec2 vC;
void main() { float r = length(vC); gl_FragColor = vec4(vec3(1.0, 0.62, 0.32) * 0.050 * pow(max(0.0, 1.0 - r), 2.2) * uA, 1.0); }`;

const dustVert = /* glsl */ `
attribute float aH;
uniform float uDpr; uniform float uTime; uniform float uA; uniform float uFold;
varying vec3 vC;
${bindGlsl}
void main() {
  vec4 mv = modelViewMatrix * vec4(bind(position), 1.0);
  float d = max(-mv.z, 0.02), tw = 0.7 + 0.3 * sin(uTime * (0.6 + aH * 2.0) + aH * 50.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((1.2 + 2.6 * pow(aH, 9.0)) / d, 1.2, 6.0) * uDpr;
  vC = mix(vec3(1.0, 0.70, 0.40), vec3(0.55, 0.72, 1.0), smoothstep(0.25, -0.5, position.y)) * (0.16 + 1.9 * pow(aH, 9.0)) * tw * uA * smoothstep(0.03, 0.25, d) * min(1.0, 1.3 / d) * mix(1.0, 0.55 * smoothstep(1.4, 0.7, d), uFold) * afar(onSphere(position));
}`;
const dustFrag = /* glsl */ `
varying vec3 vC;
void main() { vec2 c = gl_PointCoord - 0.5; gl_FragColor = vec4(vC * exp(-dot(c, c) * 14.0), 1.0); }`;

/** 点を通る三本の線。p.xyz の 9 は「点の座標」のしるし。その点の回廊・南北の輪と、いちばん下の階へ下ろす線 */
const dropXform = /* glsl */ `
uniform vec3 uAt; uniform vec3 uTo; uniform float uFold;
${bindGlsl}
vec3 xform(vec4 p, inout float f) {
  vec3 q = mix(p.xyz, uAt, step(5.0, p.xyz));
  if (p.w > 0.5) q = mix(uAt, uTo, p.x);
  float far = afar(onSphere(q));
  q = bind(q);
  f = far * mix(1.0, smoothstep(1.5, 0.75, distance(q, cameraPosition)), uFold);
  return q;
}`;

/** 高さの目安に描く帯: 階の高さ、帯の本数、位置、半幅（帯と帯のあいだを 1 として）。中が見えるように、外側にくる環ほど細い */
const BANDS = [[-0.5, 2, 0.1, 0.62], [-0.22, 3, 0.05, 0.34], [0.26, 3, 0.2, 0.30], [0.5, 2, 0.02, 0.24]] as const;

interface Shell { y: { value: number }; a: { value: number }; fill: { value: number }; band: THREE.Vector3; body: number; sides: THREE.Mesh[] }

export interface WholeFrame {
  a: number; ctr: THREE.Vector3; bind: Binding;
  you: THREE.Vector3; book: THREE.Vector3 | null;
  res: THREE.Vector2; dpr: number; time: number;
}

export class WholeLayer {
  group = new THREE.Group();
  private u = { uCtr: { value: new THREE.Vector3() }, uA: { value: 0 }, uLine: { value: 1 }, uDpr: { value: 1 }, uTime: { value: 0 }, uHalo: { value: new THREE.Vector2(1, 1) }, uFold: { value: 0 } };
  /** 環。はじめの二枚が、現在地の階と、見つけた本の階。あとは高さの目安 */
  private shells: Shell[] = [];
  private lines: GlowLines[] = [];
  private you: GlowLines; private book: GlowLines; private link: GlowLines;

  constructor(bind: Binding) {
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: haloVert, fragmentShader: haloFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: this.u }));
    halo.frustumCulled = false; halo.renderOrder = 19; this.group.add(halo);

    const n = 9000, p = new Float32Array(n * 3), h = new Float32Array(n);
    for (let i = 0; i < n; i++) { for (let j = 0; j < 3; j++) p[i * 3 + j] = Math.random() - 0.5; h[i] = Math.random(); }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(p, 3)); pg.setAttribute('aH', new THREE.BufferAttribute(h, 1));
    const dust = new THREE.Points(pg, new THREE.ShaderMaterial({ vertexShader: dustVert, fragmentShader: dustFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { ...this.u, ...bind.u } }));
    dust.frustumCulled = false; dust.renderOrder = 22; this.group.add(dust);

    const sheet = new THREE.PlaneGeometry(1, 1, 256, 144);
    const shell = (tone: THREE.Color, fine: number, fill: number, band: THREE.Vector3) => {
      const o: Shell = { y: { value: 0 }, a: { value: 0 }, band, fill: { value: 0 }, body: fill, sides: [] };
      for (const side of [THREE.BackSide, THREE.FrontSide]) {
        const mesh = new THREE.Mesh(sheet, new THREE.ShaderMaterial({ vertexShader: shellVert, fragmentShader: shellFrag, side, transparent: true, depthTest: false, depthWrite: false,
          blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
          uniforms: { ...this.u, ...bind.u, uA: o.a, uY: o.y, uTone: { value: tone }, uFine: { value: fine }, uFill: o.fill, uBand: { value: band } } }));
        mesh.frustumCulled = false; this.group.add(mesh); o.sides.push(mesh);
      }
      this.shells.push(o);
      return o;
    };
    shell(new THREE.Color(1.0, 0.66, 0.32), 1, 0.72, new THREE.Vector3());
    shell(new THREE.Color(0.30, 0.74, 1.0), 0.6, 0.5, new THREE.Vector3(1, 0, 0.16));
    const low = new THREE.Color(0.34, 0.50, 1.0), high = new THREE.Color(1.0, 0.88, 0.72);
    for (const [y, n, at, w] of BANDS) shell(low.clone().lerp(high, y + 0.5), 0, 0.45, new THREE.Vector3(n, at, w)).y.value = y;

    const own = () => ({ ...bind.u, uFold: this.u.uFold });
    const add = (l: GlowLines, order: number) => { l.mesh.renderOrder = order; this.group.add(l.mesh); this.lines.push(l); return l; };
    const cross = (color: THREE.Color) => {
      const b = new SegBuilder(), P = 9;
      b.seg(P, P, P, 0, P, -0.5, P, 0);
      b.line([-0.5, P, P, 0], [0.5, P, P, 0], 320); b.line([P, P, -0.5, 0], [P, P, 0.5, 0], 100, [1, 1, 1, 0.3]);
      return add(b.build({ xform: dropXform, uniforms: { ...own(), uAt: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector3() } }, width: 1.5, glow: 5, color }), 27);
    };
    this.you = cross(new THREE.Color(1.0, 0.74, 0.42)); this.book = cross(new THREE.Color(0.45, 0.85, 1.0));
    const lb = new SegBuilder();
    for (let i = 0; i < 72; i++) lb.seg((i + 0.25) / 72, 0, 0, 1, (i + 0.72) / 72, 0, 0, 1);
    this.link = add(lb.build({ xform: dropXform, uniforms: { ...own(), uAt: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector3() } }, width: 1.7, glow: 4, color: new THREE.Color(0.6, 0.92, 1.0) }), 28);
  }

  update(f: WholeFrame) {
    this.group.visible = f.a > 0.004;
    if (!this.group.visible) return;
    const u = this.u;
    u.uCtr.value.copy(f.ctr); u.uA.value = f.a; u.uLine.value = f.dpr; u.uDpr.value = f.dpr; u.uTime.value = f.time % 1000;
    const fold = f.bind.fold;
    u.uFold.value = smooth(0.1, 0.8, fold);
    const [mine, theirs, ...rest] = this.shells, off = (y: number, z: number) => smooth(0.03, 0.09, Math.abs(y - z));
    mine.y.value = f.you.y; mine.a.value = f.a;
    // 自分の環が、中の環を覆い隠さないように、自分の回廊を中心にした二枚の帯に開く。外側の環（高い階）ほど大きく
    const side = f.bind.side, w = lerp(1.04, 0.56, smooth(-0.4, 0.2, f.you.y * side) * u.uFold.value);
    mine.band.set(w < 1.02 ? 2 : 0, f.you.z, w);
    theirs.a.value = f.book ? f.a : 0;
    if (f.book) { theirs.y.value = f.book.y; theirs.band.y = f.book.z; }
    // 内と外が入れ替われば、帯の太さも入れ替わる
    rest.forEach((s, i) => { s.band.z = lerp(BANDS[BANDS.length - 1 - i][3], BANDS[i][3], (side + 1) / 2); });
    for (const s of rest) s.a.value = f.a * off(s.y.value, f.you.y) * (f.book ? off(s.y.value, f.book.y) : 1);
    // 環は入れ子なので、奥の面は外から内へ、手前の面は内から外へ重ねる。裏返る途中は内も外もないので、面を透かす
    const out = side >= 0 ? 1 : -1, clear = smooth(0.35, 0.8, Math.abs(side));
    for (const s of this.shells) {
      s.fill.value = s.body * smooth(0.5, 0.95, fold) * clear;
      s.sides.forEach((m, i) => { m.visible = s.a.value > 0.003; m.renderOrder = (i === 1) === out > 0 ? 23 + s.y.value * out * 0.9 : 21 - s.y.value * out * 0.9; });
    }
    for (const l of this.lines) { l.set(f.res, f.dpr); l.mat.uniforms.uAlpha.value = f.a; }
    u.uHalo.value.set((1.5 * f.res.y) / f.res.x, 1.5);
    this.you.mat.uniforms.uAt.value.copy(f.you); this.you.mat.uniforms.uAlpha.value = f.a * (0.4 + 0.5 * u.uFold.value);
    this.book.mesh.visible = this.link.mesh.visible = !!f.book;
    if (f.book) { this.book.mat.uniforms.uAt.value.copy(f.book); this.book.mat.uniforms.uAlpha.value = f.a * (0.45 + 0.3 * u.uFold.value); this.link.mat.uniforms.uAt.value.copy(f.you); this.link.mat.uniforms.uTo.value.copy(f.book); }
  }
}
