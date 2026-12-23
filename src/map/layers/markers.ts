import * as THREE from 'three';
import { A } from '../../world/layout';
import { smooth } from '../../util/math';
import { GlowLines, SegBuilder } from './lines';

// 現在地と、見つけた本の印。どちらも常に最前面に描く。

const AMBER = new THREE.Color(1.0, 0.7, 0.36);
const COOL = new THREE.Color(0.5, 0.85, 0.95);

export class Markers {
  group = new THREE.Group();
  beacon: THREE.Line; arrow: THREE.Mesh; pulse: THREE.LineLoop; pulse2: THREE.LineLoop;
  tBeacon: THREE.Line; tMark: THREE.LineSegments;
  hereGlow: THREE.LineSegments;
  /** 現在地から見つけた本へ伸びる線 */
  private bearing: GlowLines;

  constructor() {
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0], 3));
    bg.setAttribute('color', new THREE.Float32BufferAttribute([1.0, 0.75, 0.42, 0, 0, 0], 3));
    this.beacon = new THREE.Line(bg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0], 3));
    tg.setAttribute('color', new THREE.Float32BufferAttribute([0.5, 0.85, 0.95, 0, 0, 0], 3));
    this.tBeacon = new THREE.Line(tg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    // 向きを示す矢じり
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.Float32BufferAttribute([0.9, 0, 0, -0.55, 0, 0.55, -0.25, 0, 0, 0.9, 0, 0, -0.25, 0, 0, -0.55, 0, -0.55], 3));
    this.arrow = new THREE.Mesh(ag, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.55, 0.75), side: THREE.DoubleSide, depthTest: false, transparent: true }));
    const circle = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 96 }, (_, i) => new THREE.Vector3(Math.cos((i / 96) * Math.PI * 2), 0, Math.sin((i / 96) * Math.PI * 2))));
    this.pulse = new THREE.LineLoop(circle, new THREE.LineBasicMaterial({ color: AMBER, transparent: true, depthTest: false, blending: THREE.AdditiveBlending }));
    this.pulse2 = new THREE.LineLoop(circle, new THREE.LineBasicMaterial({ color: AMBER, transparent: true, depthTest: false, blending: THREE.AdditiveBlending }));
    const tm: number[] = [];
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) tm.push(a * 0.4, 0, b * 0.4, a, 0, b);
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4, c = ((i + 1) / 4) * Math.PI * 2 + Math.PI / 4; tm.push(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, Math.cos(c) * 0.5, 0, Math.sin(c) * 0.5); }
    const tmg = new THREE.BufferGeometry(); tmg.setAttribute('position', new THREE.Float32BufferAttribute(tm, 3));
    this.tMark = new THREE.LineSegments(tmg, new THREE.LineBasicMaterial({ color: COOL, transparent: true, depthTest: false, blending: THREE.AdditiveBlending }));
    // 室が小さくなっても、一定の大きさの六角形で現在地を示す
    const hexR = (ap: number) => ap / Math.cos(Math.PI / 6);
    const gp: number[] = [];
    for (let i = 0; i < 6; i++) {
      const a0 = Math.PI / 6 + (i * Math.PI) / 3, a1 = Math.PI / 6 + ((i + 1) * Math.PI) / 3;
      gp.push(Math.cos(a0) * hexR(1), 0, Math.sin(a0) * hexR(1), Math.cos(a1) * hexR(1), 0, Math.sin(a1) * hexR(1));
    }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    this.hereGlow = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: new THREE.Color(1.0, 0.78, 0.45), transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    for (const o of [this.beacon, this.tBeacon, this.arrow, this.pulse, this.pulse2, this.tMark, this.hereGlow]) {
      o.frustumCulled = false; o.renderOrder = 40; this.group.add(o);
    }
    const sb = new SegBuilder(), n = 40;
    for (let i = 0; i < n; i++) sb.seg(i / n, 0, 0, 0, (i + 0.5) / n, 0, 0, 0);
    this.bearing = sb.build({
      xform: /* glsl */ `
uniform vec3 uFrom; uniform vec3 uTo; uniform float uOpen; uniform float uFlow;
vec3 xform(vec4 p, inout float f) {
  float t = p.x + uFlow / 40.0;
  f = smoothstep(0.0, 0.10, t) * mix(smoothstep(1.0, 0.97, t), 1.0 - t, uOpen);
  // 遠くへ伸びる線は、手前ほど細かく刻む（遠近で、同じ間隔に見えるように）
  return mix(uFrom, uTo, mix(t, (pow(120.0, t) - 1.0) / 119.0, uOpen));
}`,
      uniforms: { uFrom: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector3() }, uOpen: { value: 0 }, uFlow: { value: 0 } },
      width: 1.2, glow: 4, color: new THREE.Color(0.42, 0.82, 0.95),
    });
    this.bearing.mesh.renderOrder = 39; this.group.add(this.bearing.mesh);
  }

  /** 見つけた本の印と、そこへの線。open = 線の先は、まだずっと遠い */
  target(o: { from: THREE.Vector3; to: THREE.Vector3; open: boolean; mark: boolean; beacon: boolean; line: number; time: number; res: THREE.Vector2; dpr: number } | null) {
    this.tMark.visible = !!o && o.mark && !o.open; this.tBeacon.visible = this.tMark.visible && !!o?.beacon;
    this.bearing.mesh.visible = !!o && o.line > 0.01;
    if (!o) return;
    this.tBeacon.position.copy(o.to); this.tBeacon.scale.set(1, 0.14, 1);
    this.tMark.position.copy(o.to); this.tMark.scale.setScalar(0.024 * (1 + 0.12 * Math.sin(o.time * 4)));
    const u = this.bearing.mat.uniforms;
    u.uFrom.value.copy(o.from); u.uTo.value.copy(o.to); u.uOpen.value = o.open ? 1 : 0; u.uFlow.value = (o.time * 0.8) % 1; u.uAlpha.value = o.line * 0.8;
    this.bearing.set(o.res, o.dpr);
  }

  /** pv: 現在地（view）、cellPx: 1 室の画面上の幅、unitPx: 1 view unit の画素数 */
  update(pv: THREE.Vector3, cellPx: number, unitPx: number, inv: number, yaw: number, time: number, beacon: number) {
    this.beacon.position.copy(pv);
    this.beacon.scale.set(1, 0.2, 1);
    this.beacon.visible = cellPx < 40 && beacon > 0.01;
    (this.beacon.material as THREE.LineBasicMaterial).opacity = 0.9 * (1 - smooth(14, 40, cellPx)) * beacon;
    // 室が大きく見えるうちは、床に落ちる灯りが現在地を示す
    const na = 1 - smooth(70, 150, cellPx), near = cellPx > 3 && na > 0.01;
    (this.arrow.material as THREE.MeshBasicMaterial).opacity = na;
    this.arrow.visible = near; this.pulse.visible = near; this.pulse2.visible = near;
    if (near) {
      const sz = 0.015;
      this.arrow.position.copy(pv);
      this.arrow.scale.setScalar(sz);
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      this.arrow.rotation.set(0, -Math.atan2(fz, fx), 0);
      for (const [p, o] of [[this.pulse, 0], [this.pulse2, 1]] as [THREE.LineLoop, number][]) {
        const ph = ((time + o) % 2) / 2;
        p.position.copy(pv);
        p.scale.setScalar(sz * (1.2 + ph * 3.2));
        (p.material as THREE.LineBasicMaterial).opacity = 0.6 * (1 - ph) * (1 - ph) * na;
      }
    }
    // 室が数画素より小さいとき: 一定の大きさの六角形
    const ga = 1 - smooth(18, 60, cellPx);
    this.hereGlow.visible = ga > 0.01;
    this.hereGlow.position.copy(pv);
    this.hereGlow.scale.setScalar(Math.max(A * inv, 13 / unitPx));
    (this.hereGlow.material as THREE.LineBasicMaterial).opacity = ga * (0.85 + 0.15 * Math.sin(time * 2.2));
  }
}
