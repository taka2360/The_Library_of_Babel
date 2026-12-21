import * as THREE from 'three';
import { A, P, D, H, HALL_HW, SHELF_WALLS } from './world/layout';
import { buildCell, buildShaftCell, buildExtras } from './world/cell';
import { createLibraryMaterials, createDepthPrepassMaterial, FOG } from './render/libraryMaterial';
import { bakeAO } from './render/bake';
import { LibraryStreamer, SLOTS } from './world/streaming';
import { LampField } from './world/lamps';
import { climateAt, findCell, cellState } from './world/climate';
import { FallingPapers } from './world/papers';
import { Eye } from './render/exposure';
import { setObstacles } from './player/collision';
import { Post, Quality } from './render/post';
import { AutoQuality, gpuName, initialQuality } from './render/quality';
import { Player } from './player/controls';
import { createDust } from './world/dust';
import { pickBook, Hit } from './book/picking';
import { Reader } from './book/reader';
import { MapView } from './map/MapView';
import { Ambience } from './audio/ambience';
import { createSettingsUI } from './ui/settings';
import { SearchUI, Found, axisLog, logHypot } from './ui/search';
import { libraryReady } from './book/library';
import {
  loadSettings, saveSettings, loadPlace, savePlace, clearPlace, readUrl, placeUrl, bookUrl, copyText, Place, BookRef,
  readFind, findUrl, FindRef, loadWalked, saveWalked,
} from './state/persist';

const isMobile = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene();
const voidColor = new THREE.Color(0, 0, 0); // 描いていない遠くの室の代わりの色。毎フレーム霧に合わせる
scene.background = voidColor;
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 220);
const post = new Post(renderer, scene, camera);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); post.resize(); });

const lamps = new LampField(SLOTS);
const materials = createLibraryMaterials(lamps.tex, lamps.wave);
const material = materials[0]; // uniform は 3 つの材質で共有
const eye = new Eye();
const papers = new FallingPapers();
scene.add(papers.mesh);
const player = new Player(canvas);
const dust = createDust();
scene.add(dust);
const reader = new Reader();
const map = new MapView();
const audio = new Ambience();
const searchUI = new SearchUI();
libraryReady.catch((e) => console.error('[babel] library worker', e));

const ui = {
  title: document.getElementById('title') as HTMLElement,
  loading: document.getElementById('loading') as HTMLElement,
  enter: document.querySelector('#title .enter') as HTMLElement,
  keys: document.querySelector('#title .keys') as HTMLElement,
  loc: document.getElementById('loc') as HTMLElement,
  notice: document.getElementById('notice') as HTMLElement,
  perf: document.getElementById('perf') as HTMLElement,
  hint: document.getElementById('hint') as HTMLElement,
  cross: document.getElementById('cross') as HTMLElement,
};

// ── 設定 ──
const settings = loadSettings();
const gpu = gpuName(renderer);
const auto = new AutoQuality((q) => post.setQuality(q), initialQuality(gpu));
function applySettings() {
  player.settings.headBob = settings.headBob;
  player.settings.fov = settings.fov;
  player.settings.sensitivity = settings.sensitivity;
  lamps.flicker = settings.flicker ? 1 : 0;
  if (!settings.flicker) lamps.endWave();
  material.uniforms.uFlicker.value = lamps.flicker;
  audio.setVolume(settings.volume);
  auto.enabled = settings.quality === 'auto';
  const q: Quality = settings.quality === 'auto' ? auto.current : settings.quality;
  if (post.quality !== q) post.setQuality(q);
  if (post.fx.grain !== settings.grain || post.fx.vignette !== settings.vignette || post.fx.chroma !== settings.chroma) {
    post.setFx({ grain: settings.grain, vignette: settings.vignette, chroma: settings.chroma });
  }
  saveSettings(settings);
}
post.setQuality(settings.quality === 'auto' ? auto.current : settings.quality);
const settingsUI = createSettingsUI(ui.title, settings, () => applySettings(), {
  share: async () => {
    const ok = await copyText(placeUrl(currentPlace()));
    settingsUI.status(ok ? 'この場所の URL をコピーしました' : 'コピーできませんでした');
  },
  search: () => openSearch(),
  home: () => {
    setPlace({ q: 0, r: 0, z: 0, x: -1.2, zz: 1.0, yaw: -0.35, pitch: 0.05 });
    clearPlace();
    history.replaceState(null, '', location.pathname);
    settingsUI.status('はじめの六角形に戻りました');
  },
});
settingsUI.showPaused(false);
applySettings();

