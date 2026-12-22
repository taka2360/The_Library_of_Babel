import * as THREE from 'three';

// 質感の元になる絵を、起動時に GPU で一度だけ描く（外部の画像は使わない）。
// 1 種類につき 2 枚: 凹凸（傾き 2 成分・高さ・粗さ）と、色むら（倍率 3 成分・種類ごとの予備）。
// ミップマップと異方性フィルタが効くので、近くでは細かく、遠くでもちらつかない。

/** 層の番号と、絵 1 枚ぶんの大きさ（m）。シェーダーの LAYER と一致させる */
export const LAYERS = [
  { id: 'WOOD', w: 0.5, h: 2.0 }, { id: 'HIDE', w: 0.16, h: 0.16 }, { id: 'PLASTER', w: 1.7, h: 1.7 }, { id: 'STONE', w: 1.3, h: 1.3 },
  { id: 'METAL', w: 0.42, h: 0.42 }, { id: 'CLOTH', w: 0.09, h: 0.09 }, { id: 'MARBLE', w: 1.9, h: 1.9 },
] as const;

const noise = /* glsl */ `
precision highp float;
varying vec2 vUv;
uvec2 pcg(uvec2 v) { v = v * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; return v; }
vec2 rnd(vec2 i, vec2 per, float s) { i = mod(i, per); return vec2(pcg(uvec2(i + 0.5) + uvec2(uint(s * 131.0), uint(s * 717.0)))) / 4294967295.0; }
// 周期のある勾配ノイズ（-1..1 ほど）。p は 0..1、per = 1 枚の中の升の数
float gn(vec2 p, vec2 per, float s) {
  p *= per; vec2 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define G(o) dot(normalize(rnd(i + o, per, s) - 0.5 + 1e-4), f - o)
  return 1.5 * mix(mix(G(vec2(0, 0)), G(vec2(1, 0)), u.x), mix(G(vec2(0, 1)), G(vec2(1, 1)), u.x), u.y);
}
float fb(vec2 p, vec2 per, int oct, float s) { float a = 0.5, r = 0.0; for (int i = 0; i < oct; i++) { r += a * gn(p, per, s + float(i)); per *= 2.0; a *= 0.5; } return r; }
// 最も近い点への距離と、2 番目との差、その点の乱数
vec3 cells(vec2 p, vec2 per, float s) {
  p *= per; vec2 i = floor(p), f = p - i; float a = 9.0, b = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(x, y), r = rnd(i + o, per, s); float d = length(o + r - f); if (d < a) { b = a; a = d; id = r.x; } else b = min(b, d); }
  return vec3(a, b - a, id);
}
`;
/** それぞれの絵: height(p) = 高さ（mm）、look(p, h, 粗さ) = 色の倍率と予備 */
const DRAW: Record<(typeof LAYERS)[number]['id'], string> = {
  // 板目: 年輪の帯が節のまわりでゆがみ、導管が縦に細く走る
  WOOD: /* glsl */ `
    float warp(vec2 p) { return fb(p, vec2(2, 1), 4, 3.0) * 0.16 + fb(p, vec2(5, 2), 3, 9.0) * 0.035; }
    float rings(vec2 p) { float t = (p.x + warp(p)) * 21.0; t = fract(t); return smoothstep(0.0, 0.72, t) * smoothstep(1.0, 0.9, t); }
    float pores(vec2 p) { vec3 c = cells(p, vec2(150, 30), 5.0); vec3 d = cells(p + 0.37, vec2(260, 46), 15.0); float k = smoothstep(0.30, 0.10, c.x) * step(0.45, c.z); return max(k, 0.6 * smoothstep(0.26, 0.10, d.x) * step(0.5, d.z)); }
    float height(vec2 p) { return -0.11 * pores(p) * (0.5 + 0.8 * rings(p)) + 0.035 * rings(p) + 0.03 * fb(p, vec2(90, 6), 3, 33.0) + 0.10 * fb(p, vec2(3, 2), 3, 41.0); }
    vec4 look(vec2 p, float h, out float rough) {
      float r = rings(p), k = pores(p), f = fb(p, vec2(120, 5), 3, 51.0), m = fb(p, vec2(3, 2), 4, 61.0), ray = smoothstep(0.35, 0.7, gn(p, vec2(40, 14), 71.0));
      vec3 c = mix(vec3(1.10, 1.07, 1.02), vec3(0.74, 0.66, 0.59), r * 0.72);
      c *= 1.0 + 0.34 * f + 0.30 * m; c *= 1.0 + 0.10 * ray; c *= mix(vec3(1.0), vec3(0.42, 0.36, 0.32), k * 0.8);
      rough = 0.42 + 0.16 * k + 0.09 * m + 0.10 * r + 0.07 * f;
      return vec4(c, 0.5 + 0.5 * m);
    }`,
  // なめし革: 大小のしぼと、曲げじわ、擦れ
  HIDE: /* glsl */ `
    float height(vec2 p) { vec2 q = p + 0.012 * vec2(gn(p, vec2(9), 3.0), gn(p, vec2(9), 4.0)); vec3 a = cells(q, vec2(56), 1.0), b = cells(q, vec2(110), 2.0);
      return 0.13 * smoothstep(0.0, 0.42, a.y) + 0.05 * smoothstep(0.0, 0.4, b.y) + 0.10 * fb(p, vec2(6), 4, 8.0) - 0.10 * smoothstep(0.06, 0.0, abs(gn(p, vec2(5, 9), 12.0))); }
    vec4 look(vec2 p, float h, out float rough) {
      float a = smoothstep(0.0, 0.42, cells(p + 0.012 * vec2(gn(p, vec2(9), 3.0), gn(p, vec2(9), 4.0)), vec2(56), 1.0).y), m = fb(p, vec2(4), 5, 20.0), s = smoothstep(0.28, 0.6, fb(p, vec2(11, 8), 4, 30.0));
      vec3 c = vec3(0.66 + 0.36 * a) * (1.0 + 0.55 * m); c = mix(c, vec3(1.5, 1.38, 1.22), s * 0.45);
      rough = 0.50 - 0.10 * a + 0.22 * m + 0.14 * s; return vec4(c, 0.5 + 0.8 * m);
    }`,
  // 漆喰: 鏝（こて）の跡と、毛すじのひび、砂粒
  PLASTER: /* glsl */ `
    float crack(vec2 p) { vec2 q = p + 0.05 * vec2(fb(p, vec2(4), 4, 1.0), fb(p, vec2(4), 4, 2.0)); return smoothstep(0.018, 0.0, cells(q, vec2(3), 6.0).y) * smoothstep(-0.05, 0.25, gn(p, vec2(3), 14.0)); }
    float height(vec2 p) { float t = abs(gn(p + 0.03 * gn(p, vec2(5), 7.0), vec2(9, 5), 5.0)); return 0.9 * fb(p, vec2(3), 4, 11.0) + 0.42 * smoothstep(0.0, 0.5, t) + 0.10 * fb(p, vec2(60), 4, 17.0) - 0.5 * crack(p); }
    vec4 look(vec2 p, float h, out float rough) { float m = fb(p, vec2(2), 6, 23.0), s = fb(p, vec2(24), 4, 29.0); rough = 0.84 + 0.12 * s; vec3 c = vec3(0.98) * (1.0 + 0.32 * m + 0.14 * s); c *= mix(vec3(1.0), vec3(1.05, 0.97, 0.84), smoothstep(-0.1, 0.4, fb(p, vec2(3), 4, 37.0))); return vec4(c * (1.0 - 0.5 * crack(p)), 0.5 + m); }`,
  // 石灰岩: 鑿（のみ）の浅い跡・穴・貝殻の粒
  STONE: /* glsl */ `
    float pits(vec2 p) { vec3 c = cells(p, vec2(46), 3.0), d = cells(p, vec2(120), 4.0); return max(smoothstep(0.28, 0.08, c.x) * step(0.72, c.z), 0.6 * smoothstep(0.3, 0.1, d.x) * step(0.62, d.z)); }
    float height(vec2 p) { return -0.55 * pits(p) + 0.55 * fb(p, vec2(5), 5, 9.0) + 0.09 * gn(p + 0.01 * gn(p, vec2(20), 8.0), vec2(16, 130), 13.0) + 0.09 * fb(p, vec2(110), 3, 19.0); }
    vec4 look(vec2 p, float h, out float rough) { float m = fb(p, vec2(3), 6, 21.0), s = fb(p, vec2(40), 4, 27.0), k = pits(p); rough = 0.70 + 0.2 * s + 0.12 * k; vec3 c = mix(vec3(0.90, 0.87, 0.82), vec3(1.12, 1.07, 0.96), smoothstep(-0.35, 0.35, m)) * (1.0 + 0.34 * s); return vec4(c * (1.0 - 0.45 * k), 0.5 + m); }`,
  // 鋳物の金属: ゆるい鋳肌・擦り傷・くぼみに残る錆
  METAL: /* glsl */ `
    float scratch(vec2 p) { float r = 0.0; for (int i = 0; i < 5; i++) { float k = float(i); vec2 q = i % 2 == 0 ? p : p.yx; q.y = q.y + (mod(k, 3.0) - 1.0) * q.x; r = max(r, smoothstep(0.965, 0.995, 1.0 - abs(gn(q, vec2(3.0 + k, 58.0 + k * 13.0), 40.0 + k)) * 3.0) * step(0.1, gn(p, vec2(6), 50.0 + k))); } return r; }
    float height(vec2 p) { return 0.16 * fb(p, vec2(10), 4, 1.0) + 0.02 * fb(p, vec2(80), 3, 7.0) - 0.022 * scratch(p); }
    vec4 look(vec2 p, float h, out float rough) { float m = fb(p, vec2(4), 6, 11.0), f = fb(p, vec2(26), 4, 13.0), s = scratch(p); float pat = smoothstep(0.02, 0.34, m + 0.5 * f - 0.4 * s); rough = 0.27 + 0.11 * f + 0.10 * m + 0.05 * s + 0.26 * pat; return vec4(vec3(1.0 + 0.30 * f + 0.25 * s - 0.1 * m), pat); }`,
  // 平織の布
  CLOTH: /* glsl */ `
    vec2 weave(vec2 p) { vec2 q = p * 40.0 + 0.12 * vec2(gn(p, vec2(14), 1.0), gn(p, vec2(14), 2.0)), f = fract(q) - 0.5; float o = mod(floor(q.x) + floor(q.y), 2.0); vec2 a = o > 0.5 ? f : f.yx; return vec2(sqrt(max(0.0, 1.0 - 4.0 * a.x * a.x)) * (0.55 + 0.45 * cos(a.y * 3.14159)), rnd(o > 0.5 ? vec2(floor(q.x), 0.0) : vec2(floor(q.y), 1.0), vec2(40), 6.0).x); }
    float height(vec2 p) { return 0.55 * weave(p).x + 0.05 * gn(p, vec2(160), 9.0); }
    vec4 look(vec2 p, float h, out float rough) { vec2 w = weave(p); rough = 0.93; return vec4(vec3((0.5 + 0.55 * w.x) * (0.85 + 0.3 * w.y)) * (1.0 + 0.3 * fb(p, vec2(5), 4, 15.0)), 0.5); }`,
  // 磨いた床石: 雲のような斑と、枝分かれする細い脈、踏み減り
  MARBLE: /* glsl */ `
    float vein(vec2 p, float n, float s) { vec2 q = p + 0.11 * vec2(fb(p, vec2(3), 5, s), fb(p, vec2(3), 5, s + 7.0)); return pow(1.0 - min(1.0, abs(gn(q, vec2(n), s + 13.0)) * 2.4), 16.0) * smoothstep(-0.25, 0.4, gn(p, vec2(3), s + 17.0)); }
    float height(vec2 p) { vec3 c = cells(p, vec2(90), 3.0); return 0.30 * fb(p, vec2(4), 4, 1.0) + 0.025 * fb(p, vec2(70), 3, 5.0) - 0.16 * smoothstep(0.22, 0.05, c.x) * step(0.9, c.z) - 0.05 * vein(p, 4.0, 31.0); }
    vec4 look(vec2 p, float h, out float rough) { float m = fb(p, vec2(3), 6, 21.0), f = fb(p, vec2(22), 4, 25.0), a = vein(p, 4.0, 31.0), b = vein(p, 7.0, 47.0); rough = 0.27 + 0.16 * smoothstep(-0.3, 0.5, fb(p, vec2(4), 5, 61.0)) + 0.14 * f + 0.1 * a; vec3 c = vec3(1.0 + 0.75 * m + 0.26 * f); c = mix(c, vec3(1.95, 1.75, 1.42), 0.5 * a + 0.28 * b); return vec4(c, 0.5 + m); }`,
};

