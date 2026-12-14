// ============================================================================
//  01_audio.js — ЗВУК (WebAudio, синтез «на лету», без внешних файлов)
//  В браузере без WebAudio (или при выключенном звуке) все функции — пустышки.
//  Mute-состояние хранится в localStorage (если доступен).
// ============================================================================

const Sound = (() => {
  // Хранилище настроек может быть недоступно (file:// в некоторых браузерах) —
  // это не должно ломать игру, поэтому все обращения обёрнуты в try/catch.
  const STORE_KEY = 'pests_pumpkins_muted';

  let ctx = null;
  let master = null;
  let muted = false;
  let lastPlay = {}; // антиспам: не даём одному и тому же звуку пищать десятки раз за кадр

  try { muted = localStorage.getItem(STORE_KEY) === '1'; } catch (e) { muted = false; }

  // AudioContext создаётся лениво, по первому жесту пользователя:
  // иначе браузеры блокируют автозапуск звука и сыплют предупреждениями.
  function ensure() {
    if (ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.22;
      master.connect(ctx.destination);
      return true;
    } catch (e) {
      ctx = null;
      return false;
    }
  }

  function unlock() {
    if (!ensure()) return;
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) { /* не критично */ } }
  }

  /**
   * Базовый «бип»: осциллятор с плавной огибающей.
   * type — форма волны, f0→f1 — глиссандо частоты, dur — длительность в секундах.
   */
  function tone(type, f0, f1, dur, gain, delay) {
    if (muted || !ensure()) return;
    try {
      const t0 = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t0);
      if (f1 && f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.015, dur * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g); g.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch (e) { /* звук не критичен для игры */ }
  }

  // Короткий «шумовой» щелчок (для поимки в капкан / удара).
  function noise(dur, gain, cutoff) {
    if (muted || !ensure()) return;
    try {
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len); // затухающий шум
      const src = ctx.createBufferSource(); src.buffer = buf;
      const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = cutoff || 1200;
      const g = ctx.createGain(); g.gain.value = gain;
      src.connect(filt); filt.connect(g); g.connect(master);
      src.start();
    } catch (e) { /* ок */ }
  }

  // Одинаковые звуки, пришедшие в один кадр, сливаются в один (иначе при 60 гусеницах уши вянут).
  function throttled(name, minGap) {
    if (muted || !ensure()) return false;
    const t = (ctx ? ctx.currentTime : 0);
    if (lastPlay[name] !== undefined && t - lastPlay[name] < minGap) return false;
    lastPlay[name] = t;
    return true;
  }

  const sounds = {
    spawn()   { if (throttled('spawn', 0.05)) tone('triangle', 160, 300, 0.14, 0.5); },
    steal()   { if (!throttled('steal', 0.08)) return; tone('sawtooth', 320, 120, 0.35, 0.55); tone('square', 180, 90, 0.3, 0.25, 0.05); },
    hit()     { if (throttled('hit', 0.04)) noise(0.05, 0.3, 1800); },
    die()     { if (throttled('die', 0.05)) tone('square', 220, 60, 0.16, 0.4); },
    trap()    { if (throttled('trap', 0.06)) { noise(0.12, 0.6, 900); tone('sawtooth', 140, 50, 0.2, 0.5); } },
    buy()     { if (throttled('buy', 0.05)) { tone('sine', 660, 880, 0.08, 0.5); tone('sine', 880, 1320, 0.1, 0.4, 0.07); } },
    sell()    { if (throttled('sell', 0.05)) { tone('sine', 880, 660, 0.08, 0.45); tone('sine', 1320, 990, 0.12, 0.35, 0.06); } },
    upgrade() { if (!throttled('upgrade', 0.05)) return; tone('triangle', 520, 780, 0.09, 0.5); tone('triangle', 780, 1040, 0.14, 0.45, 0.08); },
    plant()   { if (throttled('plant', 0.05)) tone('sine', 260, 420, 0.1, 0.5); },
    error()   { if (throttled('error', 0.12)) tone('square', 150, 110, 0.14, 0.35); },
    wave()    { if (throttled('wave', 0.5)) { tone('sawtooth', 200, 400, 0.15, 0.4); tone('sawtooth', 300, 600, 0.2, 0.35, 0.15); } },
    grow()    { if (throttled('grow', 0.15)) tone('sine', 500, 700, 0.12, 0.2); },
    win()     { if (throttled('win', 0.5)) { [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.22, 0.5, i * 0.13)); } },
    lose()    { if (throttled('lose', 0.5)) { [392, 330, 262, 196].forEach((f, i) => tone('sawtooth', f, f * 0.97, 0.3, 0.4, i * 0.17)); } },
  };

  return {
    unlock,
    play(name) { const fn = sounds[name]; if (fn) fn(); },
    isMuted() { return muted; },
    toggleMute() {
      muted = !muted;
      try { localStorage.setItem(STORE_KEY, muted ? '1' : '0'); } catch (e) { /* ок */ }
      return muted;
    },
    // Мгновенная остановка всех звуков при рестарте/паузе (сбрасываем антиспам-таймеры).
    reset() {
      lastPlay = {};
      if (ctx && master) { try { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(0.22, ctx.currentTime); } catch (e) { /* ок */ } }
    },
  };
})();
