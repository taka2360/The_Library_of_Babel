import * as THREE from 'three';
import { Atmosphere } from './app/atmosphere';
import { BookDesk } from './app/books';
import { buildLibrary } from './app/build';
import { exposeDebug } from './app/debug';
import { marks } from './app/marks';
import { Perf } from './app/perf';
import { Whereabouts } from './app/place';
import { Session, type Mode } from './app/session';
import { Footing } from './app/sounds';
import { Sway } from './app/sway';
import { Travel } from './app/travel';
import { Ambience } from './audio/ambience';
import { libraryReady } from './book/library';
import { pickBook, type Hit } from './book/picking';
import { Reader } from './book/reader';
import { localIndex } from './book/text';
import { setLang, t } from './i18n';
import { MapView } from './map/MapView';
import { setObstacles } from './player/collision';
import { Player } from './player/controls';
import { Eye } from './render/exposure';
import { createLibraryMaterials, createNoiseTexture } from './render/libraryMaterial';
import { FloorMirror } from './render/mirror';
import { Signposts } from './render/plate';
import { Post, type Quality } from './render/post';
import { PropShadows } from './render/propShadow';
import { AutoQuality, gpuName, initialQuality } from './render/quality';
import { LampShadows } from './render/shadow';
import { paintMaterials } from './render/textures';
import { copyText, loadSettings, saveSettings } from './state/persist';
import { Hud } from './ui/hud';
import { SearchUI } from './ui/search';
import { TitleUI } from './ui/title';
import { TouchControls } from './ui/touch';
import { WarpUI } from './ui/warp';
import { DriftField } from './world/drift';
import { far } from './world/far';
import { createDust } from './world/dust';
import { LampField } from './world/lamps';
import { A, D, H, HALL_HW, P } from './world/layout';
import { createPropTable } from './world/props';
import { SLOTS, VIEW_LAYER, type LibraryStreamer } from './world/streaming';

// 部品を作ってつなぎ、毎フレーム動かす。ひとまとまりの仕事は app/ にある。

// ── 言葉 ── 画面の部品を作る前に決める
const settings = loadSettings();
let language = settings.lang;
setLang(language);

// ── 描画 ──
const canvas = document.getElementById('gl') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
renderer.toneMapping = THREE.NoToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0, 0, 0); // 描いていない遠くは、霧が埋める
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 220);
camera.layers.enable(VIEW_LAYER[0]);
const noise = createNoiseTexture();
const gpu = gpuName(renderer);
/** スマホやタブレットでは、画質「低」から始める */
const startQuality = matchMedia('(pointer: coarse)').matches ? 'low' : initialQuality(gpu);

const lamps = new LampField(SLOTS);
const maps = paintMaterials(renderer, startQuality === 'low' ? 512 : startQuality === 'medium' ? 1024 : 2048);
const signposts = new Signposts();
const shadows = new LampShadows(), mirror = new FloorMirror(VIEW_LAYER[1]), propShadows = new PropShadows();
const materials = createLibraryMaterials(lamps, createPropTable(), noise, maps, signposts, shadows, mirror, propShadows);
const material = materials[0]; // uniform はどの材質でも共有
const post = new Post(renderer, scene, camera, noise, material.uniforms, mirror, propShadows);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); post.resize(); });
const eye = new Eye(), drifts = new DriftField(), dust = createDust();

// ── 歩く人・画面・音 ──
const player = new Player(canvas);
const reader = new Reader();
const map = new MapView();
const audio = new Ambience();
const search = new SearchUI();
const hud = new Hud();
libraryReady.catch((e) => console.error('[babel] library worker', e));

// ── 設定 ──
const auto = new AutoQuality((q) => post.setQuality(q), startQuality);
function applySettings() {
  if (language !== settings.lang) setLang(language = settings.lang);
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
  const { grain, vignette, chroma } = settings;
  if (post.fx.grain !== grain || post.fx.vignette !== vignette || post.fx.chroma !== chroma) post.setFx({ grain, vignette, chroma });
  saveSettings(settings);
}
post.setQuality(settings.quality === 'auto' ? auto.current : settings.quality);

let streamer: LibraryStreamer | null = null;
const title = new TitleUI(settings, applySettings, {
  enter,
  search: () => { audio.start(); desk.openSearch(); },
  map: () => { audio.start(); desk.openMap(); },
  warp: () => { audio.start(); travel.open(); },
  share: async () => {
    const url = place.url();
    title.status(t(!url ? 'share.tooLong' : await copyText(url) ? 'share.placeCopied' : 'share.failed'));
  },
  home: () => { place.home(); desk.reaim(); },
  tick: () => audio.tick(),
});
applySettings();

const place = new Whereabouts(player, title, () => { eye.reset(); post.taa.reset(); });
const touch: TouchControls = new TouchControls(canvas, player, () => session.mode === 'walk' && session.byTouch);
const session: Session = new Session(canvas, player, title, hud, touch, auto);
session.onPause = () => place.show();
const desk = new BookDesk({ player, reader, search, map, title, hud, audio, session });
const travel = new Travel({ player, place, desk, warp: new WarpUI(), search, title, hud, audio, session });