// ── 位置 ──
function currentPlace(): Place {
  return { q: player.q, r: player.r, z: player.z, x: player.pos.x, zz: player.pos.z, yaw: player.yaw, pitch: player.pitch };
}
function setPlace(p: Place) {
  player.q = p.q; player.r = p.r; player.z = p.z;
  player.onStair = false;
  player.pos.set(p.x, 0, p.zz);
  player.yaw = p.yaw; player.pitch = p.pitch;
  player.vel.set(0, 0);
  player.auto.stop();
  eye.reset();
}
const fromUrl = readUrl();
let pendingBook: BookRef | null = fromUrl.book;
let pendingFind: FindRef | null = readFind();
{
  const saved = loadPlace();
  const fmt = (p: Place) => `回廊 ${p.q}　·　室 ${p.r}　·　階 ${p.z}`;
  if (fromUrl.place) {
    setPlace(fromUrl.place);
    if (pendingBook) {
      // 本の棚の前に立つ
      const phi = SHELF_WALLS[pendingBook.wall];
      const nx = Math.cos(phi), nz = Math.sin(phi);
      player.pos.set(nx * (A - 1.35), 0, nz * (A - 1.35));
      player.yaw = Math.atan2(-nx, -nz);
      player.pitch = -0.15;
      settingsUI.setResume(`共有された本 — ${fmt(fromUrl.place)}　·　第 ${pendingBook.wall + 1} 壁 第 ${pendingBook.shelf + 1} 段 第 ${pendingBook.vol + 1} 巻`);
    } else settingsUI.setResume(`共有された場所 — ${fmt(fromUrl.place)}`);
  } else if (pendingFind) {
    if (saved) setPlace(saved);
    const t = pendingFind.text;
    settingsUI.setResume(`共有された検索 — 「${t.length > 40 ? t.slice(0, 40) + '…' : t}」の書かれた本`);
  } else if (saved) {
    setPlace(saved);
    settingsUI.setResume(`前回の場所から — ${fmt(saved)}`);
  }
}

// ── 歩いた距離 ──
const walked = loadWalked();
let walkedFrom = 0; // player.travelled のうち、足し込み済みのぶん
function countWalk() {
  walked.m += player.travelled - walkedFrom;
  walkedFrom = player.travelled;
  saveWalked(walked);
}
function showWalked() {
  countWalk();
  const d = walked.m < 1000 ? `${Math.round(walked.m)} m` : `${(walked.m / 1000).toFixed(1)} km`;
  settingsUI.setWalked(walked.m >= 10 ? `これまでに ${d} を歩き、${walked.rooms.toLocaleString('en-US')} の室を通った` : '');
}
showWalked();

// ── 短い知らせ ──
let noticeTimer = 0;
function notice(t: string, sec = 2.6) {
  ui.notice.textContent = t;
  ui.notice.style.opacity = '1';
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { ui.notice.style.opacity = '0'; }, sec * 1000);
}
player.auto.onChange = (on) => { if (on) notice('歩き続けます　·　Space で止まる'); else if (mode === 'walk') notice('', 0); };
let hinted = false;

// スマホ: 歩くことはできないが、マップだけは見られる
if (isMobile) {
  const mob = document.getElementById('mobile') as HTMLElement;
  mob.style.display = 'flex';
  document.getElementById('mobile-map')!.addEventListener('click', () => {
    map.standalone = true;
    map.open();
    mob.style.display = 'none';
  });
}

