import * as THREE from 'three';
import { lerp, smooth } from '../../util/math';

// 図書館の箱を、端と端で綴じ合わせる写し方。
//
// 箱の中の座標 q（一辺を 1 とした -0.5..0.5）を、4 次元の球面 S³ の上に置き、3 次元へ投影する。
//   東西 x … 一本の輪（ホップ・ファイバー）に沿った位置。綴じると、回廊はどれも閉じた輪になる
//   南北 z … 隣の輪へ。どの二つの輪も、ちょうど一度だけくぐり合う
//   高さ y … 入れ子の環のどれか。はじめの向きでは、高い階ほど外側
// 別々の座標は別々の点に写るので、現在地と本の位置関係は、綴じたあとも箱の中と同じように読める。
//
// 綴じ具合 fold は 0..1 で、縮尺だけで決まる。はじめは球面のごく小さな一片（＝まっすぐな格子）で、引くにつれて曲がりながら球面を覆い、
// 全体が画面に入ってくるころには 1 になって、端どうしが出会っている。まっすぐな箱としての全体は、どこにも現れない。
// 綴じた像は、4 次元の中で回りつづける。投影の目が環を横切るたびに、内側の環と外側の環が裏返って入れ替わる。
// 館内に、反対の端へ抜ける道はない。綴じるのは、図の上だけのこと。

/** 投影の目を、球面から少しだけ離す（1 なら立体射影）。いちばん外の環が大きくなりすぎないように */
const EYE = 1.08;
/** 投影の目に近いところは、折り返さずに、この半径の球の上へ広がる（投影の半径がいちばん大きくなるところで、なめらかにつなぐ） */
const EDGE = 1 / Math.sqrt(EYE * EYE - 1);
/** 綴じきったときの広がり（ラジアン）と、箱の比 */
const FULL = new THREE.Vector3(2 * Math.PI, 0.60, Math.PI);
/** 綴じきった像の大きさ（箱の東西の長さを 1 として、投影の 1 がいくつになるか） */
const SIZE = 0.215;

export const bindGlsl = /* glsl */ `
uniform vec3 uSize; uniform vec3 uCtr; uniform vec3 uExt; uniform vec3 uShift; uniform mat3 uTurn; uniform mat4 uRot; uniform float uBlend; uniform float uFlow;
/** 4 次元の球面の上の場所 */
vec4 onSphere(vec3 q) {
  float t = q.x * uExt.x + uFlow, z = q.z * uExt.z, h = 0.78539816 + q.y * uExt.y;
  return vec4(cos(h) * vec2(cos(t + z), sin(t + z)), sin(h) * vec2(cos(t - z), sin(t - z)));
}
/** 投影の目のすぐそばは、果てのない遠く。そこへ近づくほど溶けて消える（1 = 見える） */
float afar(vec4 at) {
  vec4 e = vec4(uRot[0][3], uRot[1][3], uRot[2][3], uRot[3][3]);
  return mix(1.0, smoothstep(-0.985, -0.90, dot(at, e)), smoothstep(0.0, 1.0, uBlend));
}
vec3 bind(vec3 q) {
  vec3 s = uCtr + q * uSize;
  if (uBlend <= 0.0) return s;
  vec4 p = uRot * onSphere(q);
  return mix(s, uShift + uTurn * p.xyz * (p.w > ${(-1 / EYE).toFixed(6)} ? 1.0 / (${EYE.toFixed(3)} + p.w) : ${EDGE.toFixed(6)} / max(length(p.xyz), 1e-5)), uBlend);
}`;

// 投影の三つの軸（u, y1, y2）を、箱の向き（x 東・y 上・z 南）と、環を寝かせた向きへ
const FLAT = new THREE.Matrix4().set(0, Math.SQRT1_2, Math.SQRT1_2, 0, -1, 0, 0, 0, 0, Math.SQRT1_2, -Math.SQRT1_2, 0, 0, 0, 0, 1);
const LAID = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1);
const REST = new THREE.Quaternion(), TURN = new THREE.Quaternion().setFromRotationMatrix(LAID.clone().multiply(FLAT.clone().transpose()));
/** 環の軸を、曲がりはじめたときの視点の側へ傾ける角度（穴の奥が覗けるように） */
const LEAN = 0.42;

