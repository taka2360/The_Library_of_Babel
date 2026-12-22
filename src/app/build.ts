import * as THREE from 'three';
import { bakeLight } from '../render/bake';
import { bakeGI } from '../render/gi';
import { createDepthPrepassMaterial } from '../render/libraryMaterial';
import type { LampShadows } from '../render/shadow';
import { buildCell, buildExtras, buildShaftCell } from '../world/cell';
import { buildFineCell } from '../world/cellFine';
import type { LampField } from '../world/lamps';
import { D, H, P } from '../world/layout';
import { LibraryStreamer } from '../world/streaming';

export interface BuildParts { renderer: THREE.WebGLRenderer; materials: THREE.ShaderMaterial[]; lamps: LampField; shadows: LampShadows; /** 画質「低」で始めるか */ low: boolean; label: string }

/** 1 室ぶんの形を作り、光を焼き付けて、敷き詰める用意をする。progress = 0..1 */
export async function buildLibrary(o: BuildParts, progress: (f: number) => void): Promise<LibraryStreamer> {
  const t0 = performance.now();
  const fine = buildFineCell();
  const full = buildCell(0);
  const low = buildCell(1);
  const shaft = buildShaftCell();
  const tBuild = performance.now() - t0;
  const nb = [
    new THREE.Vector3(-P, 0, 0), new THREE.Vector3(P, 0, 0), new THREE.Vector3(0, 0, -D), new THREE.Vector3(0, 0, D),
    new THREE.Vector3(0, H, 0), new THREE.Vector3(0, -H, 0),
  ];
  const { uniforms } = o.materials[0];
  const say = (from: number, to: number) => (f: number) => progress((from + (to - from) * f) / 100);
  await bakeLight(fine, nb, { rays: 16, maxDist: 0.65, label: 'fine' }, say(4, 50));
  await bakeLight(full, nb, { rays: 14, maxDist: 0.65, label: 'full' }, say(50, 58));
  await bakeLight(low, nb, { rays: 10, maxDist: 0.65, label: 'low' }, say(58, 60));
  const tAO = performance.now() - t0 - tBuild;
  uniforms.uGI.value = await bakeGI(full, say(60, 94));
  o.shadows.render(o.renderer, o.low ? full : fine, full, o.low ? 512 : 1536);
  const tBake = performance.now() - t0 - tBuild;
  console.info(`[babel] ${o.label} verts fine=${fine.attributes.position.count} full=${full.attributes.position.count} low=${low.attributes.position.count} shaft=${shaft.attributes.position.count} build=${tBuild.toFixed(0)}ms bake=${tBake.toFixed(0)}ms (ao ${tAO.toFixed(0)}ms)`);
  return new LibraryStreamer([full, low, shaft, buildExtras(), fine], o.materials, createDepthPrepassMaterial(uniforms), o.lamps);
}
