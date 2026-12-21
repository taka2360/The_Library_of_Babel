import * as THREE from 'three';
import { ALPHABET } from '../../world/layout';

// 25 の記号を 5×5 に並べた文字のテクスチャ（キャンバスで一度だけ描く）。
// 空白は、見えるように細い下線で表す。

let atlas: THREE.CanvasTexture | null = null;

export function glyphAtlas(): THREE.CanvasTexture {
  if (atlas) return atlas;
  const S = 64, N = 5;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S * N;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#000'; c.fillRect(0, 0, cv.width, cv.height);
  c.fillStyle = '#fff'; c.strokeStyle = '#fff';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `46px "Times New Roman", "Hiragino Mincho ProN", "Yu Mincho", serif`;
  for (let i = 0; i < 25; i++) {
    const ch = ALPHABET[i];
    const x = (i % N) * S + S / 2, y = Math.floor(i / N) * S + S / 2;
    if (ch === ' ') { c.lineWidth = 3; c.beginPath(); c.moveTo(x - 12, y + 12); c.lineTo(x + 12, y + 12); c.stroke(); }
    else c.fillText(ch, x, y + 2);
  }
  atlas = new THREE.CanvasTexture(cv);
  atlas.colorSpace = THREE.NoColorSpace;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  return atlas;
}
