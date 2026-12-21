import * as THREE from 'three';

// ホールの銘板に刻む字。横 16 升に「0-9 − 回 廊 室 階」を描いておき、番号の組み立てはシェーダーがする。
const GLYPHS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '−', '回', '廊', '室', '階'];

export function createGlyphTexture(): THREE.CanvasTexture {
  const S = 64, c = document.createElement('canvas');
  c.width = S * 16; c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  GLYPHS.forEach((ch, i) => {
    g.font = i < 11 ? `${S * 0.92}px "Times New Roman", "Yu Mincho", serif` : `${S * 0.8}px "Yu Mincho", "YuMincho", "Hiragino Mincho ProN", "Noto Serif JP", serif`;
    g.fillText(ch, (i + 0.5) * S, S * 0.54);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  return t;
}
