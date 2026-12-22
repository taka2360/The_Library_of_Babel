import * as THREE from 'three';
import { A, CEIL, P, D, H, HALL_HW, SHELF_WALLS } from './world/layout';
import { buildCell, buildShaftCell, buildExtras } from './world/cell';
import { createLibraryMaterials, createDepthPrepassMaterial, createNoiseTexture, FOG } from './render/libraryMaterial';
import { buildFineCell } from './world/cellFine';
import { bakeLight } from './render/bake';
import { paintMaterials } from './render/textures';
import { LibraryStreamer, SLOTS } from './world/streaming';
import { LampField } from './world/lamps';
import { createPropTable } from './world/props';
import { airHere, cellState, census, findCell, force, list, regionAt, type Air } from './world/anomaly';
import { DriftField } from './world/drift';
import type { Placed } from './render/airEffect';
import { Eye } from './render/exposure';
import { setObstacles } from './player/collision';
import { Post, Quality } from './render/post';
import { AutoQuality, gpuName, initialQuality } from './render/quality';
import { Player } from './player/controls';
import { createDust, moveDust } from './world/dust';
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
const noise = createNoiseTexture();
const post = new Post(renderer, scene, camera, noise);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); post.resize(); });

const lamps = new LampField(SLOTS);
const maps = paintMaterials(renderer, initialQuality(gpuName(renderer)) === 'low' ? 512 : 1024);
const materials = createLibraryMaterials(lamps, createPropTable(), noise, maps);
const material = materials[0]; // uniform は 3 つの材質で共有
const eye = new Eye();
const drifts = new DriftField();
const player = new Player(canvas);
const dust = createDust();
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
  if (!settings.flicker) lamps.events.end();
  lamps.refresh();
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
  const fine = buildFineCell();
  const full = buildCell(0);
  const low = buildCell(1);
  const shaft = buildShaftCell();
  const tBuild = performance.now() - t0;
  const nb = [
    new THREE.Vector3(-P, 0, 0), new THREE.Vector3(P, 0, 0), new THREE.Vector3(0, 0, -D), new THREE.Vector3(0, 0, D),
    new THREE.Vector3(0, H, 0), new THREE.Vector3(0, -H, 0),
  ];
  const say = (from: number, to: number) => (f: number) => { ui.loading.textContent = `光を焼き付けています… ${Math.round(from + (to - from) * f)}%`; };
  await bakeLight(fine, nb, { rays: 20, maxDist: 0.65, label: 'fine', shadows: true }, say(0, 75));
  await bakeLight(full, nb, { rays: 14, maxDist: 0.65, label: 'full', shadows: true }, say(75, 98));
  await bakeLight(low, nb, { rays: 10, maxDist: 0.65, label: 'low', shadows: false }, say(98, 100));
  const tBake = performance.now() - t0 - tBuild;
  console.info(`[babel] gpu="${gpu}" quality=${post.quality} verts fine=${fine.attributes.position.count} full=${full.attributes.position.count} low=${low.attributes.position.count} shaft=${shaft.attributes.position.count} build=${tBuild.toFixed(0)}ms bake=${tBake.toFixed(0)}ms`);
  streamer = new LibraryStreamer([full, low, shaft, buildExtras(), fine], materials, createDepthPrepassMaterial(material.uniforms), lamps);
  streamer.onObstacles = setObstacles;
  // シェーダーは、描き始める前にまとめて用意する（はじめて異変の室が見えた瞬間に止まらないように）
  ui.loading.textContent = '灯りをともしています…';
  await maps.ready;
  await post.warmUp([...streamer.meshes, drifts.group, dust]);
  scene.add(drifts.group, dust);
  streamer.meshes.forEach((m) => scene.add(m));
  scene.add(streamer.props.group);
  ui.loading.style.display = 'none';
  ui.enter.style.display = '';
  ui.keys.style.display = '';
  settingsUI.showPaused(true);
  (window as any).__babel = { lamps, eye, drifts, goto, show, list, census, regionAt, cellState, airHere, player, renderer, post, material, camera, streamer, reader, map, audio, openBook, setMode: (m: Mode) => setMode(m) };
}

