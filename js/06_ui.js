// ============================================================================
//  06_ui.js — ИНТЕРФЕЙС: HUD, магазин, панель улучшения, тултипы, экраны
//  Весь DOM-интерфейс игры. Рендер-цикл обновляет canvas, UI — панели.
// ============================================================================

const UI = (() => {
  const $ = (id) => document.getElementById(id);
  let els = {};
  let currentGame = null;      // ссылка на активную GameState
  let tooltipTimer = null;
  let toastList = [];

  // Информация о действиях магазина: название, клавиша, описание для тултипа.
  const SHOP_INFO = {
    scarecrow: {
      name: 'Пугало', key: '1',
      desc: 'Отпугивает гусениц в небольшом радиусе: они замедляются, бросают тыквы и не могут брать новые. Урона не наносит — убивают только ловушки. Ставится только на отведённых слотах (тонкие кружки на поле). Не ставится ближе ' + CONFIG.SCARECROW.minDistFromTree + ' тайлов к дереву.',
    },
    trap: {
      name: 'Ловушка', key: '2',
      desc: 'Капкан срабатывает, когда гусеница наступает: большой урон и обездвиживание. Ограниченное число зарядов, потом перезаряжается. Ставится только на отведённых слотах (тонкие кружки на поле). Не ставится ближе ' + CONFIG.TRAP.minDistFromTree + ' тайлов к дереву.',
    },
    pumpkin: {
      name: 'Посадить тыкву', key: '3',
      desc: 'Сажает семечко. Через ~24 сек тыква созреет и её можно продать за 18 монет. Гусеницы охотятся на тыквы — используй их как приманку.',
    },
    upgrade: {
      name: 'Улучшить выбранное', key: '4',
      desc: 'Улучшает выбранное пугало или ловушку (клик по ним на поле). Каждый уровень усиливает эффект.',
    },
    sell: {
      name: 'Продать спелые', key: '5',
      desc: 'Продаёт все спелые тыквы на поле. Недозрелые продать нельзя.',
    },
  };

  function init() {
    els = {
      hudCoins: $('hudCoins'),
      hudStolen: $('hudStolen'),
      hudAlive: $('hudAlive'),
      hudWave: $('hudWave'),
      hudWaveTimer: $('hudWaveTimer'),
      btnPause: $('btnPause'),
      btnRestart: $('btnRestart'),
      btnMute: $('btnMute'),
      btnHelp: $('btnHelp'),
      shop: $('shop'),
      btnScarecrow: $('btnScarecrow'),
      btnTrap: $('btnTrap'),
      btnPumpkin: $('btnPumpkin'),
      btnUpgrade: $('btnUpgrade'),
      btnSell: $('btnSell'),
      priceScarecrow: $('priceScarecrow'),
      priceTrap: $('priceTrap'),
      pricePumpkin: $('pricePumpkin'),
      priceUpgrade: $('priceUpgrade'),
      sellCount: $('sellCount'),
      inspect: $('inspect'),
      inspectTitle: $('inspectTitle'),
      inspectDesc: $('inspectDesc'),
      inspectStats: $('inspectStats'),
      inspectActions: $('inspectActions'),
      tooltip: $('tooltip'),
      toasts: $('toasts'),
      overlayStart: $('overlayStart'),
      overlayEnd: $('overlayEnd'),
      overlayPause: $('overlayPause'),
      endTitle: $('endTitle'),
      endSubtitle: $('endSubtitle'),
      endStats: $('endStats'),
      btnStart: $('btnStart'),
      btnAgain: $('btnAgain'),
      btnResume: $('btnResume'),
      btnPauseRestart: $('btnPauseRestart'),
    };

    // --- Кнопки HUD ---
    els.btnPause.addEventListener('click', () => Game.togglePause());
    els.btnRestart.addEventListener('click', () => Game.restart());
    els.btnMute.addEventListener('click', () => {
      const m = Sound.toggleMute();
      els.btnMute.textContent = m ? '🔇' : '🔊';
      els.btnMute.title = m ? 'Звук выключен (нажмите, чтобы включить)' : 'Звук включён';
    });
    els.btnHelp.addEventListener('click', () => Game.showHelp());

    // --- Магазин ---
    els.btnScarecrow.addEventListener('click', () => Game.selectBuild('scarecrow'));
    els.btnTrap.addEventListener('click', () => Game.selectBuild('trap'));
    els.btnPumpkin.addEventListener('click', () => Game.selectBuild('pumpkin'));
    els.btnUpgrade.addEventListener('click', () => Game.upgradeSelected());
    els.btnSell.addEventListener('click', () => Game.sellAllRipe());

    // --- Тултипы магазина ---
    for (const key of ['scarecrow', 'trap', 'pumpkin', 'upgrade', 'sell']) {
      const btn = 'btn' + key.charAt(0).toUpperCase() + key.slice(1);
      const el = els[btn];
      if (!el) continue;
      const show = (e) => { showTooltip(e.currentTarget, SHOP_INFO[key].desc); };
      const hide = () => hideTooltip();
      el.addEventListener('mouseenter', show);
      el.addEventListener('mouseleave', hide);
      el.addEventListener('focus', show);
      el.addEventListener('blur', hide);
    }

    // --- Экраны ---
    els.btnStart.addEventListener('click', () => {
      // Кнопка на экране справки: «Продолжить игру» — если партия уже идёт, иначе «Начать оборону».
      const g = currentGame;
      if (g && g.status === 'playing' && els.btnStart.dataset.mode === 'resume') Game.resumeFromHelp();
      else Game.start();
    });
    els.btnAgain.addEventListener('click', () => Game.restart());
    els.btnResume.addEventListener('click', () => Game.togglePause());
    els.btnPauseRestart.addEventListener('click', () => Game.restart());

    els.btnMute.textContent = Sound.isMuted() ? '🔇' : '🔊';
  }

  /** Привязка к новой партии (после start/restart). */
  function bind(game) {
    currentGame = game;
    hideInspect();
    hideTooltip();
    els.toasts.innerHTML = '';
    els.overlayStart.classList.add('hidden');
    els.overlayEnd.classList.add('hidden');
    els.overlayPause.classList.add('hidden');
    refreshHud();
    refreshShop();
  }

  // -------------------------------------------------------------------------
  //  HUD
  // -------------------------------------------------------------------------
  function refreshHud() {
    const g = currentGame;
    if (!g) return;
    els.hudCoins.textContent = Math.floor(g.coins);
    els.hudStolen.textContent = g.stolen + '/' + CONFIG.THIEF_LIMIT;
    els.hudStolen.parentElement.classList.toggle('danger', g.stolen >= CONFIG.THIEF_LIMIT - 2);
    const alive = g.aliveCount();
    els.hudAlive.textContent = alive + '/' + CONFIG.CATERPILLAR_LIMIT;
    els.hudAlive.parentElement.classList.toggle('danger', alive >= CONFIG.CATERPILLAR_LIMIT * 0.75);
    els.hudWave.textContent = Math.min(g.waveIndex + 1, CONFIG.WAVES.length) + '/' + CONFIG.WAVES.length;
    els.btnPause.textContent = Game.isPaused() ? '▶ Продолжить' : '⏸ Пауза';
  }

  /** Лёгкое обновление таймера волны / счётчиков (вызывается из цикла, но дёшево). */
  function tickHud() {
    const g = currentGame;
    if (!g) return;
    // Таймер до следующей волны или остаток волны
    if (g.status === 'playing' && !g.waveActive) {
      els.hudWaveTimer.textContent = 'до волны: ' + Math.max(0, Math.ceil(g.waveTimer)) + ' с';
    } else if (g.status === 'playing') {
      const left = g.spawnQueue.length + g.surgeQueue;
      els.hudWaveTimer.textContent = left > 0 ? 'спавн: осталось ' + left : 'гусеницы на поле: ' + g.aliveCount();
    } else {
      els.hudWaveTimer.textContent = '';
    }
  }

  // -------------------------------------------------------------------------
  //  Магазин
  // -------------------------------------------------------------------------
  function refreshShop() {
    const g = currentGame;
    if (!g) return;

    const scPrice = g.priceOf('scarecrow');
    const trPrice = g.priceOf('trap');
    const pkPrice = g.priceOf('pumpkin');

    els.priceScarecrow.textContent = scPrice === 0 ? 'Бесплатно' : scPrice + ' 🪙';
    els.priceScarecrow.classList.toggle('free', scPrice === 0);
    els.priceTrap.textContent = trPrice === 0 ? 'Бесплатно' : trPrice + ' 🪙';
    els.priceTrap.classList.toggle('free', trPrice === 0);
    els.pricePumpkin.textContent = pkPrice + ' 🪙';

    els.btnScarecrow.classList.toggle('active', g.selectedBuild === 'scarecrow');
    els.btnTrap.classList.toggle('active', g.selectedBuild === 'trap');
    els.btnPumpkin.classList.toggle('active', g.selectedBuild === 'pumpkin');
    els.btnScarecrow.classList.toggle('disabled', g.coins < scPrice);
    els.btnTrap.classList.toggle('disabled', g.coins < trPrice);
    els.btnPumpkin.classList.toggle('disabled', g.coins < pkPrice);

    // Улучшение
    const sel = g.selectedTile;
    let upInfo = null;
    if (sel && sel.col >= 0) upInfo = g.getUpgradeInfo(sel.col, sel.row);
    if (upInfo && !upInfo.max) {
      els.priceUpgrade.textContent = upInfo.cost + ' 🪙';
      els.btnUpgrade.classList.toggle('disabled', g.coins < upInfo.cost);
      els.btnUpgrade.classList.remove('no-target');
    } else if (upInfo && upInfo.max) {
      els.priceUpgrade.textContent = 'МАКС';
      els.btnUpgrade.classList.add('disabled');
    } else {
      els.priceUpgrade.textContent = '—';
      els.btnUpgrade.classList.add('disabled');
    }
    els.btnUpgrade.classList.toggle('active', !!upInfo && !upInfo.max && g.coins >= upInfo.cost);

    // Продажа
    const ripe = g.countRipePumpkins();
    els.sellCount.textContent = ripe > 0 ? '×' + ripe + ' (+' + (ripe * CONFIG.PUMPKIN.sellPrices[STAGE.RIPE]) + ' 🪙)' : 'нет спелых';
    els.btnSell.classList.toggle('disabled', ripe === 0);
  }

  // -------------------------------------------------------------------------
  //  Панель выбранной постройки
  // -------------------------------------------------------------------------
  function showInspect(col, row) {
    const g = currentGame;
    if (!g) return;
    const t = g.tileAt(col, row);
    if (!t) { hideInspect(); return; }
    if (t.type !== TILE.SCARECROW && t.type !== TILE.TRAP) { hideInspect(); return; }

    els.inspect.classList.remove('hidden');
    const isSc = t.type === TILE.SCARECROW;
    const maxLvl = isSc ? CONFIG.SCARECROW.maxLevel : CONFIG.TRAP.maxLevel;
    els.inspectTitle.textContent = (isSc ? 'Пугало' : 'Ловушка') + ' · ур. ' + t.level + '/' + maxLvl;
    els.inspectDesc.textContent = isSc
      ? 'Отпугивает гусениц в радиусе ' + t.radius.toFixed(1) + ' тайла: замедляет, заставляет бросать тыквы и не даёт брать новые. Урона не наносит. «Пугает» каждые ' + t.period.toFixed(2) + ' с.'
      : 'Срабатывает при наступании гусеницы: урон и обездвиживание на ' + CONFIG.TRAP.stunTime + ' с. Зарядов: ' + t.charges + '/' + t.capacity + '.';

    // Статы текущего и следующего уровня
    const rows = [];
    if (isSc) {
      const cur = CONFIG.SCARECROW.levels[t.level - 1];
      const nxt = CONFIG.SCARECROW.levels[t.level] || null;
      rows.push(['Радиус', cur.radius.toFixed(2) + ' тайла' + (nxt ? ' → ' + nxt.radius.toFixed(2) : '')]);
      rows.push(['Урон', 'нет (только отпугивает)']);
      rows.push(['Период', cur.period.toFixed(2) + ' с' + (nxt ? ' → ' + nxt.period.toFixed(2) : '')]);
      rows.push(['Замедление', '×' + CONFIG.CAT.slowMul + ' в ауре']);
    } else {
      const cur = CONFIG.TRAP.levels[t.level - 1];
      const nxt = CONFIG.TRAP.levels[t.level] || null;
      rows.push(['Урон', cur.damage + (nxt ? ' → ' + nxt.damage : '')]);
      rows.push(['Заряды', cur.capacity + (nxt ? ' → ' + nxt.capacity : '')]);
      rows.push(['Перезарядка', cur.reload + ' с' + (nxt ? ' → ' + nxt.reload + ' с' : '')]);
    }
    els.inspectStats.innerHTML = rows.map(([k, v]) => '<div class="stat-row"><span>' + k + '</span><b>' + v + '</b></div>').join('');

    // Кнопки действий
    const info = g.getUpgradeInfo(col, row);
    let html = '';
    if (info && !info.max) {
      const can = g.coins >= info.cost;
      html += '<button class="btn primary" id="btnInspectUpgrade" ' + (can ? '' : 'disabled') + '>⬆ Улучшить · ' + info.cost + ' 🪙</button>';
    } else {
      html += '<div class="inspect-max">Максимальный уровень</div>';
    }
    if (!isSc) {
      html += '<button class="btn" id="btnInspectReload">🔁 Перезарядить · ' + CONFIG.TRAP.reloadCost + ' 🪙</button>';
    }
    html += '<button class="btn danger-ghost" id="btnInspectDemolish">✖ Снести (возврат 50%)</button>';
    els.inspectActions.innerHTML = html;

    const upBtn = document.getElementById('btnInspectUpgrade');
    if (upBtn) upBtn.addEventListener('click', () => { g.upgradeAt(col, row); showInspect(col, row); refreshHud(); refreshShop(); });
    const relBtn = document.getElementById('btnInspectReload');
    if (relBtn) relBtn.addEventListener('click', () => { g.reloadTrap(col, row); showInspect(col, row); refreshHud(); refreshShop(); });
    const demBtn = document.getElementById('btnInspectDemolish');
    if (demBtn) demBtn.addEventListener('click', () => { g.demolishAt(col, row); hideInspect(); Game.clearSelection(); refreshHud(); refreshShop(); });
  }

  function hideInspect() {
    if (els.inspect) els.inspect.classList.add('hidden');
  }

  // -------------------------------------------------------------------------
  //  Тултипы
  // -------------------------------------------------------------------------
  function showTooltip(anchor, text) {
    if (!els.tooltip) return;
    els.tooltip.textContent = text;
    els.tooltip.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    const tr = els.tooltip.getBoundingClientRect();
    let left = r.left + r.width / 2 - tr.width / 2;
    let top = r.top - tr.height - 10;
    if (top < 8) top = r.bottom + 10;
    left = Utils.clamp(left, 8, window.innerWidth - tr.width - 8);
    els.tooltip.style.left = left + 'px';
    els.tooltip.style.top = top + 'px';
  }
  function hideTooltip() {
    if (els.tooltip) els.tooltip.classList.add('hidden');
  }

  // -------------------------------------------------------------------------
  //  Тост-уведомления
  // -------------------------------------------------------------------------
  function toast(text, color) {
    if (!els.toasts) return;
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = text;
    if (color) div.style.borderColor = color, div.style.color = color;
    els.toasts.appendChild(div);
    // Ограничим число одновременно видимых
    while (els.toasts.children.length > 4) els.toasts.removeChild(els.toasts.firstChild);
    setTimeout(() => {
      div.classList.add('fade');
      setTimeout(() => { if (div.parentNode) div.parentNode.removeChild(div); }, 400);
    }, 2400);
  }

  // -------------------------------------------------------------------------
  //  Экраны: старт / пауза / финал
  // -------------------------------------------------------------------------
  function showStartHidden() {
    els.overlayStart.classList.add('hidden');
  }
  /** Текст кнопки на стартовом экране: «Начать» или «Продолжить» (если открыта справка поверх партии). */
  function btnStartDefault() { if (els.btnStart) { els.btnStart.textContent = '▶ Начать оборону'; els.btnStart.dataset.mode = 'start'; } }
  function btnStartResume() { if (els.btnStart) { els.btnStart.textContent = '▶ Продолжить игру'; els.btnStart.dataset.mode = 'resume'; } }
  function showPauseOverlay(show) {
    els.overlayPause.classList.toggle('hidden', !show);
  }
  function showStart() {
    els.overlayStart.classList.remove('hidden');
    els.overlayEnd.classList.add('hidden');
    els.overlayPause.classList.add('hidden');
  }

  function showEnd(win) {
    const g = currentGame;
    els.overlayEnd.classList.remove('hidden');
    els.endTitle.textContent = win ? '🏆 Победа!' : '💀 Поражение';
    els.endTitle.className = 'end-title ' + (win ? 'win' : 'lose');
    els.endSubtitle.textContent = win
      ? 'Все гусеницы уничтожены — тыквы спасены!'
      : (g.loseReason || 'Гусеницы одолели.');
    const mins = Math.floor(g.time / 60), secs = Math.floor(g.time % 60);
    const stats = [
      ['Время партии', mins + ' мин ' + String(secs).padStart(2, '0') + ' с'],
      ['Убито гусениц', g.totalKilled],
      ['Украдено тыкв', g.stolen + ' / ' + CONFIG.THIEF_LIMIT],
      ['Продано тыкв', g.totalSold],
      ['Заработано монет', g.coinsEarned],
      ['Потрачено монет', g.coinsSpent],
      ['Отбито волн', Math.min(g.waveIndex + (win ? 0 : 0), CONFIG.WAVES.length) + ' / ' + CONFIG.WAVES.length],
    ];
    els.endStats.innerHTML = stats.map(([k, v]) => '<div class="stat-row"><span>' + k + '</span><b>' + v + '</b></div>').join('');
  }

  return {
    init, bind, refreshHud, tickHud, refreshShop,
    showInspect, hideInspect, toast, showTooltip, hideTooltip,
    showStart, showStartHidden, btnStartDefault, btnStartResume, showPauseOverlay, showEnd,
    get currentGame() { return currentGame; },
    get els() { return els; }, // геттер: объект els заполняется в init() позже
  };
})();
