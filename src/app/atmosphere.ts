import * as THREE from 'three';
import type { Player } from '../player/controls';
import type { Placed } from '../render/airEffect';
import type { Eye } from '../render/exposure';
import { FOG } from '../render/libraryMaterial';
import type { Post } from '../render/post';
import { airHere, cellState, type Air } from '../world/anomaly';
import type { DriftField } from '../world/drift';
import { moveDust } from '../world/dust';
import type { LampField } from '../world/lamps';
import { CEIL, D, H, P } from '../world/layout';
import type { LibraryStreamer } from '../world/streaming';

// 区域の空気（霧・散乱・色）と、露出・漂うもの・埃を、歩くにつれてなめらかに寄せる。

export interface AtmosphereParts {
  renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; uniforms: Record<string, THREE.IUniform>;
  player: Player; lamps: LampField; eye: Eye; drifts: DriftField; dust: THREE.Points; post: Post;
}

export class Atmosphere {
  air: Air = airHere(0, 0, 0, 0, 0);
  /** いる室の灯りの明るさ */
  here = 0;
  private fogLight = 1;
  /** 灯りの色（ゆっくり追いかける） */
  private tint = new THREE.Color(1, 0.74, 0.46); private tintNow = new THREE.Color();
  private volumes: Placed[] = [];

  constructor(private o: AtmosphereParts) {}

  /** いる場所の空気を調べる */
  sense() {
    const p = this.o.player;
    this.air = airHere(p.q, p.r, p.z, p.pos.x, p.pos.z);
  }

  paint(t: number, dt: number, streamer: LibraryStreamer) {
    const { renderer, camera, uniforms: mu, player, lamps, eye, drifts, dust, post } = this.o, air = this.air;
    const here = this.here = (lamps.level(0, 0, 0, 0) + lamps.level(0, 0, 0, 1)) / 2;
    mu.uFogDensity.value = FOG.density * Math.pow(2, air.haze);
    mu.uScatter.value = FOG.scatter * air.glow;
    mu.uDesat.value = air.desat;
    // 霧の明るさは、その場の灯りにも引かれる
    this.fogLight += (0.3 + 0.7 * Math.min(here, 1.4) - this.fogLight) * (1 - Math.exp(-dt * 1.5));
    mu.uFogColor.value.setRGB(FOG.color[0] * air.fr * this.fogLight, FOG.color[1] * air.fg * this.fogLight, FOG.color[2] * air.fb * this.fogLight);
    mu.uTint.value.set(air.fr, air.fg, air.fb).multiplyScalar(1 / Math.max(1, (air.fr + air.fg + air.fb) / 3)); mu.uHalo.value = 0.62 * air.glow;
    this.tint.lerp(lamps.tint(this.tintNow), 1 - Math.exp(-dt * 1.2));
    mu.uScatterCount.value = streamer.scatterLamps(camera.position, mu.uScatterPos.value, mu.uScatterCol.value);
    mu.uTime.value = t;
    // 画質「低」では、至近用の形と細かな凹凸を省く
    streamer.fine = post.quality !== 'low';
    mu.uDetail.value = post.quality === 'low' ? 0 : 1;
    mu.uExposure.value = eye.update(dt, lamps, player.pos.x, player.pos.z, player.onStair);
    drifts.update(t, dt, lamps, eye.value, mu.uFogDensity.value);
    post.air.set(camera, this.gather(), { time: t, exposure: eye.value, sat: air.sat });
    const du = (dust.material as THREE.ShaderMaterial).uniforms;
    du.uTime.value = t; du.uCam.value.copy(camera.position); du.uScale.value = renderer.getPixelRatio() * innerHeight / 900;
    du.uLevel.value = here * eye.value; du.uColor.value.copy(this.tint);
    moveDust(dust, dt, air);
  }

  /** 見えている室の空気の塊（霧・煙・光の柱…）を集める */
  private gather() {
    const { player, lamps } = this.o, volumes = this.volumes;
    volumes.length = 0;
    const lit = (dr: number, dq: number, dz: number) => {
      const out = new THREE.Vector3(), c = new THREE.Vector3();
      for (const i of [0, 1] as const) out.add(lamps.halo(dr, dq, dz, i, c));
      out.multiplyScalar(0.14);
      if (lamps.glow(dr, dq, dz, 0, c, new THREE.Vector3())) out.addScaledVector(c, 0.12);
      return out;
    };
    for (let dz = -1; dz <= 1; dz++) for (let dr = -4; dr <= 4; dr++) for (let dq = -1; dq <= 1; dq++) {
      if (dz !== 0 && (dr !== 0 || dq !== 0)) continue;
      for (const v of cellState(player.q + dq, player.r + dr, player.z + dz).volumes) {
        const tall = v.ry > 9; // 換気孔を貫くものは、柱ごとに 1 つだけ
        if (tall && dz !== 0) continue;
        volumes.push({ v, x: dr * P + v.x, y: dz * H + v.y, z: dq * D + v.z, lit: lit(dr, dq, dz), y0: tall ? -1e3 : dz * H, y1: tall ? 1e3 : dz * H + CEIL });
      }
    }
    const c = lamps.events.cloud(P);
    if (c) volumes.push({ v: c, x: c.x, y: c.y, z: c.z, lit: lit(0, 0, 0), y0: 0, y1: CEIL });
    return volumes;
  }
}