export interface MaterialMaps { bump: THREE.Texture; tone: THREE.Texture; /** 描き終わり。これを待ってから使う */ ready: Promise<void> }

/** 質感の絵を描く。size = 1 枚の画素数。シェーダーの用意は裏で並行して進むので、そのあいだに光を焼ける */
export function paintMaterials(renderer: THREE.WebGLRenderer, size: number): MaterialMaps {
  const rt = new THREE.WebGLArrayRenderTarget(size, size, LAYERS.length, { count: 2, depthBuffer: false, format: THREE.RGBAFormat, type: THREE.UnsignedByteType });
  for (const t of rt.textures) {
    t.wrapS = t.wrapT = (t as unknown as { wrapR: THREE.Wrapping }).wrapR = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.generateMipmaps = false; t.colorSpace = THREE.NoColorSpace;
  }
  // 先に高さだけを描き、傾きはその差から求める（高さの式を何度も展開すると、シェーダーの用意に十秒以上かかる）
  const relief = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, format: THREE.RedFormat, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const quad = new THREE.PlaneGeometry(2, 2), cam = new THREE.Camera();
  const pass = (id: (typeof LAYERS)[number]['id'], w: number, h: number, first: boolean) => {
    const [height, tone] = DRAW[id].split('vec4 look('), mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
      uniforms: { uSize: { value: new THREE.Vector2(w, h) }, uRelief: { value: relief.texture } },
      vertexShader: 'out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: noise.replace('varying vec2', 'in vec2') + (first
        ? `layout(location = 0) out vec4 oH; ${height} void main() { oH = vec4(height(vUv), 0.0, 0.0, 1.0); }`
        : `layout(location = 0) out vec4 oN; layout(location = 1) out vec4 oC; uniform vec2 uSize; uniform sampler2D uRelief;
          ${height.replace(/float height\(vec2 p\)[\s\S]*$/, '')} vec4 look(${tone}
          float at(ivec2 o) { ivec2 n = textureSize(uRelief, 0); return texelFetch(uRelief, (ivec2(gl_FragCoord.xy) + o + n) % n, 0).r; }
          void main() {
            float h = at(ivec2(0)), r; vec4 c = look(vUv, h, r);
            // 傾き = 高さ(mm) の差 ÷ 距離(mm)
            vec2 s = vec2(at(ivec2(1, 0)) - at(ivec2(-1, 0)), at(ivec2(0, 1)) - at(ivec2(0, -1))) * float(textureSize(uRelief, 0).x) / (2000.0 * uSize);
            oN = vec4(clamp(s * 0.5 + 0.5, 0.0, 1.0), clamp(h * 0.5 + 0.5, 0.0, 1.0), clamp(r, 0.03, 1.0));
            oC = clamp(vec4(c.rgb * 0.5, c.a), 0.0, 1.0);
          }`),
    });
    const scene = new THREE.Scene(); scene.add(new THREE.Mesh(quad, mat));
    return { scene, mat };
  };
  const all = LAYERS.map((l) => [pass(l.id, l.w, l.h, true), pass(l.id, l.w, l.h, false)] as const);
  const on = (t: THREE.WebGLRenderTarget | null, layer: number, f: () => void) => { const old = renderer.getRenderTarget(); renderer.setRenderTarget(t, layer); f(); renderer.setRenderTarget(old); };
  const compiled = Promise.all(all.flatMap(([a, b]) => { const w: Promise<unknown>[] = []; on(relief, 0, () => w.push(renderer.compileAsync(a.scene, cam))); on(rt, 0, () => w.push(renderer.compileAsync(b.scene, cam))); return w; }));
  const ready = compiled.then(() => {
    all.forEach(([a, b], i) => {
      on(relief, 0, () => renderer.render(a.scene, cam));
      if (i === LAYERS.length - 1) for (const t of rt.textures) t.generateMipmaps = true; // 縮小画像は、最後にまとめて作る
      on(rt, i, () => renderer.render(b.scene, cam));
      a.mat.dispose(); b.mat.dispose();
    });
    relief.dispose(); quad.dispose();
  });
  return { bump: rt.textures[0], tone: rt.textures[1], ready };
}