let streamer: LibraryStreamer | null = null;
type Mode = 'walk' | 'reading' | 'map' | 'search';
/** 本やマップを閉じたときに検索画面へ戻るか */
let returnToSearch = false;
/** いま開いている本が検索で見つけたものなら、その検索 */
let readerFind: FindRef | null = null;
let mode: Mode = 'walk' as Mode;

async function init() {
  const t0 = performance.now();
  const full = buildCell(0);
  const low = buildCell(1);
  const shaft = buildShaftCell();
  const tBuild = performance.now() - t0;
  const nb = [
    new THREE.Vector3(-P, 0, 0), new THREE.Vector3(P, 0, 0), new THREE.Vector3(0, 0, -D), new THREE.Vector3(0, 0, D),
    new THREE.Vector3(0, H, 0), new THREE.Vector3(0, -H, 0),
  ];
  await bakeAO(full, nb, { rays: 14, maxDist: 0.65, label: 'full' }, (f) => { ui.loading.textContent = `光を焼き付けています… ${Math.round(f * 85)}%`; });
  await bakeAO(low, nb, { rays: 10, maxDist: 0.65, label: 'low' }, (f) => { ui.loading.textContent = `光を焼き付けています… ${85 + Math.round(f * 15)}%`; });
  // 室ごとに違う小物は、AO を焼かずに別の形状として渡す（ない室の床に影だけが残らないように）
  const extras = [buildExtras(0), buildExtras(1)]; // 中景にも要る（遠くの室の椅子なども見えるように）
  const tBake = performance.now() - t0 - tBuild;
  console.info(`[babel] gpu="${gpu}" quality=${post.quality} verts full=${full.attributes.position.count} low=${low.attributes.position.count} shaft=${shaft.attributes.position.count} build=${tBuild.toFixed(0)}ms bake=${tBake.toFixed(0)}ms`);
  streamer = new LibraryStreamer([full, low, shaft, ...extras], materials, createDepthPrepassMaterial(), lamps);
  streamer.onObstacles = setObstacles;
  streamer.meshes.forEach((m) => scene.add(m));
  ui.loading.style.display = 'none';
  ui.enter.style.display = '';
  ui.keys.style.display = '';
  settingsUI.showPaused(true);
  (window as any).__babel = { lamps, eye, papers, goto, cellState, climateAt, player, renderer, post, material, camera, streamer, reader, map, audio, openBook, setMode: (m: Mode) => setMode(m) };
}

/** 開発用: 指定した特異な室へ移る（__babel.goto('flood') など。skip で何番目に近い室か） */
function goto(kind: Parameters<typeof findCell>[0], skip = 0) {
  const c = findCell(kind, { q: player.q, r: player.r, z: player.z }, skip);
  if (c) setPlace({ ...c, x: -3.4, zz: 1.2, yaw: -1.35, pitch: -0.08 });
  return c;
}

function setMode(m: Mode) {
  mode = m;
  ui.cross.style.display = m === 'walk' ? '' : 'none';
  ui.loc.style.display = m === 'map' ? 'none' : '';
  if (m !== 'walk') { player.keys.clear(); player.auto.stop(); if (document.pointerLockElement) document.exitPointerLock(); }
  auto.reset();
}

