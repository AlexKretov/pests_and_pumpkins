// ============================================================================
//  07_main.js — КОНТРОЛЛЕР ИГРЫ, ВВОД, ИГРОВОЙ ЦИКЛ
//  Здесь: связка GameState ↔ Render ↔ UI, обработка pointer/keyboard,
//  requestAnimationFrame + accumulator (dt = 1/60), пауза при потере фокуса.
// ============================================================================

const Game = (() => {
  let state = null;          // активная GameState
  let canvas = null;
  let started = false;       // игрок нажал «Начать»
  let paused = false;
  let rafId = 0;
  let lastTime = 0;
  let acc = 0;

  // UI-состояние указателя
  const ui = {
    hover: { col: -1, row: -1 },
    pointer: { x: -1, y: -1 },
    selectedBuild: null,
    selectedTile: { col: -1, row: -1 },
  };

  // -------------------------------------------------------------------------
  //  ЖИЗНЕННЫЙ ЦИКЛ
  // -------------------------------------------------------------------------
  function init() {
    canvas = document.getElementById('gameCanvas');
    Render.init(canvas);
    UI.init();
    bindInput();

    // Показать стартовый экран; фон за ним — статичная карта-превью.
    state = new GameState();
    state.status = 'menu';
    UI.bind(state);      // HUD/магазин берут значения из CONFIG через состояние
    UI.showStart();
    UI.showPauseOverlay(false);
    UI.els.hudWaveTimer.textContent = '';
    lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  /** Нажать «Начать» на стартовом экране. Если партия уже идёт — это «Продолжить» после справки. */
  function start() {
    Sound.unlock();
    // Экран финала уже показан: «Начать» на нём не должно тихо перезапускать партию —
    // для этого есть отдельная кнопка «Играть заново» (btnAgain → restart()).
    if (state && (state.status === 'win' || state.status === 'lose')) return;
    if (started && state && state.status === 'playing') {
      // Справку открывали поверх идущей партии — просто возвращаемся в игру.
      paused = false;
      UI.showStartHidden();
      UI.showPauseOverlay(false);
      lastTime = performance.now();
      acc = 0;
      UI.refreshHud();
      UI.btnStartDefault();
      return;
    }
    started = true;
    paused = false;
    restartInternal(false);
  }

  /** Продолжить идущую партию (используется кнопкой «Продолжить игру» на экране справки). */
  function resumeFromHelp() {
    if (!started || !state || state.status !== 'playing') return;
    paused = false;
    UI.showStartHidden();
    UI.showPauseOverlay(false);
    lastTime = performance.now();
    acc = 0;
    UI.refreshHud();
  }

  /** Кнопка «?» в HUD: показать справку, поставив игру на паузу (если она идёт). */
  function showHelp() {
    // После финала справку поверх экрана победы/поражения не открываем:
    // там уже есть кнопка «Играть заново», а два оверлея перекрывали бы друг друга.
    if (state && (state.status === 'win' || state.status === 'lose')) return;
    if (started && state && state.status === 'playing' && !paused) {
      paused = true;
      UI.refreshHud();
    }
    UI.showStart();
    UI.btnStartResume();
  }

  /** Рестарт: новая партия без перезагрузки страницы. */
  function restart() {
    Sound.unlock();
    Sound.reset();
    started = true;
    paused = false;
    restartInternal(true);
  }

  function restartInternal(announce) {
    Sound.reset();
    state = new GameState();
    state.waveTimer = CONFIG.WAVES[0].startDelay;
    state.status = 'playing';
    ui.selectedBuild = null;
    ui.selectedTile = { col: -1, row: -1 };
    acc = 0;
    lastTime = performance.now();
    UI.showPauseOverlay(false);
    UI.bind(state);
    UI.btnStartDefault();
    UI.toast('Волна 1 начнётся через ' + CONFIG.WAVES[0].startDelay + ' сек. Ставь защиту!', '#ffe9a8');
    if (announce) UI.toast('Новая партия началась', '#b8f28a');
  }

  function togglePause() {
    if (!started || !state || state.status !== 'playing') return;
    paused = !paused;
    UI.showPauseOverlay(paused);
    UI.refreshHud();
    if (!paused) lastTime = performance.now();
  }

  function isPaused() { return paused; }

  // -------------------------------------------------------------------------
  //  ВВОД (pointer events — мышь, тач, перо)
  // -------------------------------------------------------------------------
  function bindInput() {
    // Указатель над полем: обновляем hover-тайл.
    const updateHover = (clientX, clientY) => {
      const w = Render.toWorld(clientX, clientY);
      ui.pointer.x = w.x; ui.pointer.y = w.y;
      const col = Math.floor(w.x / CONFIG.TILE), row = Math.floor(w.y / CONFIG.TILE);
      if (Utils.inBounds(col, row)) { ui.hover.col = col; ui.hover.row = row; }
      else { ui.hover.col = -1; ui.hover.row = -1; }
    };

    canvas.addEventListener('pointermove', (e) => {
      updateHover(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0) return; // только ЛКМ/касание
      Sound.unlock();
      updateHover(e.clientX, e.clientY);
      if (e.pointerType === 'touch') {
        // На таче: первый тап по тайлу с выбранной постройкой сразу ставит,
        // иначе — выбирает. Это удобнее, чем «наведи-и-нажми».
      }
      handleClick(ui.hover.col, ui.hover.row);
    });
    canvas.addEventListener('pointerleave', () => {
      ui.hover.col = -1; ui.hover.row = -1;
    });
    // Отключаем контекстное меню на canvas, чтобы долгий тап не мешал.
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    // Клавиатура: 1–5 — действия, P/Esc — пауза, R — рестарт, M — mute.
    window.addEventListener('keydown', (e) => {
      const k = e.key;
      if (k === 'Escape') {
        if (ui.selectedBuild || ui.selectedTile.col >= 0) { clearSelection(); UI.hideInspect(); }
        else togglePause();
        e.preventDefault();
        return;
      }
      if (k === 'p' || k === 'P' || k === 'з' || k === 'З') { togglePause(); e.preventDefault(); return; }
      if (k === 'r' || k === 'R' || k === 'к' || k === 'К') {
        if (started) restart();
        e.preventDefault();
        return;
      }
      if (k === 'm' || k === 'M' || k === 'ь' || k === 'Ь') {
        const m = Sound.toggleMute();
        UI.els.btnMute.textContent = m ? '🔇' : '🔊';
        e.preventDefault();
        return;
      }
      if (!started || !state || state.status !== 'playing') return;
      if (k === '1') selectBuild('scarecrow');
      else if (k === '2') selectBuild('trap');
      else if (k === '3') selectBuild('pumpkin');
      else if (k === '4') upgradeSelected();
      else if (k === '5') sellAllRipe();
      else if (k === ' ') { togglePause(); e.preventDefault(); }
    });

    // Пауза при потере фокуса вкладки / сворачивании окна.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (started && state && state.status === 'playing' && !paused) {
          paused = true;
          UI.showPauseOverlay(true);
          UI.refreshHud();
        }
      } else {
        // При возврате не прыгаем во времени вперёд: сбрасываем аккумулятор.
        lastTime = performance.now();
        acc = 0;
      }
    });
    window.addEventListener('blur', () => {
      if (started && state && state.status === 'playing' && !paused) {
        paused = true;
        UI.showPauseOverlay(true);
        UI.refreshHud();
      }
    });
    window.addEventListener('focus', () => { lastTime = performance.now(); });
  }

  /** Клик/тап по тайлу поля. */
  function handleClick(col, row) {
    if (!started || !state || state.status !== 'playing' || paused) return;
    if (!Utils.inBounds(col, row)) return;

    // 1. Режим постройки: пытаемся поставить.
    if (ui.selectedBuild) {
      const kind = ui.selectedBuild;
      const placed = state.place(kind, col, row);
      if (placed) {
        // После постановки оставляем режим, если хватает денег/запаса, иначе снимаем.
        const nextPrice = state.priceOf(kind);
        if (state.coins < nextPrice) {
          ui.selectedBuild = null;
        }
        UI.refreshShop();
      }
      UI.refreshHud();
      return;
    }

    // 2. Клик по постройке — открыть панель улучшения.
    const t = state.tileAt(col, row);
    if (!t) return;
    if (t.type === TILE.SCARECROW || t.type === TILE.TRAP) {
      if (ui.selectedTile.col === col && ui.selectedTile.row === row) {
        // Повторный клик по той же постройке — снять выделение.
        clearSelection(); UI.hideInspect(); return;
      }
      ui.selectedTile = { col, row };
      UI.showInspect(col, row);
      UI.refreshShop();
      return;
    }

    // 3. Клик по тыкве — продать, если спелая.
    if (t.type === TILE.PUMPKIN) {
      if (t.stage === STAGE.RIPE) {
        clearSelection(); UI.hideInspect();
        const got = state.sellPumpkin(col, row);
        if (got > 0) { UI.refreshHud(); UI.refreshShop(); }
      } else {
        const names = ['Семечко', 'Росток', 'Созревает', 'Спелая'];
        const need = CONFIG.PUMPKIN.growTimes[t.stage];
        UI.toast(names[t.stage] + ': до следующей стадии ' + Math.max(0, Math.ceil(need - t.grow)) + ' с. Продать можно только спелую.', '#ffe9a8');
        Sound.play('error');
      }
      return;
    }

    // 4. Клик по пустому тайлу — снять выделение.
    if (t.type === TILE.EMPTY || t.type === TILE.TREE) {
      clearSelection(); UI.hideInspect();
      UI.refreshShop();
    }
  }

  // -------------------------------------------------------------------------
  //  ДЕЙСТВИЯ ИГРОКА (магазин / горячие клавиши)
  // -------------------------------------------------------------------------
  function selectBuild(kind) {
    if (!started || !state || state.status !== 'playing' || paused) return;
    if (ui.selectedBuild === kind) { ui.selectedBuild = null; UI.refreshShop(); return; }
    const price = state.priceOf(kind);
    if (state.coins < price) {
      UI.toast('Не хватает монет: нужно ' + price, '#ff8a80');
      Sound.play('error');
      return;
    }
    ui.selectedBuild = kind;
    ui.selectedTile = { col: -1, row: -1 };
    UI.hideInspect();
    UI.refreshShop();
  }

  function upgradeSelected() {
    if (!started || !state || state.status !== 'playing' || paused) return;
    if (ui.selectedBuild) {
      UI.toast('Сначала выбери постройку на поле (клик по пугалу или ловушке), затем жми «Улучшить»', '#ffe9a8');
      Sound.play('error');
      return;
    }
    const sel = ui.selectedTile;
    if (sel.col < 0) {
      UI.toast('Клик по пугалу или ловушке на поле, чтобы выбрать и улучшить', '#ffe9a8');
      Sound.play('error');
      return;
    }
    const ok = state.upgradeAt(sel.col, sel.row);
    if (ok) UI.showInspect(sel.col, sel.row);
    UI.refreshHud();
    UI.refreshShop();
  }

  function sellAllRipe() {
    if (!started || !state || state.status !== 'playing' || paused) return;
    const res = state.sellAllRipe();
    if (res.count === 0) {
      UI.toast('Нет спелых тыкв для продажи', '#ffe9a8');
      Sound.play('error');
      return;
    }
    UI.toast('Продано тыкв: ' + res.count + ' · +' + res.coins + ' монет', '#ffd54a');
    UI.refreshHud();
    UI.refreshShop();
  }

  function clearSelection() {
    ui.selectedBuild = null;
    ui.selectedTile = { col: -1, row: -1 };
    UI.refreshShop();
  }

  // -------------------------------------------------------------------------
  //  ИГРОВОЙ ЦИКЛ
  // -------------------------------------------------------------------------
  function frame(now) {
    rafId = requestAnimationFrame(frame);
    let elapsed = (now - lastTime) / 1000;
    lastTime = now;
    if (!isFinite(elapsed) || elapsed < 0) elapsed = 0;
    // Защита от «прыжка» времени после сворачивания окна.
    if (elapsed > 0.25) elapsed = 0.25;

    const dt = CONFIG.FIXED_DT;
    acc += elapsed;

    if (state && state.status === 'playing' && !paused && started) {
      let steps = 0;
      while (acc >= dt && steps < CONFIG.MAX_STEPS_PER_FRAME) {
        state.update(dt);
        acc -= dt;
        steps++;
        if (state.status !== 'playing') { acc = 0; break; }
      }
      // Если не успели «догнать» — сбрасываем долг, чтобы не было спирали смерти.
      if (acc > dt * CONFIG.MAX_STEPS_PER_FRAME) acc = 0;
    } else {
      // В меню/паузе/финале симуляция стоит, но всплывающие тексты и частицы
      // на экране финала могут догорать — обновляем их отдельно (без логики).
      if (state && state.status !== 'playing') {
        const sdt = Math.min(elapsed, 0.05);
        for (let i = state.floats.length - 1; i >= 0; i--) { state.floats[i].update(sdt); if (state.floats[i].dead) state.floats.splice(i, 1); }
        for (let i = state.particles.length - 1; i >= 0; i--) { state.particles[i].update(sdt); if (state.particles[i].dead) state.particles.splice(i, 1); }
        if (state.shake > 0) state.shake = Math.max(0, state.shake - sdt);
        state.time += sdt;
      }
    }

    // Отрисовка
    if (state) {
      Render.draw(state, {
        hover: ui.hover,
        pointer: ui.pointer,
        selectedBuild: (state.status === 'playing' && !paused && started) ? ui.selectedBuild : null,
        selectedTile: (state.status === 'playing' && started) ? ui.selectedTile : null,
      });
      UI.tickHud();
    }
  }

  // Публичный API для UI/звука/консоли
  return {
    init, start, restart, togglePause, isPaused, showHelp, resumeFromHelp,
    selectBuild, upgradeSelected, sellAllRipe, clearSelection,
    // ---- «Статический» доступ к активной партии -------------------------
    // Модули pathfinding (02_core) и сущности (03_entities) обращаются к Game.grid /
    // Game.tileAt() / Game.addParticle() — так у игры всегда один источник правды,
    // а при рестарте достаточно подменить state.
    get state() { return state; },
    get grid() { return state ? state.grid : []; },
    get gridVersion() { return state ? state.gridVersion : 0; },
    tileAt(col, row) { return state ? state.tileAt(col, row) : null; },
    addParticle(x, y, opts) { if (state) state.addParticle(x, y, opts); },
    addFloat(x, y, text, color, opts) { if (state) state.addFloat(x, y, text, color, opts); },
    addShake(t) { if (state) state.addShake(t); },
    // События мира, которые гусеницы (03_entities) адресуют через Game.*
    takePumpkin(col, row) { return state ? state.takePumpkin(col, row) : null; },
    ejectFromTile(cat, col, row) { return state ? state.ejectFromTile(cat, col, row) : false; },
    dropPumpkinNear(x, y, data, col, row) { return state ? state.dropPumpkinNear(x, y, data, col, row) : false; },
    onPumpkinGrabbed(cat) { if (state) state.onPumpkinGrabbed(cat); },
    onCaterpillarDamaged(cat, amount) { if (state) state.onCaterpillarDamaged(cat, amount); },
    onCaterpillarDied(cat, source) { if (state) state.onCaterpillarDied(cat, source); },
    onCaterpillarEscaped(cat) { if (state) state.onCaterpillarEscaped(cat); },
    onCaterpillarFled(cat) { if (state) state.onCaterpillarFled(cat); },
    dangerSet() { return state ? state.dangerSet() : null; },
    claimedPumpkinKeys(excludeCat) { return state ? state.claimedPumpkinKeys(excludeCat) : null; },
    get ui() { return ui; },
    get started() { return started; },
  };
})();

// Запуск после загрузки DOM (скрипты подключены в конце body, но на всякий случай).
window.addEventListener('DOMContentLoaded', () => {
  Game.init();
  // Пробел/стрелки не должны скроллить страницу во время игры.
  window.addEventListener('keydown', (e) => {
    if (e.key === ' ' && e.target === document.body) e.preventDefault();
  });
});
