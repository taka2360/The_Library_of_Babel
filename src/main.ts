import * as THREE from 'three';
import { A, CEIL, P, D, H, HALL_HW, SHELF_WALLS } from './world/layout';
import { buildCell, buildShaftCell, buildExtras } from './world/cell';
import { createLibraryMaterials, createDepthPrepassMaterial, createNoiseTexture, FOG } from './render/libraryMaterial';
import { buildFineCell } from './world/cellFine';
import { bakeLight } from './render/bake';
import { bakeGI } from './render/gi';
import { LampShadows } from './render/shadow';
import { FloorMirror } from './render/mirror';
import { PropShadows } from './render/propShadow';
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
import { onFloor } from './player/leap';
import { createDust, moveDust } from './world/dust';
import { pickBook, Hit } from './book/picking';
import { Reader } from './book/reader';
import { MapView } from './map/MapView';
import { Ambience } from './audio/ambience';
import { placeLine } from './world/names';
import { Signposts } from './render/plate';
import { TitleUI } from './ui/title';
import { Hud } from './ui/hud';
import { TouchControls } from './ui/touch';
import type { Mark } from './ui/compass';
import { SearchUI, Found, axisLog, logHypot } from './ui/search';
import { libraryReady } from './book/library';
import {
  loadSettings, saveSettings, loadPlace, savePlace, clearPlace, readUrl, placeUrl, bookUrl, copyText, Place, BookRef,
  readFind, findUrl, FindRef, loadWalked, saveWalked,
} from './state/persist';

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0, 0, 0); // 描いていない遠くは、霧が埋める
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 220);
const noise = createNoiseTexture();

const lamps = new LampField(SLOTS);
/** スマホやタブレットでは、画質「低」から始める */
const startQuality = matchMedia('(pointer: coarse)').matches ? 'low' : initialQuality(gpuName(renderer));
const maps = paintMaterials(renderer, startQuality === 'low' ? 512 : startQuality === 'medium' ? 1024 : 2048);
const signposts = new Signposts();
const shadows = new LampShadows(), mirror = new FloorMirror(), propShadows = new PropShadows();
const materials = createLibraryMaterials(lamps, createPropTable(), noise, maps, signposts, shadows, mirror, propShadows);
const material = materials[0]; // uniform はどの材質でも共有
const post = new Post(renderer, scene, camera, noise, material.uniforms, mirror, propShadows);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); post.resize(); });
const eye = new Eye();
const drifts = new DriftField();
const player = new Player(canvas);
const dust = createDust();
const reader = new Reader();
const map = new MapView();
const audio = new Ambience();
const searchUI = new SearchUI();
libraryReady.catch((e) => console.error('[babel] library worker', e));

const hud = new Hud();
const perfEl = document.getElementById('perf') as HTMLElement;