ui.title.addEventListener('click', () => {
  if (!streamer || isMobile) return;
  audio.start();
  if (pendingFind) {
    // 共有された検索は、入ってすぐに計算して本を開く
    const f = pendingFind;
    pendingFind = null;
    ui.title.classList.add('hidden');
    openSearch();
    searchUI.runRef(f).then((found) => { if (found) openFound(found); });
    return;
  }
  if (pendingBook) {
    // 共有された本は、入ってすぐに開く
    const b = pendingBook;
    pendingBook = null;
    ui.title.classList.add('hidden');
    setMode('reading');
    reader.open({ q: player.q, r: player.r, z: player.z, wall: b.wall, shelf: b.shelf, vol: b.vol }, b.page);
    audio.thump(0.5);
    return;
  }
  player.lock();
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  // 本やマップを開いているあいだは、タイトルを出さない
  ui.title.classList.toggle('hidden', locked || mode !== 'walk');
  if (!locked) { ui.enter.textContent = 'クリックして戻る'; ui.notice.style.opacity = '0'; showWalked(); }
  // はじめて入ったときに一度だけ、歩き続けられることを知らせる
  else if (!hinted) { hinted = true; setTimeout(() => { if (mode === 'walk' && player.locked && !player.auto.active) notice('Space　歩き続ける', 4.5); }, 6000); }
});

// ポインタロックできなかった（Esc で本を閉じた直後など）ときは、タイトルに戻ってクリックを待つ
document.addEventListener('pointerlockerror', () => { if (mode === 'walk') ui.title.classList.remove('hidden'); });

// ── 足音・頁の音 ──
player.onStep = (s, foot) => {
  const damp = player.onStair ? 0 : cellState(player.q, player.r, player.z).damp;
  audio.step(s * 0.8, { stair: player.onStair, pan: foot * 0.13, wet: damp >= 1 ? 1 : damp * 0.5 });
  audio.presence.onOwnStep(ear(), s);
};
const ear = () => ({
  q: player.q, r: player.r, z: player.z, x: camera.position.x, y: camera.position.y, w: camera.position.z, yaw: player.yaw, pitch: player.pitch,
});
reader.onTurn = () => audio.page();
reader.onShare = () => {
  const b = reader.book!;
  if (readerFind) return copyText(findUrl({ ...readerFind, page: reader.page }));
  return copyText(bookUrl(Number(b.q), Number(b.r), Number(b.z), { wall: b.wall, shelf: b.shelf, vol: b.vol, page: reader.page }));
};

// ── 本 ──
let hover: Hit | null = null;
const dir = new THREE.Vector3();

function openBook(h: Hit) {
  const b = { q: player.q + h.dq, r: player.r + h.dr, z: player.z, wall: h.wall, shelf: h.shelf, vol: h.vol };
  setMode('reading');
  readerFind = null;
  returnToSearch = false;
  reader.open(b);
  audio.thump(0.5);
  setTimeout(() => audio.page(), 160);
  ui.hint.style.opacity = '0';
}
reader.onClose = () => {
  audio.thump(0.7);
  readerFind = null;
  if (returnToSearch) { returnToSearch = false; setMode('search'); searchUI.open(); return; }
  setMode('walk'); player.lock();
};

// ── 検索 ──
function openSearch() {
  searchUI.from = { q: player.q, r: player.r, z: player.floor };
  ui.title.classList.add('hidden');
  setMode('search');
  searchUI.open();
}
function foundTarget(f: Found) {
  const i = f.res.info;
  const lx = axisLog(i.dr, P), lz = axisLog(i.dq, D), ly = axisLog(i.dz, H);
  map.target = {
    sx: i.dr.sign, lx, sz: i.dq.sign, lz, sy: i.dz.sign, ly, ld: logHypot([lx, lz, ly]),
    floorText: i.dz.sign === 0 ? '同じ階' : `${i.dz.sign > 0 ? '上' : '下'}へ 10^${i.dz.log.toFixed(i.dz.log < 10 ? 1 : 0)} 階`,
  };
}
function openFound(f: Found) {
  foundTarget(f);
  const a = f.res.addr, l = a.local;
  readerFind = f.ref;
  returnToSearch = true;
  searchUI.el.classList.remove('open');
  setMode('reading');
  reader.open({ q: a.q, r: a.r, z: a.z, wall: Math.floor(l / 160), shelf: Math.floor((l % 160) / 32), vol: l % 32 }, f.page,
    f.ref.mode === 'contains' ? { start: f.res.pos, len: f.len } : { start: 0, len: f.len });
  audio.thump(0.5);
}
searchUI.onOpenBook = openFound;
searchUI.onShowMap = (f) => {
  foundTarget(f);
  returnToSearch = true;
  searchUI.el.classList.remove('open');
  setMode('map');
  map.open();
  map.focusTarget();
};
searchUI.onShare = (f) => copyText(findUrl({ ...f.ref, page: f.page }));
searchUI.onClose = () => {
  setMode('walk');
  if (!document.pointerLockElement) ui.title.classList.remove('hidden');
};