/** 4 次元の回転は、二つの単位四元数で x → l·x·r と書ける（w が実部）。それぞれを s 倍だけ回したもの */
const part = (q: THREE.Quaternion, s: number) => {
  const v = Math.hypot(q.x, q.y, q.z), a = Math.atan2(v, q.w) * s, k = v > 1e-9 ? Math.sin(a) / v : 0;
  return new THREE.Quaternion(q.x * k, q.y * k, q.z * k, Math.cos(a));
};
const AXES = [new THREE.Quaternion(1, 0, 0, 0), new THREE.Quaternion(0, 1, 0, 0), new THREE.Quaternion(0, 0, 1, 0), new THREE.Quaternion(0, 0, 0, 1)];

export class Binding {
  /** 綴じ具合（0..1）と、輪に沿った流れ */
  fold = 0;
  private flow = 0;
  private turn = TURN.clone();
  /** 4 次元の回転（l, r）と、手を離したあとも残る勢い */
  private l = new THREE.Quaternion(); private r = new THREE.Quaternion();
  private vx = 0; private vy = 0; private held = 0; private age = 0; private homing = false;
  /** 投影の目が、環のどちら側にあるか（1 = 高い階が外側, -1 = 低い階が外側, 0 の前後は裏返る途中） */
  side = 1;
  readonly u = {
    uSize: { value: new THREE.Vector3(1, 1, 1) }, uCtr: { value: new THREE.Vector3() }, uExt: { value: new THREE.Vector3() }, uShift: { value: new THREE.Vector3() },
    uTurn: { value: new THREE.Matrix3() }, uBlend: { value: 0 }, uRot: { value: new THREE.Matrix4() }, uFlow: { value: 0 },
  };

  /** left = 全体が収まるまでの残りの桁数。寄れば、曲がった分だけまたほどける */
  step(left: number, dt: number, calm: boolean, yaw: number) {
    this.fold = 1 - smooth(0.3, 2.4, left);
    const ready = smooth(0.9, 1, this.fold);
    if (this.fold <= 0) {
      this.flow = this.vx = this.vy = this.age = 0; this.homing = false; this.l.identity(); this.r.identity();
      this.turn.setFromAxisAngle(new THREE.Vector3(Math.cos(yaw + 0.5), 0, -Math.sin(yaw + 0.5)), LEAN).multiply(TURN);
      return;
    }
    if (!calm) this.flow = (this.flow + dt * 0.045 * ready) % (2 * Math.PI);
    // 視点を戻す: はじめの向きへ、なめらかに
    if (this.homing) {
      const k = Math.exp(-dt * 3.2); this.l.copy(part(this.l, k)); this.r.copy(part(this.r, k));
      if (Math.abs(this.l.w) + Math.abs(this.r.w) > 1.99999) { this.homing = false; this.age = 0; }
      return;
    }
    // ひとりでに回る。内と外が分かれて見えるところではゆっくり、裏返るところは速く
    this.held = Math.max(0, this.held - dt); this.age += dt * ready;
    const auto = calm ? 0 : ready * smooth(1.5, 6, this.age) * (1 - smooth(0, 1, this.held)) * 0.13 * (1.35 - 0.85 * Math.abs(this.side));
    this.roll(new THREE.Vector3(1, 0, 0), auto * dt); this.roll(new THREE.Vector3(0, 0.6, 0.8), auto * 0.38 * dt);
    if (Math.abs(this.vx) + Math.abs(this.vy) > 1e-4) { this.drag(this.vx * dt, this.vy * dt, true); const k = Math.exp(-dt * 2.6); this.vx *= k; this.vy *= k; }
  }
  /** 投影の軸 n と、第 4 の軸の張る面の中で回す */
  private roll(n: THREE.Vector3, a: number) {
    if (!a) return;
    const s = Math.sin(a / 2), q = new THREE.Quaternion(n.x * s, n.y * s, n.z * s, Math.cos(a / 2));
    this.l.premultiply(q).normalize(); this.r.multiply(q).normalize();
  }
  private right = new THREE.Vector3(1, 0, 0); private up = new THREE.Vector3(0, 1, 0);
  /** 画面の右と上（回転のつまみの向き） */
  face(right: THREE.Vector3, up: THREE.Vector3) { this.right.copy(right); this.up.copy(up); }
  /** 引っぱった向きへ、4 次元の中で回す（ラジアン）。coast = 手を離したあとの勢いから */
  drag(x: number, y: number, coast = false) {
    this.homing = false;
    if (!coast) this.held = 4;
    const m = new THREE.Matrix3().copy(this.u.uTurn.value).transpose(), n = this.right.clone().multiplyScalar(-x).addScaledVector(this.up, -y), a = n.length();
    if (a > 1e-7) this.roll(n.applyMatrix3(m).normalize(), a);
  }
  fling(x: number, y: number) { this.vx = x; this.vy = y; }
  /** はじめの向きに戻す */
  upright() { this.vx = this.vy = 0; this.homing = true; }

