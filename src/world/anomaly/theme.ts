// 主題。いくつもの枠の異変を、ひとつの場面になるように組み合わせたもの。
//
// 新しく絵を描く必要はなく、「どの異変を」「どの調整値だけ固定して」使うかを並べるだけでよい。
// 書かなかった調整値は室ごとに決まるので、同じ主題でも、同じ室にはならない。

export interface Theme {
  id: string; name: string; weight: number;
  /** [異変の id, 固定する調整値]。id の配列を渡すと、そのうちの 1 つが室ごとに選ばれる */
  parts: [string | string[], Record<string, unknown>?][];
}

export const THEMES: Theme[] = [
  // 原作に名前だけが出てくる室。ほかの主題より、ずっとまれ
  { id: 'crimson', name: '真紅の六角形', weight: 0.9, parts: [
    ['light.hue', { h: 0.008, s: 0.74, v: 0.8 }], ['spines.mono', { h: 0.995, s: 0.93, v: 0.42 }], ['pulse.breathe', { depth: 0.2 }], [['shelves.one', 'scene.arrange', 'glow.abyss', 'haze.halo'], { h: 0.01 }],
  ] },
  { id: 'seabed', name: '水底の室', weight: 1, parts: [
    ['light.hue', { h: 0.49, s: 0.6 }], [['floor.flood', 'floor.puddles']], ['haze.gas', { h: 0.48, low: false }], [['motes.mote', 'motes.drop', 'haze.updraft']], ['pulse.breathe'], [['sound.drip', 'sound.breath']],
  ] },
  { id: 'winter', name: '雪の室', weight: 1, parts: [
    ['light.bleach', { sat: 0.55 }], ['motes.snow', { up: false }], ['floor.cover', { what: 1, f: 1 }], ['haze.hush'], [['marks.prints', 'scene.departure', 'scene.sinking', 'scene.study']],
  ] },
  { id: 'study', name: '誰かの書斎', weight: 1.3, parts: [
    ['light.one', { low: 0.12, high: 0.9 }], ['scene.study', { lit: true }], [['sound.tick', 'sound.pages']], [['trace.papers', 'trace.heap', 'trace.stack']],
  ] },
  { id: 'stopped', name: '停まった時', weight: 1, parts: [
    ['haze.frozen'], ['scene.arrange', { thing: 'clock' }], ['light.bleach'], [['glow.float', 'glow.shelf', 'spines.mono']],
  ] },
  { id: 'vigil', name: '寝ずの番', weight: 1, parts: [['light.gloom'], [['scene.vigil', 'scene.tea']], ['hallscene.mirrorside', { what: 'candle' }], [['haze.smoke', 'haze.floormist']]] },
  { id: 'blank', name: '白い室', weight: 1, parts: [
    ['walls.white', { f: 0.95 }], ['light.noon'], ['spines.blank', { plain: true, s: 0.03, v: 0.5 }], ['floor.colored', { s: 0.02, v: 0.4 }], [['scene.arrange', 'scene.inverted', 'doors.false', 'marks.star']],
  ] },
  { id: 'burnt', name: '焼け跡', weight: 1, parts: [
    ['walls.soot'], ['light.ember'], [['motes.ash', 'motes.ember']], ['spines.mono', { s: 0.2, v: 0.03 }], ['floor.cover', { what: 2 }], [['haze.smoke', 'haze.fill']],
  ] },
  { id: 'garden', name: '花の散る室', weight: 0.9, parts: [['motes.petal'], ['floor.cover', { what: 4 }], [['light.hue', 'light.split', 'glow.zenith']], ['haze.updraft', { v: 1.6 }]] },
  { id: 'letters', name: '文字のほどける室', weight: 1.1, parts: [['motes.glyph', { n: 20 }], ['spines.blank'], [['marks.tally', 'marks.spiral', 'marks.hexes']], [['scene.arrange', 'trace.open']]] },
  { id: 'moonlit', name: '月の差す室', weight: 1.1, parts: [
    ['light.gloom', { v: 0.06 }], ['glow.zenith', { h: 0.6, s: 0.4, live: 0 }], [['floor.flood', 'floor.black', 'haze.floormist']], [['scene.arrange', 'scene.hanging', 'trace.chair']],
  ] },
  { id: 'measure', name: '測られた室', weight: 0.8, parts: [['marks.star'], ['marks.circles', { n: 2 }], ['scene.arrange', { layout: 'ring' }], [['spines.hexagon', 'spines.ring', 'spines.cross']], ['light.shadowless']] },
  { id: 'collector', name: '蒐集家の室', weight: 1, parts: [['scene.arrange', { count: 0.8, same: true }], ['hallscene.arrange', { same: true }], ['light.uneven'], [['shelves.some', 'shelves.row', 'shelves.every']]] },
  { id: 'tidal', name: '潮の満ちる室', weight: 0.8, parts: [['floor.flood', { ripple: 4 }], ['scene.sinking'], ['pulse.wane'], [['light.tide', 'light.hue', 'light.phosphor']], ['haze.band', { y: 0.6 }]] },
  { id: 'upside', name: '逆さまの室', weight: 0.9, parts: [['scene.inverted', { n: 4 }], ['light.uneven'], [['motes.snow', 'haze.updraft', 'motes.drop'], { up: true, v: 0.4 }], [['spines.down', 'shelves.disc']]] },
  { id: 'golden', name: '金の室', weight: 0.6, parts: [['walls.gilded'], ['light.hue', { h: 0.12, s: 0.6 }], [['spines.gleam', 'spines.mono'], { h: 0.12, s: 0.75, v: 0.35 }], ['haze.halo', { h: 0.11 }]] },
  { id: 'waiting', name: '待合', weight: 1, parts: [['scene.arrange', { thing: 'chair', count: 0.7 }], ['hallscene.waiting'], [['light.noon', 'light.one', 'pulse.sink']], [['sound.tick', 'sound.breath']]] },
  { id: 'cave', name: '洞', weight: 0.9, parts: [['walls.soot', { v: 0.04 }], ['haze.dark'], ['light.hollow'], ['floor.puddles'], [['sound.drip', 'sound.glass']], [['glow.under', 'glow.corner', 'motes.mote']]] },
  { id: 'nursery', name: '小さな室', weight: 0.7, parts: [['scene.tiny'], ['light.hue', { s: 0.45 }], ['haze.halo'], [['sound.bell', 'sound.glass']], [['spines.odd', 'spines.rows', 'spines.check']]] },
  { id: 'theatre', name: '幕の下りた室', weight: 0.8, parts: [['light.deepshadow'], ['haze.pillar', { n: 1 }], ['scene.arrange', { layout: 'wedge' }], ['spines.mono', { h: 0.98, s: 0.8, v: 0.1 }], [['pulse.fade', 'pulse.wake', 'pulse.seesaw']]] },
  { id: 'gone', name: '出ていったあと', weight: 1.1, parts: [['scene.departure'], ['hallscene.waiting', { with: 'hat' }], ['doors.ajar'], [['light.one', 'pulse.wane', 'light.gloom']], [['marks.prints', 'trace.papers']]] },
  { id: 'chapel', name: '灯りのほこら', weight: 1, parts: [['scene.arrange', { thing: 'candle', count: 0.9, variant: 0.1 }], ['light.gloom'], ['haze.smoke'], [['sound.bell', 'haze.choir']], [['spines.ring', 'spines.disc', 'spines.cross', 'spines.gleam']]] },
  { id: 'flood', name: '灯りの沈んだ水', weight: 0.9, parts: [['floor.ghost'], [['haze.floormist', 'haze.dark', 'motes.mote']], [['scene.sinking', 'scene.arrange', 'scene.hanging']]] },
];