const clock = new THREE.Clock();
const ear = () => ({
  q: player.q, r: player.r, z: player.z, x: camera.position.x, y: camera.position.y, w: camera.position.z, yaw: player.yaw, pitch: player.pitch,
});
const footing = new Footing(player, audio, hud, ear, () => clock.elapsedTime);
const atmosphere = new Atmosphere({ renderer, camera, uniforms: material.uniforms, player, lamps, eye, drifts, dust, post });
const sway = new Sway();
const perf = new Perf(renderer, gpu, player);
player.auto.onChange = (on) => { if (on) hud.notice(t('notice.walking'), 2.6, touch.on ? '' : 'R'); else hud.quiet(); };
place.autosave(() => !!streamer, () => session.mode === 'walk');

/** 題の画面から館内へ。共有された本や検索は、入ってすぐに開く */
function enter() {
  if (!streamer) return;
  audio.start();
  const { pendingFind: find, pendingBook: book, pendingTrip: trip } = place;
  if (trip) { place.pendingTrip = null; travel.follow(trip); }
  else if (find) { place.pendingFind = null; desk.runShared(find); }
  else if (book) { place.pendingBook = null; desk.openShared(book); }
  else session.resume();
}

// ── 指・マウス・キー ──
const dir = new THREE.Vector3();
touch.onAct = (a) => {
  if (session.mode !== 'walk' || !session.byTouch) return;
  if (a === 'jump') player.leap.press(player);
  else if (a === 'read') { if (desk.hover) desk.open(desk.hover); }
  else if (a === 'auto') { if (!player.leap.away) player.auto.toggle(player); }
  else if (a === 'search') desk.openSearch();
  else if (a === 'map') desk.openMap();
  else session.pause();
};
touch.onTap = (x, y) => {
  if (player.onStair || player.leap.away) return;
  dir.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
  const h = pickBook(camera.position, dir);
  if (h) desk.open(h);
};
document.addEventListener('visibilitychange', () => {
  if (!touch.on) return;
  if (document.hidden) { if (session.byTouch) session.pause(); audio.suspend(); } else audio.resume();
});
canvas.addEventListener('mousedown', (e) => {
  if (session.mode === 'walk' && session.resuming) { player.lock(); return; }
  if (session.mode === 'walk' && player.locked && e.button === 0 && desk.hover) desk.open(desk.hover);
});

const QUALITY_KEYS: Record<string, Quality> = { Digit1: 'low', Digit2: 'medium', Digit3: 'high', Digit4: 'ultra' };
const NEXT_HUD = { full: 'light', light: 'off', off: 'full' } as const;
addEventListener('keydown', (e) => {
  if (e.code === 'F3') { e.preventDefault(); perf.toggle(); }
  if (session.mode !== 'walk' || !streamer || e.timeStamp <= session.resumedAt) return; // 閉じるのに押したキーを、もう一度受け取らない
  if (session.resuming) { if (e.code === 'Escape') { if (!e.repeat) session.pause(); return; } if (!e.repeat) player.lock(); }
  if (e.code === 'KeyE' && desk.hover) desk.open(desk.hover);
  if (session.byTouch && e.code === 'Escape') { if (!e.repeat) session.pause(); return; } // キーボードをつないだタブレット
  if (e.code === 'Space') { e.preventDefault(); if (session.walking && !e.repeat) player.leap.press(player); }
  if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.repeat && session.walking && !player.leap.away) player.auto.toggle(player);
  if (e.code === 'KeyM') desk.openMap();
  if (e.code === 'KeyG' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); travel.open(); }
  if (e.code === 'KeyF') { e.preventDefault(); desk.openSearch(); }
  if (e.code === 'KeyH' && session.walking) {
    settings.hud = NEXT_HUD[settings.hud]; applySettings(); title.sync();
    hud.notice(t('notice.hud', t(`hudLevel.${settings.hud}`)), 1.8, 'H');
  }
  const q = QUALITY_KEYS[e.code];
  if (q) { settings.quality = q; applySettings(); title.sync(); }
});

// ── 毎フレーム ──
let cell = { q: NaN, r: NaN, z: NaN };
/** 室を移ったら、基準の室をいる室に合わせる */
function followCell() {
  const { q, r, z } = player;
  if (q === cell.q && r === cell.r && z === cell.z) return;
  // 歩いて隣へ移ったときだけ数える（URL や「はじめの六角形へ戻る」での移動と、落ちて通り過ぎた室は数えない）
  if (!player.leap.away && Math.abs(q - cell.q) + Math.abs(r - cell.r) + Math.abs(z - cell.z) === 1) place.enteredRoom();
  if (!Number.isNaN(cell.q)) post.taa.shift((r - cell.r) * P, (z - cell.z) * H, (q - cell.q) * D);
  cell = { q, r, z };
  drifts.rebase(q, r, z);
  (dust.material as THREE.ShaderMaterial).uniforms.uFloor.value = z % 3; // 埃の箱（9 m）は 3 階ぶん
  material.uniforms.uBase.value.set(r, z, q);
  signposts.rebase(q, r, z);
}