/** 開発用: その異変のある、近くの室へ移る（__babel.goto('floor.flood') や 'theme.crimson'、'region.moon' など。skip で何番目に近い室か） */
function goto(id: string, skip = 0) {
  const c = findCell(id, { q: player.q, r: player.r, z: player.z }, skip);
  if (c) setPlace({ ...c, x: -3.4, zz: 1.2, yaw: -1.35, pitch: -0.08 });
  return c;
}

/** 開発用: いまの室に、決まった異変だけを出す（__babel.show(['light.hue', { h: 0.6 }], ['floor.flood'])。引数なしで元に戻る） */
function show(...what: [string, Record<string, unknown>?][]) {
  force(player.q, player.r, player.z, what.length ? what : null);
  streamer?.refresh(); drifts.rebase(player.q, player.r, player.z);
  return cellState(player.q, player.r, player.z);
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
  const f = cellState(player.q, player.r, player.z).floor, damp = player.onStair ? 0 : f.damp;
  audio.step(s * 0.8, { stair: player.onStair, pan: foot * 0.13, wet: damp >= 1 ? 1 : damp * 0.5, soft: player.onStair ? 0 : f.cover });
  lastStep = clock.elapsedTime;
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
let lastLoc = '', locTime = 0;
let cell = { q: NaN, r: NaN, z: NaN };
let air: Air = airHere(0, 0, 0, 0, 0);
/** 灯りの色（ゆっくり追いかける）、最後の足音の時刻 */
const tint = new THREE.Color(1, 0.74, 0.46), tintNow = new THREE.Color();
let lastStep = -9, fogLight = 1;

/** 見えている室の空気の塊（霧・煙・光の柱…）を集める */
const volumes: Placed[] = [];
function gatherAir() {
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
      drifts.rebase(cell.q, cell.r, cell.z);
      material.uniforms.uBase.value.set(cell.r, cell.z, cell.q);
    }
    player.applyCamera(camera);
    lamps.update(t, dt, walking ? dt : 0, { x: player.pos.x, z: player.pos.z, yaw: player.yaw, step: Math.exp(-(t - lastStep) * 3.2), still: player.still });
    streamer.cull(camera, t);
    // 区域の空気: 霧・散乱・色を、歩くにつれてなめらかに寄せる
    air = airHere(player.q, player.r, player.z, player.pos.x, player.pos.z);
    audio.update(ear(), walking ? dt : 0, { lamps, air, moving: player.still === 0, still: walking ? player.still : 0 });
    const mu = material.uniforms;
    const here = (lamps.level(0, 0, 0, 0) + lamps.level(0, 0, 0, 1)) / 2;
    mu.uFogDensity.value = FOG.density * Math.pow(2, air.haze);
    mu.uScatter.value = FOG.scatter * air.glow;
    mu.uDesat.value = air.desat;
    // 霧の明るさは、その場の灯りにも引かれる
    fogLight += (0.3 + 0.7 * Math.min(here, 1.4) - fogLight) * (1 - Math.exp(-dt * 1.5));
    mu.uFogColor.value.setRGB(FOG.color[0] * air.fr * fogLight, FOG.color[1] * air.fg * fogLight, FOG.color[2] * air.fb * fogLight);
    tint.lerp(lamps.tint(tintNow), 1 - Math.exp(-dt * 1.2));
    mu.uScatterCount.value = streamer.scatterLamps(camera.position, mu.uScatterPos.value, mu.uScatterCol.value);
    mu.uTime.value = t;
    // 画質「低」では、至近用の形と細かな凹凸を省く
    streamer.fine = post.quality !== 'low';
    mu.uDetail.value = post.quality === 'low' ? 0 : 1;
    mu.uExposure.value = eye.update(dt, lamps, player.pos.x, player.pos.z, player.onStair);
    drifts.update(t, dt, lamps, eye.value, mu.uFogDensity.value);
    post.air.set(camera, gatherAir(), { time: t, exposure: eye.value, sat: air.sat });
    voidColor.copy(tint).multiplyScalar(mu.uScatter.value * 3.5 * here).add(mu.uFogColor.value).multiplyScalar(eye.value);
    const du = (dust.material as THREE.ShaderMaterial).uniforms;
    du.uTime.value = t; du.uCam.value.copy(camera.position); du.uScale.value = renderer.getPixelRatio() * innerHeight / 900;
    du.uLevel.value = here * eye.value; du.uColor.value.copy(tint);
    moveDust(dust, dt, air);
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