// ───────────────────────── 背表紙の字と飾り ─────────────────────────

/** 横 8 × 縦 4 升。0-21 = 題の字、24-31 = 箔押しの飾り */
export function createToolingTexture(letters: string): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas'); c.width = S * 8; c.height = S * 4;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = g.strokeStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineCap = 'round';
  g.font = `600 ${S * 0.94}px Georgia, "Times New Roman", serif`;
  [...letters.toUpperCase()].forEach((k, i) => { g.save(); g.translate(((i % 8) + 0.5) * S, (Math.floor(i / 8) + 0.53) * S); const w = g.measureText(k).width; g.scale(Math.min(1, (S * 0.84) / w), 1); g.fillText(k, 0, 0); g.restore(); });
  const petal = (r: number, w: number) => { g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(w, -r * 0.35, w * 0.8, -r * 0.8, 0, -r); g.bezierCurveTo(-w * 0.8, -r * 0.8, -w, -r * 0.35, 0, 0); g.fill(); };
  const dot = (x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
  const round = (n: number, f: () => void) => { for (let i = 0; i < n; i++) { g.save(); g.rotate((i / n) * Math.PI * 2); f(); g.restore(); } };
  const hole = (r: number) => { g.save(); g.fillStyle = '#000'; dot(0, 0, r); g.restore(); };
  const art: (() => void)[] = [
    () => { round(8, () => petal(52, 11)); hole(13); dot(0, 0, 8); },                                                   // 八弁の花
    () => { round(4, () => { petal(56, 15); dot(24, -24, 6); }); hole(9); dot(0, 0, 5); },                               // 四葉
    () => { for (const s of [-1, 1]) for (const [y, r] of [[34, 34], [10, 30], [-14, 22]]) { g.save(); g.translate(0, y); g.rotate(s * 0.95); petal(r, 10); g.restore(); } g.fillRect(-2.5, -44, 5, 100); g.save(); g.translate(0, -26); petal(32, 10); g.restore(); }, // 葉のついた枝
    () => { round(6, () => { g.lineWidth = 6; g.beginPath(); g.arc(0, -30, 16, 0, 7); g.stroke(); }); dot(0, 0, 9); },   // 組み輪
    () => { g.lineWidth = 6; g.strokeRect(-34, -34, 68, 68); g.save(); g.rotate(Math.PI / 4); g.strokeRect(-34, -34, 68, 68); g.restore(); dot(0, 0, 10); }, // 八芒
    () => { g.lineWidth = 7; for (const s of [-1, 1]) { g.beginPath(); for (let i = 0; i <= 40; i++) { const t = i / 40, a = t * 7.5, r = 24 * (1 - t) + 3; g.lineTo(s * (26 - Math.cos(a) * r), 8 + Math.sin(a) * r); } g.stroke(); } g.save(); g.translate(0, 12); petal(62, 12); g.restore(); dot(0, 34, 7); }, // 渦と葉
    () => { g.save(); g.rotate(Math.PI / 4); g.fillRect(-30, -30, 60, 60); g.restore(); g.save(); g.fillStyle = '#000'; round(4, () => petal(30, 8)); g.restore(); round(4, () => dot(0, -54, 5)); }, // 菱
    () => { for (let i = 0; i < 6; i++) { g.save(); g.rotate((i / 6) * Math.PI * 2); g.beginPath(); g.moveTo(0, -56); g.lineTo(11, -20); g.lineTo(-11, -20); g.fill(); g.restore(); } g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 18, 0, 7); g.stroke(); dot(0, 0, 6); }, // 星
  ];
  art.forEach((f, i) => { g.save(); g.translate((i + 0.5) * S, 3.5 * S); f(); g.restore(); });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
  return t;
}