/** 視線の先の本 */
function lookForBook() {
  camera.getWorldDirection(dir);
  const h: Hit | null = desk.hover = player.onStair || player.leap.away || !session.walking ? null : pickBook(camera.position, dir);
  touch.update({ jump: player.leap.action(player), book: !!h, auto: player.auto.active });
  // 見つめている本を明るくする。なければ、探した本が近くにあるとき、それを明るくして目印にする
  const f = far(), v = f?.via.kind === 'find' ? f.via : null, u = material.uniforms;
  if (h) { u.uHoverId.value = h.index; u.uHoverOff.value.set(h.dr * P, 0, h.dq * D); }
  else if (v) { u.uHoverId.value = localIndex(v); u.uHoverOff.value.set((f!.at.r - player.r) * P, (f!.at.z - player.z) * H, (f!.at.q - player.q) * D); }
  else u.uHoverId.value = -1;
  hud.book(h && { q: player.q + h.dq, r: player.r + h.dr, z: player.z, far: f, wall: h.wall, shelf: h.shelf, vol: h.vol });
}

function updateLibrary(streamer: LibraryStreamer, t: number, dt: number) {
  const walkMode = session.mode === 'walk';
  if (walkMode) {
    if (session.walking || !(player.auto.active || player.leap.away)) player.update(dt); // 一時停止中は、漫歩も落下も止める
    if (session.walking) { auto.sample(dt); footing.guide(dt, touch.on); }
  }
  streamer.update(player.q, player.r, player.z);
  followCell();
  signposts.update();
  player.applyCamera(camera);
  sway.apply(camera, title.visible, dt, t);
  lamps.update(t, dt, walkMode ? dt : 0, { x: player.pos.x, z: player.pos.z, yaw: player.yaw, step: Math.exp(-(t - footing.lastStep) * 3.2), still: player.still });
  mirror.aim(camera, Math.floor(camera.position.y / H) * H);
  streamer.cull(camera, t, mirror.on ? mirror.eye : null);
  propShadows.update(renderer, streamer.props.group, streamer.props.near, streamer.props.fresh); streamer.props.fresh = false;
  atmosphere.sense();
  const { air } = atmosphere;
  audio.update(ear(), walkMode ? dt : 0, { lamps, air, moving: player.still === 0, still: walkMode ? player.still : 0 });
  atmosphere.paint(t, dt, streamer);
  if (session.walking) hud.update(dt, {
    q: player.q, r: player.r, z: player.z, floor: player.floor, x: player.pos.x, y: player.pos.y, zz: player.pos.z, yaw: player.yaw, stair: player.onStair, passing: player.leap.falling,
    marks: marks(player, map.target), air: [atmosphere.here / 1.5, (air.haze + 1.6) / 3.6, air.damp], rooms: place.strolled, metres: player.travelled,
  });
  // 狭い場所では音がこもる
  audio.setEnclosure(player.onStair ? 0.6 : Math.abs(player.pos.x) > A || Math.abs(player.pos.z) > HALL_HW + 0.5 ? 1 : 0);
  audio.setRush(session.walking ? player.leap.rush : 0);
  if (walkMode) lookForBook();
}

function frame() {
  requestAnimationFrame(frame);
  const dt = clock.getDelta();
  if (map.isOpen) {
    map.player = { x: player.r * P + player.pos.x, z: player.q * D + player.pos.z, y: player.z * H + player.pos.y, q: player.q, r: player.r, floor: player.floor, yaw: player.yaw };
    map.update(dt);
  }
  if (streamer) updateLibrary(streamer, clock.elapsedTime, dt);
  if (map.isOpen && session.mode === 'map') return; // マップの裏は描かない（負荷を下げる）
  post.render(dt);
  perf.update(dt, `${post.quality}${auto.enabled ? t('perf.auto') : ''}`);
}

async function init() {
  const low = startQuality === 'low';
  const s = streamer = await buildLibrary({ renderer, materials, lamps, shadows, low, label: `gpu="${gpu}" quality=${post.quality}` }, (f) => title.loading(t('loading.light'), f));
  s.onObstacles = setObstacles;
  // シェーダーは、描き始める前にまとめて用意する（はじめて異変の室が見えた瞬間に止まらないように）
  title.loading(t('loading.lamps'), 0.96);
  await maps.ready;
  await post.warmUp([...s.meshes, drifts.group, dust]);
  scene.add(drifts.group, dust, ...s.meshes, s.props.group);
  place.built();
  title.setReady();
  exposeDebug(player, place, s, drifts, { lamps, eye, renderer, post, material, camera, reader, map, audio, openBook: (h: Hit) => desk.open(h), setMode: (m: Mode) => session.setMode(m) });
}
init().then(frame);
