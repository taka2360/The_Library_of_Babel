import * as THREE from 'three';
import { hiveDefs, hiveShape, hiveUniforms } from './hive.glsl';
import { hiveLighting, hiveMain, hiveSurfaces } from './hiveShade.glsl';
import { wireGlsl } from './wire.glsl';
import { Temporal, fullscreenVert } from './temporal';

// 第Ⅰ・Ⅱ層: いまの階から切り出した実体の模型と、そのまわりに果てしなく続く針金の図書館。
//
// 実体（hive.glsl.ts・hiveShade.glsl.ts）
//   全室が同一の構造なので、1 セル分の SDF を周期的に繰り返せば、どこまでも続く図書館になる。
//   それを床から 1.8 m の水平面で切り、見ている所を中心に六角形に切り出して、材質と灯りをつけて描く。
// 針金（wire.glsl.ts）
//   切り出した外側と、上下に重なるすべての階は、細い線と灯りだけで描く。実体の壁と線は、ぴったりつながる。
//
// 座標はすべて「基準の室（現在の階の、注視点に最も近い室）の床の中心」からの m。

const frag = /* glsl */ `
precision highp float; precision highp int;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oMot;
in vec2 vNdc;
uniform float uSolid; uniform float uGrow;
${hiveDefs}${hiveUniforms}${hiveShape}${hiveLighting}${hiveSurfaces}${wireGlsl}${hiveMain}`;

export class HiveLayer {
  mat: THREE.ShaderMaterial;
  pass: Temporal;

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: fullscreenVert, fragmentShader: frag, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: {
        uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
        uPrevVP: { value: new THREE.Matrix4() }, uJit: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2() }, uFrame: { value: 0 },
        uUnit: { value: 1 }, uOrigin: { value: new THREE.Vector3() }, uCut: { value: 1.8 }, uSeed: { value: new THREE.Vector3() },
        uPlayer: { value: new THREE.Vector3() }, uPlayerRoom: { value: new THREE.Vector2() }, uGaze: { value: 0 },
        uPatch: { value: new THREE.Vector3(0, 0, 15) }, uSolid: { value: 1 }, uGrow: { value: 0 },
        uWire: { value: new THREE.Vector4(14, 3, 50, 1) }, uLinePx: { value: 1.1 }, uLampA: { value: 1 }, uTen: { value: 0 }, uDrawR: { value: 1e4 },
        uTime: { value: 0 }, uPxAng: { value: 0.001 }, uScan: { value: 0 }, uSteps: { value: 200 }, uCells: { value: 64 }, uHiQ: { value: 1 },
      },
    });
    this.pass = new Temporal(this.mat, -100);
  }
}