canvas.addEventListener('mousedown', (e) => {
  if (mode === 'walk' && player.locked && e.button === 0 && hover) openBook(hover);
});

// ── マップ ──
function openMap() { setMode('map'); map.open(); audio.page(); }
// 層が変わるたび、遠くで頁をめくる音
map.onChapter = () => audio.page(1.2, 0);
map.onClose = () => {
  if (map.standalone) return;
  if (returnToSearch) { returnToSearch = false; setMode('search'); searchUI.open(); return; }
  setMode('walk'); player.lock();
};

let showPerf = false;
addEventListener('keydown', (e) => {
  if (e.code === 'F3') { e.preventDefault(); showPerf = !showPerf; ui.perf.style.display = showPerf ? 'block' : 'none'; }
  if (mode !== 'walk' || !streamer) return;
  if (e.code === 'KeyE' && hover) openBook(hover);
  if (e.code === 'Space') { e.preventDefault(); if (player.locked && !e.repeat) player.auto.toggle(player); }
  if (e.code === 'KeyM') openMap();
  if (e.code === 'KeyF') { e.preventDefault(); openSearch(); }
  const qk: Record<string, Quality> = { Digit1: 'low', Digit2: 'medium', Digit3: 'high', Digit4: 'ultra' };
  if (qk[e.code]) { settings.quality = qk[e.code]; applySettings(); }
});

// 位置の自動保存
setInterval(() => { if (streamer && mode === 'walk') { countWalk(); if (!player.onStair) savePlace(currentPlace()); } }, 2000);
addEventListener('beforeunload', () => { countWalk(); if (streamer && !player.onStair) savePlace(currentPlace()); });

const clock = new THREE.Clock();
let fpsAcc = 0, fpsN = 0, fps = 0;
const scatterTmp: THREE.Vector4[] = material.uniforms.uScatterPos.value;
let lastLoc = '', locTime = 0;
let cell = { q: NaN, r: NaN, z: NaN };
let air = climateAt(0, 0, 0, 0, 0);
const tint = new THREE.Color();

