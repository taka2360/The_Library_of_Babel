import { FLAG } from '../../world/lamps';

// 面の塗りの本体。光を集めて、映り込みを重ねる。

export const main = /* glsl */ `
void main() {
  gFw = length(fwidth(vLocal)) * 0.7;
  gFwUv = fwidth(vUv);
#if PART == 1
  const int mat = 5;
  const bool prop = false;
#else
  int mat = int(vMat + 0.5);
#ifdef PLAIN
  const bool prop = false;
#else
  bool prop = mat >= 32;
  if (prop) mat -= 32;
#endif
#endif
  gPx = dFdx(vWorld); gPy = dFdy(vWorld); gUx = dFdx(vUv); gUy = dFdy(vUv);
  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld), gn = n;
  vec3 p = vLocal;
  gTurn = grain(gl_FragCoord.xy) * 6.2831853;
  Surf s = surface(mat, prop, p, vTex, n, V);

  vec3 col;
  float dist = length(cameraPosition - vWorld);
  vec3 ownAmb = lightRow(vRow, 6).rgb * uAmbient; // 影の中の、ごく弱い光
#if PART == 2
  if (mat == 12) { // 扉の下の光: ホールの光と同じ色
    vec4 g = lightRow(vRow, 4);
    col = g.rgb * 4.4 + hueOf(g.rgb) * 0.05;
  } else if (mat == 15) { // 炎・浮かぶ灯り: 縁がわずかに暗い
    col = vBook * uLampEmissive * (0.35 + 0.65 * pow(max(dot(n, V), 0.0), 0.8)) * 0.9;
  } else
#endif
  if (s.emissive > 0.0) {
    // ランプの果実: 乳白の硝子。芯がいちばん明るく、縁は厚みで琥珀色に沈む。弱った灯りは芯だけが残る
    vec4 own = lightRow(vRow, p.z > 0.0 ? 0 : 1);
    float lv = own.w, nv = max(dot(n, V), 0.0);
    vec3 ownTint = hueOf(own.rgb);
    float rim = pow(nv, mix(2.6, 0.6, smoothstep(0.05, 0.6, lv)));
    float ang = atan(n.z, n.x), rib = 0.98 + 0.02 * cos(ang * 10.0) * smoothstep(0.97, 0.6, abs(n.y)); // 果実の筋
    float cloud = 0.88 + 0.24 * fbm(p * 34.0, gFw * 34.0);
    vec3 skin = mix(ownTint * ownTint * ownTint, ownTint * ownTint, smoothstep(0.0, 0.75, nv));
    col = skin * uLampEmissive * (0.42 * smoothstep(0.0, 0.5, lv) + 0.98 * rim) * cloud * rib * pow(lv, 0.8);
  } else {
    // 横通路は x が大きい側だけ（同じ奥行きにある寝室の中は、ホールと同じ扱い）
    bool inPassage = p.z > HHW + 0.005 && p.x > A_ + 2.0;
    bool inHall = !inPassage && p.x > A_ - 0.01;
    vec3 dd = vec3(0.0), sp = vec3(0.0), bb = vec3(0.0);
    // 照らしうるランプを 1 つのループで回す。1 灯ずつ書き並べると遮蔽判定が灯の数だけ展開され、
    // Direct3D でのコンパイルが何十秒もかかる
#ifdef PLAIN
    int k0 = inPassage ? 25 : inHall ? 17 : 0, k1 = inPassage ? 33 : inHall ? 21 : 14;
#else
    int k0 = inPassage ? 25 : inHall ? 17 : 0;
    int k1 = inPassage ? ((vFlags & ${FLAG.PASS_GLOW}) != 0 ? 35 : 33) : inHall ? ((vFlags & ${FLAG.HALL_GLOW}) != 0 ? 25 : 21) : ((vFlags & ${FLAG.ROOM_GLOW}) != 0 ? 17 : 14);
#endif
    bool close = dist < 13.0;
    for (int k = k0; k < k1; k++) addLight(p, gn, s.n, V, SRC[k], close && SRC[k].w < 2 && (SRC[k].x | SRC[k].y | SRC[k].z) == 0, s.rough, s.f0, dd, sp, bb);
    float ao = clamp(vAO.x, 0.0, 1.0); // 縁の画素では補間がわずかに 0 を割る
    if (inHall) ao *= mix(1.0, 0.25, smoothstep(0.2, 1.1, abs(p.z) - HHW)); // 半開きの扉の奥は、ほとんど見えない
    vec3 bent = vAO.yzw * 2.0 - 1.0; // いちばん開けている向き。跳ね返った光は、そちらから届く
    bent = dot(bent, bent) > 2.0 ? gn : normalize(bent + gn * 0.02);
    vec3 albedo = s.albedo;
    giGather(vCI, vRow, p + gn * 0.09 + bent * 0.07, true);
    { float lift = inPassage ? 10.0 : inHall ? 8.5 : 1.0; giL0 *= lift; giL1 *= lift; } // ホールと通路の奥まで、光がにじむ
    vec3 indirect = (giDiffuse(normalize(mix(s.n, bent + (s.n - gn), 0.7 * (1.0 - ao)))) * 0.8 * uGIGain + giL0 * (0.32 * uGIGain) + bb * 0.16 + ownAmb * 1.3) * ao;
    sp = sp * (9.0 / (9.0 + max(sp.r, max(sp.g, sp.b)))); // 金具の一点だけが、目を射るほど光らないように
    col = albedo * (dd + indirect) + s.glow + sp;
    float nvs = max(dot(s.n, V), 0.0), so = clamp(pow(nvs + ao, exp2(-16.0 * s.rough - 1.0)) - 1.0 + ao, 0.0, 1.0); // 隅では映り込みも届かない
    // まわりの映り込み。粗い面ほど弱く、浅い角度ほど強い
    float nv5 = 1.0 - max(dot(s.n, V), 0.0); nv5 = nv5 * nv5 * nv5 * nv5 * nv5;
    vec3 Fe = (s.f0 + (max(vec3(1.0 - s.rough), s.f0) - s.f0) * nv5) * s.env * (1.0 - 0.35 * s.rough) * so;
#if PART == 1 || PART == 3
    vec3 Re = reflect(-V, s.n), around;
    if (!inHall && !inPassage) around = shell(p, Re, 0.0);
    else around = giRadiance(Re) * uGIGain;
#if PART == 1
    if (n.y > 0.5 && mirrored(vWorld.y)) {
      vec3 seen = mirrorLook(vWorld, s.n - n, mix(s.rough, 0.04, s.wet), dist, gTurn) / uExposure;
      around = seen;
      if (s.wet > 0.01) { // 水: 浅い角度ほど、鏡のように
        float fw = 0.10 + 0.90 * pow(1.0 - max(dot(n, V), 0.0), 3.5);
        col = mix(col, col * (1.0 - fw) + seen * cellRow(vRow, 3).rgb * fw, s.wet);
      }
    }
#endif
    col += around * Fe * (PART == 3 ? 1.5 : 1.0);
#else
    col += (giRadiance(reflect(-V, s.n)) * uGIGain + (bb * 0.1 + ownAmb) * ao) * Fe;
#endif
#if PART == 1
    if (s.wet > 0.01 && !mirrored(vWorld.y)) col += waterReflect(p, V, !inHall && !inPassage) * s.wet;
#elif PART == 2
    // 銘板: 刻んだ字の縁だけは、近づけば暗がりでも読める
    if (mat == 11) col += vec3(0.95, 0.72, 0.38) * (0.045 + 0.3 * dot(giL0 + bb * 0.2, vec3(0.333))) * (1.0 + s.wet) * smoothstep(7.0, 1.5, dist);
    if (mat == 6) {
      // 古い鏡: 銀が曇り、縁ほど黒ずむ
      float haze = fbm(vec3(vUv * vec2(3.0, 6.0), 4.0), gFwUv.y * 6.0);
      vec2 eg = min(vUv, 1.0 - vUv) * vec2(0.62, 1.2);
      float worn = smoothstep(0.0, 0.09, min(eg.x, eg.y) + (haze - 0.5) * 0.08);
      col += mirrorReflect(p, reflect(-V, n)) * (0.55 + 0.45 * haze) * worn + (0.003 + 0.006 * haze) * (0.3 * hueOf(ownAmb) + giL0 * 2.0);
    }
#endif
  }

#if PART == 4
  if (mat == 2 && !prop && uHoverId >= 0.0 && abs(floor(vBook.x * 640.0 + 0.5) - uHoverId) < 0.5 && distance(vCellOff, uHoverOff) < 0.01) {
    col = col * 2.4 + hueOf(ownAmb) * 0.05 * (0.6 + 0.4 * sin(uTime * 3.0));
  }
#endif

  gl_FragColor = vec4(col * uExposure, uMirrorQ.w > 0.5 ? max(vWorld.y - uMirrorQ.x, 0.0) : 1.0);
}
`;