// ── 設定 ──
const settings = loadSettings();
const gpu = gpuName(renderer);
const auto = new AutoQuality((q) => post.setQuality(q), startQuality);
function applySettings() {
  player.settings.headBob = settings.headBob;
  player.settings.fov = settings.fov;
  player.settings.sensitivity = settings.sensitivity;
  lamps.flicker = settings.flicker ? 1 : 0;
  if (!settings.flicker) lamps.events.end();
  lamps.refresh();
  hud.setLevel(settings.hud);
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
const title = new TitleUI(settings, () => applySettings(), {
  enter: () => enter(),
  search: () => { audio.start(); openSearch(); },
  map: () => { audio.start(); openMap(); },
  share: async () => {
    const ok = await copyText(placeUrl(currentPlace()));
    title.status(ok ? 'この場所の URL をコピーしました' : 'コピーできませんでした');
  },
  home: () => {
    setPlace({ q: 0, r: 0, z: 0, x: -1.2, zz: 1.0, yaw: -0.35, pitch: 0.05 });
    clearPlace();
    history.replaceState(null, '', location.pathname);
    title.setState('');
    title.setPlace(fmtPlace(currentPlace()));
    title.status('はじめの六角形に戻りました');
  },
  tick: () => audio.tick(),
});
applySettings();

// ── 位置 ──
function currentPlace(): Place {
  // 換気孔を落ちている途中なら、その階の手すりの外
  const [x, zz] = player.leap.away ? onFloor(player.pos.x, player.pos.z) : [player.pos.x, player.pos.z];
  return { q: player.q, r: player.r, z: player.leap.away ? player.floor : player.z, x, zz, yaw: player.yaw, pitch: player.pitch };
}
function setPlace(p: Place) {
  player.q = p.q; player.r = p.r; player.z = p.z;
  player.onStair = false;
  player.pos.set(p.x, 0, p.zz);
  player.yaw = p.yaw; player.pitch = p.pitch;
  player.vel.set(0, 0);
  player.leap.reset();
  player.auto.stop();
  eye.reset(); post.taa.reset();
}
const fmtPlace = (p: Place) => placeLine(p.q, p.r, p.z);
const fromUrl = readUrl();
let pendingBook: BookRef | null = fromUrl.book;
let pendingFind: FindRef | null = readFind();
{
  const saved = loadPlace();
  if (fromUrl.place) {
    setPlace(fromUrl.place);
    if (pendingBook) {
      // 本の棚の前に立つ
      const phi = SHELF_WALLS[pendingBook.wall];
      const nx = Math.cos(phi), nz = Math.sin(phi);
      player.pos.set(nx * (A - 1.35), 0, nz * (A - 1.35));
      player.yaw = Math.atan2(-nx, -nz);
      player.pitch = -0.15;
      title.setState(`共有された本　${fmtPlace(fromUrl.place)}　第 ${pendingBook.wall + 1} 壁 第 ${pendingBook.shelf + 1} 段 第 ${pendingBook.vol + 1} 巻`);
    } else title.setState(`共有された場所　${fmtPlace(fromUrl.place)}`);
  } else if (pendingFind) {
    if (saved) setPlace(saved);
    const t = pendingFind.text;
    title.setState(`共有された検索　「${t.length > 40 ? t.slice(0, 40) + '…' : t}」の書かれた本`);
  } else if (saved) {
    setPlace(saved);
    title.setState('前回の場所から');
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
  title.setWalked(walked.m >= 10 ? `これまでに ${d} を歩き、${walked.rooms.toLocaleString('en-US')} の室を通った` : '');
}
showWalked();
title.setPlace(fmtPlace(currentPlace()));

// ── 短い知らせ ──
player.auto.onChange = (on) => { if (on) hud.notice('歩き続けています', 2.6, touch.on ? '' : 'R'); else hud.quiet(); };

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
  const say = (from: number, to: number) => (f: number) => title.loading('光を焼き付けています', (from + (to - from) * f) / 100);
  await bakeLight(fine, nb, { rays: 16, maxDist: 0.65, label: 'fine' }, say(4, 50));
  await bakeLight(full, nb, { rays: 14, maxDist: 0.65, label: 'full' }, say(50, 58));
  await bakeLight(low, nb, { rays: 10, maxDist: 0.65, label: 'low' }, say(58, 60));
  const tAO = performance.now() - t0 - tBuild;
  material.uniforms.uGI.value = await bakeGI(full, say(60, 94));
  shadows.render(renderer, startQuality === 'low' ? full : fine, full, startQuality === 'low' ? 512 : 1536);
  const tBake = performance.now() - t0 - tBuild;
  console.info(`[babel] gpu="${gpu}" quality=${post.quality} verts fine=${fine.attributes.position.count} full=${full.attributes.position.count} low=${low.attributes.position.count} shaft=${shaft.attributes.position.count} build=${tBuild.toFixed(0)}ms bake=${tBake.toFixed(0)}ms (ao ${tAO.toFixed(0)}ms)`);
  streamer = new LibraryStreamer([full, low, shaft, buildExtras(), fine], materials, createDepthPrepassMaterial(material.uniforms), lamps);
  streamer.onObstacles = setObstacles;
  // シェーダーは、描き始める前にまとめて用意する（はじめて異変の室が見えた瞬間に止まらないように）
  title.loading('灯りをともしています', 0.96);
  await maps.ready;
  await post.warmUp([...streamer.meshes, drifts.group, dust]);
  scene.add(drifts.group, dust);
  streamer.meshes.forEach((m) => scene.add(m));
  scene.add(streamer.props.group);
  title.setReady();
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
  resuming = byTouch = player.free = false;
  canvas.classList.remove('free');
  hud.show(m === 'walk');
  if (m !== 'walk') { player.release(); touch.release(); player.auto.stop(); if (document.pointerLockElement) document.exitPointerLock(); }
  auto.reset();
}

function enter() {
  if (!streamer) return;
  audio.start();
  if (pendingFind) {
    // 共有された検索は、入ってすぐに計算して本を開く
    const f = pendingFind;
    pendingFind = null;
    title.show(false);
    openSearch();
    searchUI.runRef(f).then((found) => { if (found) openFound(found); });
    return;
  }
  if (pendingBook) {
    // 共有された本は、入ってすぐに開く
    const b = pendingBook;
    pendingBook = null;
    title.show(false);
    setMode('reading');
    reader.open({ q: player.q, r: player.r, z: player.z, wall: b.wall, shelf: b.shelf, vol: b.vol }, b.page);
    audio.thump(0.5);
    return;
  }
  resume();
}

// ── 館内へ戻る ──
// 本や立体図を閉じた直後は、ブラウザがマウスの固定を断ることがある（Esc で閉じたときなど）。
// そのあいだも題の画面には戻さず、そのまま歩けるようにして、次のクリックかキーで固定し直す。
let resuming = false, resumedAt = -1, lockedAt = -1e9;
/** 指で歩いている（マウスの固定はいらない） */
let byTouch = false;
const walkingNow = () => player.locked || (mode === 'walk' && (resuming || byTouch));
function resume() {
  setMode('walk');
  title.show(false);
  resumedAt = performance.now();
  if (touch.on) { byTouch = true; welcome(); return; }
  if (document.pointerLockElement === canvas) return;
  wait();
  player.lock();
}
function wait() {
  resuming = player.free = true;
  canvas.classList.add('free');
  title.show(false);
  welcome();
}
function pause() {
  resuming = byTouch = player.free = false;
  canvas.classList.remove('free');
  player.release(); touch.release();
  hud.quiet(); showWalked(); title.setPlace(fmtPlace({ ...currentPlace(), z: player.floor }));
  title.show(true);
}
let greeted = false;
function welcome() { title.setEntered(); if (!greeted) { greeted = true; hud.greet(); } }
addEventListener('blur', () => { if (resuming) pause(); });
// 閉じるのに押した Esc を離したら、もう一度試す
addEventListener('keyup', (e) => { if (resuming && e.code === 'Escape') player.lock(); });

/** 方位の帯の目印: はじめの六角形と、探した本 */
let strolled = 0;
function marks(): Mark[] {
  const out: Mark[] = [], x = player.r * P + player.pos.x, z = player.q * D + player.pos.z, d = Math.hypot(x, z);
  if (d > 14) out.push({ at: Math.atan2(-x, z), text: `The First Hexagon　${d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`}`, kind: 'home' });
  const t = map.target;
  if (t && (t.sx || t.sz)) {
    const m = Math.max(t.lx, t.lz), e = t.sx ? t.sx * 10 ** (t.lx - m) : 0, s = t.sz ? t.sz * 10 ** (t.lz - m) : 0;
    out.push({ at: Math.atan2(e, -s), text: '探した本', kind: 'book' });
  }
  return out;
}

// ── 指での操作 ──
const touch = new TouchControls(canvas, player, () => mode === 'walk' && byTouch);
touch.onSwitch = (on) => {
  hud.touch(on);
  if (mode !== 'walk' || !walkingNow()) return;
  // 歩いている途中で、マウスと指を持ち替えた
  if (on) { resuming = player.free = false; byTouch = true; canvas.classList.remove('free'); if (document.pointerLockElement) document.exitPointerLock(); }
  else { byTouch = false; wait(); }
};
hud.touch(touch.on);
touch.onAct = (a) => {
  if (mode !== 'walk' || !byTouch) return;
  if (a === 'jump') player.leap.press(player);
  else if (a === 'read') { if (hover) openBook(hover); }
  else if (a === 'auto') { if (!player.leap.away) player.auto.toggle(player); }
  else if (a === 'search') openSearch();
  else if (a === 'map') openMap();
  else pause();
};
touch.onTap = (x, y) => {
  if (player.onStair || player.leap.away) return;
  dir.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
  const h = pickBook(camera.position, dir);
  if (h) openBook(h);
};
document.addEventListener('visibilitychange', () => {
  if (!touch.on) return;
  if (document.hidden) { if (byTouch) pause(); audio.suspend(); } else audio.resume();
});

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  // 本やマップを開いているあいだは、タイトルを出さない
  if (locked) { resuming = player.free = false; lockedAt = performance.now(); canvas.classList.remove('free'); }
  // 閉じるのに使った Esc で、固定がすぐ外れることがある。止めたのではないので、題は出さない
  else if (mode === 'walk' && byTouch) return;
  else if (mode === 'walk' && (resuming || performance.now() - lockedAt < 1200) && document.hasFocus()) { wait(); return; }
  title.show(!locked && mode === 'walk');
  if (!locked) { hud.quiet(); showWalked(); title.setPlace(fmtPlace({ ...currentPlace(), z: player.floor })); }
  else welcome();
});


// ── 足音・頁の音 ──
player.onStep = (s, foot) => {
  const f = cellState(player.q, player.r, player.z).floor, damp = player.onStair ? 0 : f.damp;
  audio.step(s * 0.8, { stair: player.onStair, pan: foot * 0.13, wet: damp >= 1 ? 1 : damp * 0.5, soft: player.onStair ? 0 : f.cover });
  lastStep = clock.elapsedTime;
  audio.presence.onOwnStep(ear(), s);
};
player.leap.onEvent = (e, v) => {
  const f = cellState(player.q, player.r, player.z).floor, on = { stair: player.onStair, wet: player.onStair ? 0 : Math.min(1, f.damp), soft: player.onStair ? 0 : f.cover };
  if (e === 'jump') audio.step(0.5, on);
  else if (e === 'land') { audio.step(0.5 + 0.5 * v, on); if (v > 0.6) audio.thump(0.4); }
  else if (e === 'vault' || e === 'grab') { audio.step(v, { stair: true }); audio.thump(0.35 * v); }
  if (e === 'fall') fallen = 0;
  if (e === 'grab' || e === 'fall') hud.quiet();
  if (e === 'grab') railHints = 3; // もう知っている
};
/** 手すり際での案内を出した回数、手すり際にいるか、落ちはじめてからの秒数 */
let railHints = 0, atRail = false, fallen = 0;
function guide(dt: number) {
  const a = player.leap.action(player), key = touch.on ? '' : 'Space';
  if (a === 'vault' && !atRail && player.leap.lift === 0 && railHints < 3) { railHints++; hud.notice('手すりを越えて、飛び降りる', 3.2, key); }
  else if (a === 'jump' && atRail && !player.auto.active) hud.quiet();
  atRail = a === 'vault';
  if (a !== 'grab') return;
  const before = fallen;
  fallen += dt;
  if (before < 1.2 && fallen >= 1.2) hud.notice('手すりにつかまる', 1e5, key);
}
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
  hud.book(null);
}
reader.onClose = () => {
  audio.thump(0.7);
  readerFind = null;
  if (returnToSearch) { returnToSearch = false; setMode('search'); searchUI.open(); return; }
  resume();
};

// ── 検索 ──
let searchFromTitle = false;
function openSearch() {
  searchFromTitle = title.visible;
  searchUI.from = { q: player.q, r: player.r, z: player.floor };
  title.show(false);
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
  searchUI.hide();
  setMode('reading');
  reader.open({ q: a.q, r: a.r, z: a.z, wall: Math.floor(l / 160), shelf: Math.floor((l % 160) / 32), vol: l % 32 }, f.page,
    f.ref.mode === 'contains' ? { start: f.res.pos, len: f.len } : { start: 0, len: f.len });
  audio.thump(0.5);
}
searchUI.onOpenBook = openFound;
searchUI.onShowMap = (f) => {
  foundTarget(f);
  returnToSearch = true;
  searchUI.hide();
  setMode('map');
  map.open();
  map.focusTarget();
};
searchUI.onShare = (f) => copyText(findUrl({ ...f.ref, page: f.page }));
searchUI.onClose = () => {
  if (searchFromTitle) { setMode('walk'); title.show(true); } else resume();
};

canvas.addEventListener('mousedown', (e) => {
  if (mode === 'walk' && resuming) { player.lock(); return; }
  if (mode === 'walk' && player.locked && e.button === 0 && hover) openBook(hover);
});

// ── マップ ──
function openMap() { title.show(false); setMode('map'); map.open(); audio.page(); }
// 層が変わるたび、遠くで頁をめくる音
map.onChapter = () => audio.page(1.2, 0);
map.onClose = () => {
  if (returnToSearch) { returnToSearch = false; setMode('search'); searchUI.open(); return; }
  resume();
};

let showPerf = false;
addEventListener('keydown', (e) => {
  if (e.code === 'F3') { e.preventDefault(); showPerf = !showPerf; perfEl.style.display = showPerf ? 'block' : 'none'; }
  if (mode !== 'walk' || !streamer || e.timeStamp <= resumedAt) return; // 閉じるのに押したキーを、もう一度受け取らない
  if (resuming) { if (e.code === 'Escape') { if (!e.repeat) pause(); return; } if (!e.repeat) player.lock(); }
  if (e.code === 'KeyE' && hover) openBook(hover);
  if (byTouch && e.code === 'Escape') { if (!e.repeat) pause(); return; } // キーボードをつないだタブレット
  if (e.code === 'Space') { e.preventDefault(); if (walkingNow() && !e.repeat) player.leap.press(player); }
  if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.repeat && walkingNow() && !player.leap.away) player.auto.toggle(player);
  if (e.code === 'KeyM') openMap();
  if (e.code === 'KeyF') { e.preventDefault(); openSearch(); }
  if (e.code === 'KeyH' && walkingNow()) {
    const next = { full: 'light', light: 'off', off: 'full' } as const;
    settings.hud = next[settings.hud]; applySettings(); title.sync();
    hud.notice(`館内の表示: ${{ full: 'すべて', light: '控えめ', off: 'なし' }[settings.hud]}`, 1.8, 'H');
  }
  const qk: Record<string, Quality> = { Digit1: 'low', Digit2: 'medium', Digit3: 'high', Digit4: 'ultra' };
  if (qk[e.code]) { settings.quality = qk[e.code]; applySettings(); title.sync(); }
});

// 位置の自動保存
setInterval(() => { if (streamer && mode === 'walk') { countWalk(); if (!player.onStair) savePlace(currentPlace()); } }, 2000);
addEventListener('beforeunload', () => { countWalk(); if (streamer && !player.onStair) savePlace(currentPlace()); });

const clock = new THREE.Clock();
let fpsAcc = 0, fpsN = 0, fps = 0;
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

/** 題の画面のあいだ、視線がゆっくり漂い、マウスにもわずかについてくる。館内に入ると元の向きへ戻る */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const look = { x: 0, y: 0, tx: 0, ty: 0, k: 0 };
addEventListener('pointermove', (e) => { look.tx = e.clientX / innerWidth - 0.5; look.ty = e.clientY / innerHeight - 0.5; });
function sway(dt: number, t: number) {
  const on = title.visible && !calm.matches;
  look.k += ((on ? 1 : 0) - look.k) * (1 - Math.exp(-dt * (on ? 0.9 : 5)));
  if (look.k < 1e-4) return;
  const f = 1 - Math.exp(-dt * 1.8);
  look.x += (look.tx - look.x) * f; look.y += (look.ty - look.y) * f;
  camera.rotation.y += look.k * (Math.sin(t * 0.09) * 0.05 - look.x * 0.07);
  camera.rotation.x += look.k * (Math.sin(t * 0.13 + 1) * 0.016 - look.y * 0.04);
}

function frame() {
  requestAnimationFrame(frame);
  const dt = clock.getDelta();
  const t = clock.elapsedTime;
  if (map.isOpen) {
    map.player = { x: player.r * P + player.pos.x, z: player.q * D + player.pos.z, y: player.z * H + player.pos.y, q: player.q, r: player.r, floor: player.floor, yaw: player.yaw };
    map.update(dt);
  }
  if (streamer) {
    if (mode === 'walk') {
      if (walkingNow() || !(player.auto.active || player.leap.away)) player.update(dt); // 一時停止中は、漫歩も落下も止める
      if (walkingNow()) { auto.sample(dt); guide(dt); }
    }
    const walking = mode === 'walk';
    streamer.update(player.q, player.r, player.z);
    if (player.q !== cell.q || player.r !== cell.r || player.z !== cell.z) {
      // 歩いて隣へ移ったときだけ数える（URL や「はじめの六角形へ戻る」での移動と、落ちて通り過ぎた室は数えない）
      if (!player.leap.away && Math.abs(player.q - cell.q) + Math.abs(player.r - cell.r) + Math.abs(player.z - cell.z) === 1) { walked.rooms++; strolled++; }
      if (!Number.isNaN(cell.q)) post.taa.shift((player.r - cell.r) * P, (player.z - cell.z) * H, (player.q - cell.q) * D);
      cell = { q: player.q, r: player.r, z: player.z };
      drifts.rebase(cell.q, cell.r, cell.z);
      (dust.material as THREE.ShaderMaterial).uniforms.uFloor.value = cell.z % 3; // 埃の箱（9 m）は 3 階ぶん
      material.uniforms.uBase.value.set(cell.r, cell.z, cell.q);
      signposts.rebase(cell.q, cell.r, cell.z);
    }
    signposts.update();
    player.applyCamera(camera);
    sway(dt, t);
    lamps.update(t, dt, walking ? dt : 0, { x: player.pos.x, z: player.pos.z, yaw: player.yaw, step: Math.exp(-(t - lastStep) * 3.2), still: player.still });
    mirror.aim(camera, Math.floor(camera.position.y / H) * H);
    streamer.cull(camera, t, mirror.on ? mirror.eye : null);
    propShadows.update(renderer, streamer.props.group, streamer.props.near, streamer.props.fresh); streamer.props.fresh = false;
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
    mu.uTint.value.set(air.fr, air.fg, air.fb).multiplyScalar(1 / Math.max(1, (air.fr + air.fg + air.fb) / 3)); mu.uHalo.value = 0.62 * air.glow;
    tint.lerp(lamps.tint(tintNow), 1 - Math.exp(-dt * 1.2));
    mu.uScatterCount.value = streamer.scatterLamps(camera.position, mu.uScatterPos.value, mu.uScatterCol.value);
    mu.uTime.value = t;
    // 画質「低」では、至近用の形と細かな凹凸を省く
    streamer.fine = post.quality !== 'low';
    mu.uDetail.value = post.quality === 'low' ? 0 : 1;
    mu.uExposure.value = eye.update(dt, lamps, player.pos.x, player.pos.z, player.onStair);
    drifts.update(t, dt, lamps, eye.value, mu.uFogDensity.value);
    post.air.set(camera, gatherAir(), { time: t, exposure: eye.value, sat: air.sat });
    const du = (dust.material as THREE.ShaderMaterial).uniforms;
    du.uTime.value = t; du.uCam.value.copy(camera.position); du.uScale.value = renderer.getPixelRatio() * innerHeight / 900;
    du.uLevel.value = here * eye.value; du.uColor.value.copy(tint);
    moveDust(dust, dt, air);
    if (walkingNow()) hud.update(dt, {
      q: player.q, r: player.r, z: player.z, floor: player.floor, x: player.pos.x, y: player.pos.y, zz: player.pos.z, yaw: player.yaw, stair: player.onStair, passing: player.leap.falling,
      marks: marks(), air: [here / 1.5, (air.haze + 1.6) / 3.6, air.damp], rooms: strolled, metres: player.travelled,
    });
    // 狭い場所では音がこもる
    const px = player.pos.x, pz = player.pos.z;
    const enclosed = player.onStair ? 0.6 : Math.abs(px) > A || Math.abs(pz) > HALL_HW + 0.5 ? 1 : 0;
    audio.setEnclosure(enclosed);
    audio.setRush(walkingNow() ? player.leap.rush : 0);
    // 視線の先の本
    if (mode === 'walk') {
      camera.getWorldDirection(dir);
      hover = player.onStair || player.leap.away || !walkingNow() ? null : pickBook(camera.position, dir);
      material.uniforms.uHoverId.value = hover ? hover.index : -1;
      touch.update({ jump: player.leap.action(player), book: !!hover, auto: player.auto.active });
      if (hover) material.uniforms.uHoverOff.value.set(hover.dr * P, 0, hover.dq * D);
      hud.book(hover && { q: player.q + hover.dq, r: player.r + hover.dr, z: player.z, wall: hover.wall, shelf: hover.shelf, vol: hover.vol });
    }
  }
  if (map.isOpen && mode === 'map') return; // マップの裏は描かない（負荷を下げる）
  post.render(dt);
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  if (showPerf) {
    const i = renderer.info.render;
    perfEl.textContent = `${fps.toFixed(0)} fps  ${(1000 / Math.max(fps, 1)).toFixed(1)} ms\ncalls ${i.calls}  tris ${(i.triangles / 1e6).toFixed(2)}M\nquality ${post.quality}${auto.enabled ? ' (自動)' : ''}  1-4 で切替\ngpu ${gpu.slice(0, 48)}\npos ${player.pos.x.toFixed(2)} ${player.pos.y.toFixed(2)} ${player.pos.z.toFixed(2)} stair=${player.onStair}`;
  }
}
renderer.info.autoReset = false;
const origRender = post.render.bind(post);
post.render = (dt: number) => { renderer.info.reset(); origRender(dt); };

init().then(frame);