  /** size, ctr: 箱の大きさと中心。you: 現在地。pull: 注視点を、どれだけ現在地へ寄せるか（0..1） */
  set(size: THREE.Vector3, ctr: THREE.Vector3, you: THREE.Vector3, pull: number) {
    const u = this.u, e = this.fold * this.fold * (3 - 2 * this.fold);
    u.uSize.value.copy(size); u.uCtr.value.copy(ctr);
    u.uBlend.value = smooth(0, 0.05, e);
    if (e <= 0) { u.uBlend.value = 0; return; }
    const w = Math.max(e, 1e-3), k = smooth(0, 1, e);
    u.uExt.value.set(1, lerp(size.y / size.x, FULL.y / FULL.x, k), lerp(size.z / size.x, FULL.z / FULL.x, k)).multiplyScalar(FULL.x * w);
    // 投影の目は、はじめ箱の真裏にあり、綴じるにつれて環の軸の上へ移る。そこから先が、4 次元の回転
    if (this.fold >= 1 && this.l.w + this.r.w < 0) { this.l.set(-this.l.x, -this.l.y, -this.l.z, -this.l.w); this.r.set(-this.r.x, -this.r.y, -this.r.z, -this.r.w); }   // (l, r) と (-l, -r) は同じ回転。近い方から戻す
    const psi = lerp(Math.PI / 4, 0, smooth(0.05, 0.8, e)), c = Math.cos(psi), d = Math.sin(psi), s = smooth(0.45, 1, e);
    const l = part(this.l, s), r = part(this.r, s), m4 = new THREE.Matrix4();
    AXES.forEach((q, i) => { const v = l.clone().multiply(q).multiply(r); m4.elements.splice(i * 4, 4, v.x, v.y, v.z, v.w); });
    u.uRot.value.copy(m4).multiply(new THREE.Matrix4().set(c, 0, -d, 0, 0, 1, 0, 0, 0, 0, 0, 1, d, 0, c, 0));
    const w4 = u.uRot.value.elements;
    this.side = lerp(1, w4[11] ** 2 + w4[15] ** 2 - w4[3] ** 2 - w4[7] ** 2, smooth(0.7, 0.95, e));
    const f = this.flow > Math.PI ? this.flow - 2 * Math.PI : this.flow;
    u.uFlow.value = f * smooth(0.55, 1, e);
    // 裏返る途中は大きく広がるので、そのぶん引いて収める
    const wide = 1 - 0.14 * Math.min(1, 1.4 * Math.sqrt(Math.max(0, 1 - this.side ** 2)));
    const scale = wide * size.x * Math.exp(lerp(Math.log((1 + EYE) / (FULL.x * w)), Math.log(SIZE), smooth(0.1, 1, e)));
    const m = new THREE.Matrix4().makeRotationFromQuaternion(REST.clone().slerp(this.turn, smooth(0.1, 0.95, e))).multiply(FLAT);
    u.uTurn.value.setFromMatrix4(m).multiplyScalar(scale);
    u.uShift.value.set(0, 0, 0);
    if (pull > 0) u.uShift.value.copy(this.curve(you)).multiplyScalar(-pull);
  }

  private curve(q: THREE.Vector3) {
    const u = this.u, x = u.uExt.value, t = q.x * x.x + u.uFlow.value, z = q.z * x.z, h = Math.PI / 4 + q.y * x.y, c = Math.cos(h), s = Math.sin(h);
    const p = new THREE.Vector4(c * Math.cos(t + z), c * Math.sin(t + z), s * Math.cos(t - z), s * Math.sin(t - z)).applyMatrix4(u.uRot.value);
    const o = new THREE.Vector3(p.x, p.y, p.z);
    return o.multiplyScalar(p.w > -1 / EYE ? 1 / (EYE + p.w) : EDGE / Math.max(o.length(), 1e-5)).applyMatrix3(u.uTurn.value);
  }
  /** 箱の中の座標 → view。GLSL の bind と同じ */
  at(q: THREE.Vector3) {
    const u = this.u, s = q.clone().multiply(u.uSize.value).add(u.uCtr.value);
    return u.uBlend.value <= 0 ? s : s.lerp(this.curve(q).add(u.uShift.value), u.uBlend.value);
  }
}
