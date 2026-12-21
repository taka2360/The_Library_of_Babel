import type { Settings, QualitySetting } from '../state/persist';

// 一時停止中（タイトル画面）に出す設定パネル。酔い対策（頭の揺れ・視野角）を含む。

const css = /* css */ `
#settings { margin-top: 34px; display: grid; grid-template-columns: auto auto; gap: 9px 22px; align-items: center;
  font-size: 11px; letter-spacing: .15em; color: #8c8272; cursor: default; }
#settings label { justify-self: end; }
#settings input[type=range] { width: 170px; accent-color: #b9ad98; }
#settings select { background: #000; color: #d9cfbf; border: 1px solid rgba(217,207,191,.35); font: inherit; padding: 3px 6px; }
#settings .row { display: flex; gap: 14px; align-items: center; }
#settings .val { width: 3.4em; color: #b9ad98; }
#settings input[type=checkbox] { accent-color: #b9ad98; }
#title .actions { margin-top: 26px; display: flex; gap: 12px; }
#title .actions button { background: none; border: 1px solid rgba(217,207,191,.35); color: #d9cfbf; font: 11px inherit;
  font-family: inherit; letter-spacing: .25em; padding: 7px 14px; cursor: pointer; }
#title .actions button:hover { border-color: rgba(217,207,191,.85); }
#title .status { margin-top: 12px; height: 1em; font-size: 11px; letter-spacing: .2em; color: #b9ad98; }
#title .walked { margin-top: 10px; font-size: 11px; letter-spacing: .2em; color: #6f6656; }
#title .resume { margin-top: 18px; font-size: 11px; letter-spacing: .25em; color: #8c8272; }
`;

export interface SettingsUI {
  el: HTMLElement;
  status(t: string): void;
  setResume(t: string): void;
  setWalked(t: string): void;
  showPaused(paused: boolean): void;
}

export function createSettingsUI(
  host: HTMLElement, s: Settings, onChange: (s: Settings) => void,
  actions: { share: () => void; search: () => void; home: () => void },
): SettingsUI {
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  const resume = document.createElement('div'); resume.className = 'resume';
  host.appendChild(resume);
  const walked = document.createElement('div'); walked.className = 'walked';
  host.appendChild(walked);
  const el = document.createElement('div');
  el.id = 'settings';
  el.innerHTML = `
    <label>画質</label><div class="row"><select data-k="quality">
      <option value="auto">自動</option><option value="low">低</option><option value="medium">中</option>
      <option value="high">高</option><option value="ultra">最高</option></select></div>
    <label>視野角</label><div class="row"><input type="range" data-k="fov" min="55" max="100" step="1"><span class="val" data-v="fov"></span></div>
    <label>マウス感度</label><div class="row"><input type="range" data-k="sensitivity" min="0.3" max="2.5" step="0.05"><span class="val" data-v="sensitivity"></span></div>
    <label>音量</label><div class="row"><input type="range" data-k="volume" min="0" max="1" step="0.01"><span class="val" data-v="volume"></span></div>
    <label>頭の揺れ</label><div class="row"><input type="checkbox" data-k="headBob"><span>歩くときに視点を揺らす（酔いやすい方はオフに）</span></div>
    <label>灯りの揺らぎ</label><div class="row"><input type="checkbox" data-k="flicker"><span>弱った灯りが揺れ、ときどき翳りが回廊を渡る</span></div>
    <label>映画的な効果</label><div class="row">
      <label><input type="checkbox" data-k="grain"> 粒子</label>
      <label><input type="checkbox" data-k="vignette"> 周辺減光</label>
      <label><input type="checkbox" data-k="chroma"> 色収差</label></div>`;
  host.appendChild(el);
  const act = document.createElement('div'); act.className = 'actions';
  act.innerHTML = `<button data-a="search">本を探す（F）</button><button data-a="share">この場所の URL をコピー</button><button data-a="home">はじめの六角形へ戻る</button>`;
  host.appendChild(act);
  const status = document.createElement('div'); status.className = 'status';
  host.appendChild(status);

  // パネル上の操作で入場（ポインタロック）しないように
  for (const n of [el, act]) n.addEventListener('click', (e) => e.stopPropagation());
  act.querySelector('[data-a=share]')!.addEventListener('click', actions.share);
  act.querySelector('[data-a=search]')!.addEventListener('click', actions.search);
  act.querySelector('[data-a=home]')!.addEventListener('click', actions.home);

  const fmt: Record<string, (v: number) => string> = {
    fov: (v) => `${v}°`, sensitivity: (v) => v.toFixed(2), volume: (v) => `${Math.round(v * 100)}%`,
  };
  const sync = () => {
    el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((inp) => {
      const k = inp.dataset.k as keyof Settings;
      if (inp instanceof HTMLInputElement && inp.type === 'checkbox') inp.checked = s[k] as boolean;
      else inp.value = String(s[k]);
      const vEl = el.querySelector(`[data-v=${k}]`);
      if (vEl) vEl.textContent = fmt[k](s[k] as number);
    });
  };
  el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const k = inp.dataset.k as keyof Settings;
      if (inp instanceof HTMLInputElement && inp.type === 'checkbox') (s as any)[k] = inp.checked;
      else if (k === 'quality') s.quality = inp.value as QualitySetting;
      else (s as any)[k] = parseFloat(inp.value);
      sync();
      onChange(s);
    });
  });
  sync();
  let timer = 0;
  return {
    el,
    status(t) { status.textContent = t; clearTimeout(timer); timer = window.setTimeout(() => (status.textContent = ''), 3500); },
    setResume(t) { resume.textContent = t; },
    setWalked(t) { walked.textContent = t; },
    showPaused(p) { el.style.display = p ? '' : 'none'; act.style.display = p ? '' : 'none'; },
  };
}