function frame() {
  requestAnimationFrame(frame);
  const dt = clock.getDelta();
  const t = clock.elapsedTime;
  if (map.isOpen) {
    map.player = { x: player.r * P + player.pos.x, z: player.q * D + player.pos.z, y: player.z * H + player.pos.y, q: player.q, r: player.r, floor: player.floor, yaw: player.yaw };
    map.update(dt);
    if (map.standalone) return; // スマホではマップだけ
  }
  if (streamer) {
    if (mode === 'walk') {
      if (player.locked || !player.auto.active) player.update(dt); // 一時停止中は漫歩も止める
      if (player.locked) auto.sample(dt);
    }
    const walking = mode === 'walk';
    streamer.update(player.q, player.r, player.z);
    if (player.q !== cell.q || player.r !== cell.r || player.z !== cell.z) {
      // 歩いて隣へ移ったときだけ数える（URL や「はじめの六角形へ戻る」での移動は数えない）
      if (Math.abs(player.q - cell.q) + Math.abs(player.r - cell.r) + Math.abs(player.z - cell.z) === 1) walked.rooms++;
      cell = { q: player.q, r: player.r, z: player.z };
      papers.rebase(cell.q, cell.r, cell.z);
      material.uniforms.uBase.value.set(cell.r, cell.z, cell.q);
    }
    lamps.update(t, walking ? dt : 0);
    player.applyCamera(camera);
    streamer.cull(camera, t);
    // 区域の空気: 霧・散乱・色を、歩くにつれてなめらかに寄せる
    air = climateAt(player.q, player.r, player.z, player.pos.x, player.pos.z);
    audio.update(ear(), walking ? dt : 0, { lamps, air, moving: player.still === 0, still: walking ? player.still : 0 });
    const mu = material.uniforms;
    mu.uFogDensity.value = FOG.density * (1 + air.haze * (air.haze > 0 ? 1.1 : 0.35));
    mu.uScatter.value = FOG.scatter * (1 + Math.max(0, air.haze) * 1.6);
    lamps.tint(tint);
    (mu.uScatterTint.value as THREE.Color).lerp(tint, 1 - Math.exp(-dt * 1.2));
    mu.uScatterCount.value = streamer.scatterLamps(camera.position, scatterTmp);
    mu.uTime.value = t;
    mu.uExposure.value = eye.update(dt, lamps, player.pos.x, player.pos.z, player.onStair);
    const here = (lamps.level(0, 0, 0, 0) + lamps.level(0, 0, 0, 1)) / 2;
    papers.update(t, tint, here, eye.value, mu.uFogDensity.value);
    voidColor.copy(mu.uScatterTint.value).multiplyScalar(mu.uScatter.value * 3.5 * here).add(mu.uFogColor.value).multiplyScalar(eye.value);
    const du = (dust.material as THREE.ShaderMaterial).uniforms;
    du.uTime.value = t; du.uCam.value.copy(camera.position); du.uScale.value = renderer.getPixelRatio() * innerHeight / 900;
    du.uLevel.value = here * eye.value; du.uColor.value.copy(mu.uScatterTint.value);
    // 現在地の表示: 変わってから数秒だけ。あとはホールの銘板を読めばよい
    const loc = `回廊 ${player.q}　·　室 ${player.r}　·　階 ${player.floor}`;
    if (loc !== lastLoc) { lastLoc = loc; locTime = t; ui.loc.textContent = loc; }
    ui.loc.style.opacity = t - locTime < 4 ? '1' : '0';
    // 狭い場所では音がこもる
    const px = player.pos.x, pz = player.pos.z;
    const enclosed = player.onStair ? 0.6 : Math.abs(px) > A || Math.abs(pz) > HALL_HW + 0.5 ? 1 : 0;
    audio.setEnclosure(enclosed);
    // 視線の先の本
    if (mode === 'walk') {
      camera.getWorldDirection(dir);
      hover = player.onStair ? null : pickBook(camera.position, dir);
      material.uniforms.uHoverId.value = hover ? hover.index : -1;
      if (hover) material.uniforms.uHoverOff.value.set(hover.dr * P, 0, hover.dq * D);
      ui.hint.style.opacity = hover && player.locked ? '1' : '0';
      ui.cross.style.opacity = hover ? '1' : '0';
    }
  }
  if (map.isOpen && mode === 'map') return; // マップの裏は描かない（負荷を下げる）
  post.render(dt);
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  if (showPerf) {
    const i = renderer.info.render;
    ui.perf.textContent = `${fps.toFixed(0)} fps  ${(1000 / Math.max(fps, 1)).toFixed(1)} ms\ncalls ${i.calls}  tris ${(i.triangles / 1e6).toFixed(2)}M\nquality ${post.quality}${auto.enabled ? ' (自動)' : ''}  1-4 で切替\ngpu ${gpu.slice(0, 48)}\npos ${player.pos.x.toFixed(2)} ${player.pos.y.toFixed(2)} ${player.pos.z.toFixed(2)} stair=${player.onStair}`;
  }
}
renderer.info.autoReset = false;
const origRender = post.render.bind(post);
post.render = (dt: number) => { renderer.info.reset(); origRender(dt); };

init().then(frame);
