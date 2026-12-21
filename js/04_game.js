// ============================================================================
//  04_game.js — СОСТОЯНИЕ ИГРЫ, ВОЛНЫ, СПАВН, ЭКОНОМИКА, ОБНОВЛЕНИЕ МИРА
// ============================================================================

/** Вспомогательный поиск пути до дупла с учётом стен (пугала/ловушки/дерево). */
function findPathToHole(sc, sr, ignoreTowers) {
  const W = CONFIG.COLS, H = CONFIG.ROWS;
  const hc = CONFIG.HOLE.col, hr = CONFIG.HOLE.row;
  const startIdx = sr * W + sc;
  const goalIdx = hr * W + hc;
  if (startIdx === goalIdx) return [[hc, hr]];
  const dist = new Int32Array(W * H).fill(-1);
  const prev = new Int32Array(W * H).fill(-1);
  const q = [startIdx];
  dist[startIdx] = 0;
  let head = 0;
  let found = false;
  while (head < q.length) {
    const cur = q[head++];
    if (cur === goalIdx) { found = true; break; }
    const cc = cur % W, cr = (cur / W) | 0;
    for (let k = 0; k < 4; k++) {
      const nc = cc + NEIGHBORS[k][0], nr = cr + NEIGHBORS[k][1];
      if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
      const ni = nr * W + nc;
      if (dist[ni] !== -1) continue;
      const isGoal = nc === hc && nr === hr;
      if (!isGoal) {
        const t = Game.grid[ni];
        if (!ignoreTowers) {
          // Назад гусеница идёт по пустым тайлам, по капканам (капкан проходим — она на него
          // наступит и он сработает) и по обходной тропе по краю поля; пугала и дерево — стены.
          const walkable = t.type === TILE.EMPTY || t.type === TILE.TRAP || t.type === TILE.PERIMETER;
          if (!walkable && ni !== startIdx) continue;
        }
        // В режиме прокопки (ignoreTowers) идём напрямую, только дерево объезжаем.
        if (t.type === TILE.TREE && !isGoal) continue;
      }
      dist[ni] = dist[cur] + 1;
      prev[ni] = cur;
      q.push(ni);
    }
  }
  if (!found) return null;
  const path = reconstructPath(prev, startIdx, goalIdx);
  return path;
}

/** Игровое состояние целиком. При рестарте создаётся новый объект — старые ссылки умирают. */
class GameState {
  constructor() {
    const W = CONFIG.COLS, H = CONFIG.ROWS;
    this.grid = new Array(W * H);
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) this.grid[r * W + c] = { type: TILE.EMPTY, variant: 0, seeded: false };
    }
    this.gridVersion = 0;      // растёт при любом изменении проходимости/тыкв

    this.coins = CONFIG.START_COINS;
    this.stolen = 0;
    this.theftsTotal = 0;       // всего краж (влияет на HP/жирных/выплёски)
    this.caterpillars = [];
    this.floats = [];
    this.particles = [];

    this.waveIndex = 0;         // текущая волна (0-based)
    this.waveActive = false;
    this.spawnQueue = [];       // [{ delay, fat }]
    this.waveTimer = 0;         // обратный отсчёт до старта волны
    this.waveBreak = 0;         // пауза между волнами
    this.totalKilled = 0;
    this.totalEscaped = 0;
    this.totalSold = 0;
    this.coinsEarned = 0;
    this.coinsSpent = 0;
    this.time = 0;

    this.shake = 0;
    this.shakeMax = CONFIG.SHAKE_TIME;
    this.status = 'playing';    // playing | win | lose
    this.loseReason = '';
    this.surgeQueue = 0;        // сколько «мгновенных» гусениц ещё вылезет из дупла
    this.spawnInterval = CONFIG.WAVES[0].spawnInterval; // текущий интервал спавна (уменьшается с кражами)
    this.dangerTiles = new Map(); // «c,r» → секунд осталось: тайлы, где недавно погибла гусеница (гусеницы их обходят)
    this._stuckTimer = 0;      // таймер «тупика» (поле пусто + нет монет)
    this._emptyTimer = 0;      // сколько секунд поле остаётся без тыкв (отсрочка после продажи последней)

    // Запасы бесплатных построек на старте
    this.freeScarecrows = CONFIG.START_SCARECROWS;
    this.freeTraps = CONFIG.START_TRAPS;

    // Выделение игрока
    this.selectedBuild = null;  // 'scarecrow' | 'trap' | 'pumpkin' | null
    this.selectedTile = { col: -1, row: -1 }; // выбранная постройка для улучшения

    this._initMap();
  }

  /** Расставляет тропу по краю поля, дерево и стартовые тыквы. */
  _initMap() {
    const W = CONFIG.COLS, H = CONFIG.ROWS;
    // Кольцевая обходная тропа по краю поля — гусеницы обходят поле сверху, снизу и по бокам.
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        if (Utils.isPerimeter(c, r)) this.grid[r * W + c].type = TILE.PERIMETER;
      }
    }
    for (const [c, r] of CONFIG.TREE_TILES) {
      this.grid[r * W + c].type = TILE.TREE;
    }
    // Стартовые тыквы: расставляем по заранее заданным «хорошим» позициям
    // внутри поля (сдвиг +1 из-за тропы по краю), чтобы поле выглядело обжитым.
    const preset = [
      [5, 3], [7, 4], [9, 3], [6, 6], [8, 7], [10, 5], [11, 7],
      [13, 3], [13, 8], [15, 5], [11, 2], [4, 6], [4, 9], [7, 9],
    ];
    let placed = 0;
    for (const [c, r] of preset) {
      if (placed >= CONFIG.START_PUMPKINS) break;
      const t = this.grid[r * W + c];
      if (t.type !== TILE.EMPTY) continue;
      t.type = TILE.PUMPKIN;
      t.variant = Utils.hash(c, r, 7);
      const stage = placed < CONFIG.START_RIPE ? STAGE.RIPE : CONFIG.PUMPKIN.startStage;
      t.seeded = stage > 0;
      t.stage = stage;
      t.grow = 0;
      placed++;
    }
    // Немного «порченых»/зелёных тыкв не ставим — все стартовые одного качества.
    this.gridVersion++;
  }

  tileAt(col, row) {
    if (!Utils.inBounds(col, row)) return null;
    return this.grid[row * CONFIG.COLS + col];
  }

  /** Количество тыкв на поле (включая те, что ещё на стадии seed). */
  countPumpkins() {
    let n = 0;
    for (const t of this.grid) if (t.type === TILE.PUMPKIN) n++;
    return n;
  }

  /**
   * Тыквы «в игре»: лежат на поле ИЛИ ещё несутся гусеницами (их можно отбить и уронить).
   * Именно по этой величине определяем «поле пусто» — иначе игра заканчивалась бы в момент,
   * когда последнюю тыкву только-только схватили, но ещё не донесли до дупла.
   */
  countPumpkinsInPlay() {
    let n = this.countPumpkins();
    for (const c of this.caterpillars) if (!c.dead && c.carrying) n++;
    return n;
  }

  countRipePumpkins() {
    let n = 0;
    for (const t of this.grid) if (t.type === TILE.PUMPKIN && t.stage === STAGE.RIPE) n++;
    return n;
  }

  countBuildings(type) {
    let n = 0;
    for (const t of this.grid) if (t.type === type) n++;
    return n;
  }

  aliveCount() {
    let n = 0;
    for (const c of this.caterpillars) if (!c.dead) n++;
    return n;
  }

  // -------------------------------------------------------------------------
  //  Спавн и волны
  // -------------------------------------------------------------------------

  get holePx() {
    const c = Utils.tileCenter(CONFIG.HOLE.col, CONFIG.HOLE.row);
    return { x: c.x - CONFIG.TILE * 0.18, y: c.y + CONFIG.TILE * 0.08 };
  }

  /** Готовит следующую волну (или запускает победу, если волн больше нет). */
  _beginWave() {
    if (this.waveIndex >= CONFIG.WAVES.length) { this.win(); return; }
    const w = CONFIG.WAVES[this.waveIndex];
    this.waveActive = true;
    this.waveBreak = 0;
    this.spawnQueue = [];
    let t = 0;
    // Интервал спавна волны, поджатый накопленным «разгоном» от краж (см. onCaterpillarEscaped).
    this.spawnInterval = Math.max(CONFIG.MAX_SPAWN_INTERVAL, w.spawnInterval - this.theftsTotal * CONFIG.SURGE_EXTRA * 0.08);
    for (let i = 0; i < w.count; i++) {
      this.spawnQueue.push({ delay: t, fat: false });
      t += this.spawnInterval;
    }
    // «Жирные» гусеницы волны выходят в середине/конце потока.
    for (let i = 0; i < (w.fat || 0); i++) {
      const at = Math.min(t, w.spawnInterval * (w.count - 1) * (0.45 + 0.2 * i));
      this.spawnQueue.push({ delay: at + 0.4 * i, fat: true });
    }
    this.spawnQueue.sort((a, b) => a.delay - b.delay);
    this.waveClock = 0;
    this.waveTotal = this.spawnQueue.length;
    this.waveSpawned = 0;
    Sound.play('wave');
    UI.toast('Волна ' + (this.waveIndex + 1) + ' из ' + CONFIG.WAVES.length + ' — ' +
      (w.count + (w.fat || 0)) + ' ' + Utils.plural(w.count + (w.fat || 0), 'гусеница', 'гусеницы', 'гусениц'), '#ffe9a8');
    UI.refreshHud();
  }

  _updateWaves(dt) {
    if (this.status !== 'playing') return;
    const w = CONFIG.WAVES[this.waveIndex];
    if (!this.waveActive) {
      // Пауза перед следующей волной.
      const delay = w ? w.startDelay : 10;
      this.waveTimer -= dt;
      if (this.waveTimer <= 0) this._beginWave();
      return;
    }

    // Активная волна: выдаём гусениц по таймеру.
    this.waveClock += dt;
    while (this.spawnQueue.length && this.spawnQueue[0].delay <= this.waveClock) {
      const item = this.spawnQueue.shift();
      this.spawnCaterpillar(item.fat);
      this.waveSpawned++;
    }
    // «Размножение»: мгновенный выплёск из дупла.
    if (this.surgeQueue > 0) {
      this.surgeTimer -= dt;
      if (this.surgeTimer <= 0) {
        this.surgeTimer = 0.16;
        this.surgeQueue--;
        this.spawnCaterpillar(false, true);
        this.surgeSpawned++;
      }
    }
    // Волна завершена, когда очередь пуста и все гусеницы мертвы.
    if (this.spawnQueue.length === 0 && this.surgeQueue <= 0 && this.aliveCount() === 0) {
      this.waveActive = false;
      this.waveIndex++;
      if (this.waveIndex >= CONFIG.WAVES.length) {
        this.win();
      } else {
        const nw = CONFIG.WAVES[this.waveIndex];
        this.waveTimer = nw.startDelay;
        Sound.play('upgrade');
        UI.toast('Волна отбита! Передышка ' + Math.round(nw.startDelay) + ' сек. Готовься.', '#b8f28a');
      }
    }
  }

  /** Создаёт гусеницу из дупла. */
  spawnCaterpillar(fat, isSurge) {
    if (this.status !== 'playing') return null;
    const w = CONFIG.WAVES[this.waveIndex] || CONFIG.WAVES[CONFIG.WAVES.length - 1];
    const hpMul = (w.hpMul || 1) * (1 + this.theftsTotal * 0.015);
    let hp = (CONFIG.CAT.baseHp + CONFIG.CAT.hpPerWave * this.waveIndex + this.theftsTotal * CONFIG.CAT.hpPerTheft) * hpMul;
    if (fat) hp *= CONFIG.CAT.fatHpMul;
    else hp *= 0.75; // обычная чуть слабее «базовой», жирная — сильно толще
    const speed = CONFIG.CAT.baseSpeed * (w.speedMul || 1);
    const hole = this.holePx;
    const cat = new Caterpillar({ hp, speed, fat, spawnX: hole.x, spawnY: hole.y });
    cat.pathVersion = -1;
    this.caterpillars.push(cat);
    cat.repathToPumpkin();
    // Часть гусениц идёт не напрямик, а в обход по краю поля (сверху или снизу)
    // и нападает на тыкву с неожиданной стороны.
    if (Math.random() < CONFIG.CAT.flankChance) cat.applyFlankRoute();

    // Порция пыли/листьев из дупла.
    for (let i = 0; i < (isSurge ? 5 : 3); i++) {
      this.particles.push(new Particle(hole.x + (Math.random() - 0.5) * 14, hole.y + (Math.random() - 0.5) * 10, {
        vx: 18 + Math.random() * 30, vy: (Math.random() - 0.5) * 30,
        life: 0.5, size: 2 + Math.random() * 2.5, gravity: 40,
        color: Math.random() < 0.5 ? 'rgba(90,65,35,0.8)' : 'rgba(220,120,30,0.8)',
      }));
    }
    Sound.play('spawn');

    if (this.aliveCount() > CONFIG.CATERPILLAR_LIMIT) {
      this.lose('Число гусениц превысило лимит (' + CONFIG.CATERPILLAR_LIMIT + '). Они захватили поле!');
    }
    return cat;
  }

  // -------------------------------------------------------------------------
  //  События гусениц
  // -------------------------------------------------------------------------

  /** Гусеница «захватывает» тыкву на тайле. Возвращает данные тыквы для переноски. */
  takePumpkin(col, row) {
    const t = this.tileAt(col, row);
    if (!t || t.type !== TILE.PUMPKIN) return null;
    const data = { stage: t.stage, grow: t.grow, variant: t.variant };
    t.type = TILE.EMPTY;
    t.stage = 0; t.grow = 0; t.seeded = false; t.variant = 0;
    this.gridVersion++;
    // Сразу пересчитываем цели у остальных гусениц, которые шли к этой тыкве.
    for (const c of this.caterpillars) {
      if (c.dead) continue;
      if (c.mode === 'seek' && c.targetCol === col && c.targetRow === row) c.repathToPumpkin();
    }
    return data;
  }

  onPumpkinGrabbed(cat) {
    Sound.play('steal');
    const fx = CONFIG.TILE * 0.5;
    this.floats.push(new FloatingText(cat.x + fx, cat.y - 26, 'Тыква украдена!', '#ff6b5a', { size: 16, life: 1.0 }));
    this.addShake(0.14);
    for (let i = 0; i < 4; i++) {
      this.particles.push(new Particle(cat.x, cat.y, {
        vx: (Math.random() - 0.5) * 60, vy: -30 - Math.random() * 40,
        life: 0.5, size: 2 + Math.random() * 2, gravity: 200, color: 'rgba(230,130,40,0.9)',
      }));
    }
  }

  onCaterpillarDamaged(cat, amount) {
    Sound.play('hit');
    if (amount >= 6) {
      this.floats.push(new FloatingText(cat.x + (Math.random() - 0.5) * 10, cat.y - 16, '-' + Math.round(amount), '#ffe066', { size: 13, vy: -28, life: 0.7 }));
    }
    for (let i = 0; i < 2; i++) {
      this.particles.push(new Particle(cat.x, cat.y, {
        vx: (Math.random() - 0.5) * 50, vy: -20 - Math.random() * 30,
        life: 0.35, size: 2, gravity: 160, color: 'rgba(150,220,90,0.9)',
      }));
    }
  }

  onCaterpillarDied(cat, source) {
    this.totalKilled++;
    // Запоминаем место гибели как опасное (там, скорее всего, капкан) — остальные
    // гусеницы обходят его стороной, пока не истечёт «память о опасности».
    const dkey = cat.col + ',' + cat.row;
    this.dangerTiles.set(dkey, CONFIG.CAT.dangerMemory);
    // Соседки в радиусе witnessRadius (по Чебышёву, т.е. «в радиусе 1 клетки» — 8 соседей)
    // видят гибель и выбирают ДРУГУЮ тыкву, а не ползут туда же следом.
    const wrad = CONFIG.CAT.witnessRadius;
    for (const other of this.caterpillars) {
      if (other === cat || other.dead) continue;
      const d = Math.max(Math.abs(other.col - cat.col), Math.abs(other.row - cat.row));
      if (d <= wrad) other.witnessDeath(cat);
    }
    Sound.play('die');
    for (let i = 0; i < 8; i++) {
      this.particles.push(new Particle(cat.x, cat.y, {
        vx: (Math.random() - 0.5) * 110, vy: -40 - Math.random() * 70,
        life: 0.55 + Math.random() * 0.25, size: 2.5 + Math.random() * 2.5, gravity: 260,
        color: i % 3 === 0 ? 'rgba(210,230,120,0.9)' : 'rgba(80,170,60,0.9)',
      }));
    }
    this.floats.push(new FloatingText(cat.x, cat.y - 12, source === 'trap' ? 'Капкан!' : '×', '#d9f7a0', { size: 15, life: 0.7 }));
  }

  /** Гусеница сбежала в дупло с пустыми лапами (например, её выгнали пугала) — кражи не засчитывается. */
  onCaterpillarFled(cat) {
    this.totalFled = (this.totalFled || 0) + 1;
    const hole = Utils.tileCenter(CONFIG.HOLE.col, CONFIG.HOLE.row);
    this.floats.push(new FloatingText(hole.x, hole.y - 30, 'Сбежала!', '#bfe4ff', { size: 15, life: 1.0, vy: -26 }));
  }

  /** Гусеница утащила тыкву в дупло — главное событие игры. */
  onCaterpillarEscaped(cat) {
    this.stolen++;
    this.theftsTotal++;
    this.totalEscaped++;
    Sound.play('steal');
    const hole = Utils.tileCenter(CONFIG.HOLE.col, CONFIG.HOLE.row);
    this.floats.push(new FloatingText(hole.x, hole.y - 40, '+1 украдено', '#ff7b5c', { size: 22, life: 1.4, vy: -30 }));
    this.addShake(0.25);

    // Эффект размножения: каждая K-я кража даёт мгновенный выплёск...
    if (this.theftsTotal % CONFIG.THIEVES_FOR_SURGE === 0) {
      this.surgeQueue += CONFIG.SURGE_EXTRA;
      this.surgeTimer = 0.25;
      this.surgeSpawned = 0;
      this.floats.push(new FloatingText(hole.x, hole.y - 66, 'Размножение! +' + CONFIG.SURGE_EXTRA + ' гусеницы', '#ffb347', { size: 17, life: 1.8, vy: -22 }));
      UI.toast('Гусеницы размножились! Из дупла вылезло ещё ' + CONFIG.SURGE_EXTRA + '!', '#ffb347');
    }
    // ...а каждая кража навсегда ускоряет будущий спавн: к каждому следующему спавну добавляется
    // SURGE_EXTRA гусениц (эффект накопительный — поток растёт с каждой кражей).
    const curW = CONFIG.WAVES[this.waveIndex];
    const baseInterval = curW ? curW.spawnInterval : 2;
    const newInterval = Math.max(CONFIG.MAX_SPAWN_INTERVAL, this.spawnInterval - CONFIG.SURGE_EXTRA * 0.08);
    if (newInterval < this.spawnInterval - 1e-6) {
      this.spawnInterval = newInterval;
      // Пересжимаем ещё не вышедших гусениц текущей волны, чтобы поток реально стал плотнее.
      let t = 0;
      for (const item of this.spawnQueue) { item.delay = Math.min(item.delay, this.waveClock + t); t += this.spawnInterval; }
      this.floats.push(new FloatingText(hole.x, hole.y - 88, 'Поток ускорился: −' + Math.round((baseInterval - newInterval) * 100) / 100 + ' с к спавну', '#ffd54a', { size: 14, life: 1.6, vy: -18 }));
    }

    if (this.stolen >= CONFIG.THIEF_LIMIT) {
      this.lose('Гусеницы украли ' + this.stolen + ' тыкв из ' + CONFIG.THIEF_LIMIT + ' — поле разорено!');
      return;
    }
    // Другие гусеницы, несшие тыквы, уже идут к дуплу; их маршрут не меняется.
    // Если украдена последняя тыква — поле пусто → поражение (если только не все гусеницы уже мертвы).
    if (this.countPumpkinsInPlay() === 0) {
      this.lose('Все тыквы украдены — защищать больше нечего!');
      return;
    }
    this.checkLoseConditions();
  }

  /** Проверка поражений, не связанных напрямую с кражей. */
  checkLoseConditions() {
    if (this.status !== 'playing') return;
    // Ни одной тыквы/семечка (с учётом тех, что ещё несут гусеницы).
    // Даём короткую отсрочку (EMPTY_FIELD_GRACE), чтобы игрок успел посадить новую тыкву
    // после продажи последней; если поле так и осталось пустым — поражение.
    // (Мгновенное поражение при краже последней тыквы происходит в onCaterpillarEscaped.)
    if (this.countPumpkinsInPlay() === 0) {
      this._emptyTimer += CONFIG.FIXED_DT;
      if (this._emptyTimer >= CONFIG.EMPTY_FIELD_GRACE) {
        this.lose('На поле не осталось ни одной тыквы — защищать больше нечего!');
        return;
      }
    } else {
      this._emptyTimer = 0;
    }
    if (this.aliveCount() > CONFIG.CATERPILLAR_LIMIT) {
      this.lose('Число гусениц превысило лимит (' + CONFIG.CATERPILLAR_LIMIT + ')!');
      return;
    }
  }

  // -------------------------------------------------------------------------
  //  Постройки и экономика
  // -------------------------------------------------------------------------

  /** Сколько будет стоить постройка kind прямо сейчас (с учётом бесплатных запасов). */
  priceOf(kind) {
    if (kind === 'scarecrow' && this.freeScarecrows > 0) return 0;
    if (kind === 'trap' && this.freeTraps > 0) return 0;
    return buildCost(kind);
  }

  /** Можно ли поставить kind в (col,row). Возвращает { ok, reason, free }. */
  canPlace(kind, col, row) {
    if (!Utils.inBounds(col, row)) return { ok: false, reason: 'Вне поля' };
    const t = this.tileAt(col, row);
    if (!t) return { ok: false, reason: 'Вне поля' };
    if (t.type === TILE.TREE) return { ok: false, reason: 'Здесь дерево' };
    if (t.type === TILE.PERIMETER) return { ok: false, reason: 'Здесь обходная тропа гусениц по краю поля — ставить нельзя' };

    // Для тыквы можно сажать как на пустой тайл, так и «пересаживать» (пустой после продажи).
    if (kind === 'pumpkin') {
      if (t.type !== TILE.EMPTY) {
        if (t.type === TILE.PUMPKIN) return { ok: false, reason: 'Здесь уже растёт тыква' };
        if (t.type === TILE.SCARECROW || t.type === TILE.TRAP) return { ok: false, reason: 'Тайл занят постройкой' };
      }
    } else {
      if (t.type !== TILE.EMPTY) {
        if (t.type === TILE.PUMPKIN) return { ok: false, reason: 'Сначала продайте или снесите тыкву' };
        return { ok: false, reason: 'Тайл уже занят' };
      }
    }

    // Защита (пугало/ловушка) нельзя ставить вплотную к дереву/дуплу: у гусениц должна оставаться
    // безопасная зона выхода из дупла, а не «капкан на пороге».
    if ((kind === 'scarecrow' || kind === 'trap') && !canPlaceDefenseHere(col, row)) {
      const minDist = kind === 'scarecrow' ? CONFIG.SCARECROW.minDistFromTree : CONFIG.TRAP.minDistFromTree;
      return { ok: false, reason: 'Слишком близко к дереву (нужно не ближе ' + minDist + ' тайлов)' };
    }

    // Защита разрешена ставить только на выделенных слотах (ограниченное число позиций,
    // чтобы гусеницы всегда могли найти путь к тыквам мимо них).
    if (kind === 'scarecrow' || kind === 'trap') {
      const isSlot = CONFIG.DEFENSE_SLOTS.some(slot => slot[0] === col && slot[1] === row);
      if (!isSlot) {
        return { ok: false, reason: 'Здесь нельзя ставить защиту — это не слот' };
      }
      // Проверка, что слот не занят
      const slotTile = this.tileAt(col, row);
      if (slotTile.type === TILE.SCARECROW || slotTile.type === TILE.TRAP) {
        return { ok: false, reason: 'Слот уже занят защитой' };
      }
      // Ограничение на общее число защиты на слотах
      let defenseCount = 0;
      for (const [sc, sr] of CONFIG.DEFENSE_SLOTS) {
        const t = this.tileAt(sc, sr);
        if (t.type === TILE.SCARECROW || t.type === TILE.TRAP) defenseCount++;
      }
      if (defenseCount >= CONFIG.DEFENSE_SLOT_COUNT) {
        return { ok: false, reason: 'Все слоты обороны заняты (максимум ' + CONFIG.DEFENSE_SLOT_COUNT + ')' };
      }
    }

    // Ограничение на число пугал — «стена из пугал» не должна быть выгодной стратегией.
    if (kind === 'scarecrow' && this.countBuildings(TILE.SCARECROW) >= CONFIG.SCARECROW_CAP) {
      return { ok: false, reason: 'Достигнут лимит пугал на поле (' + CONFIG.SCARECROW_CAP + ')' };
    }

    // Цена
    const free = (kind === 'scarecrow' && this.freeScarecrows > 0) || (kind === 'trap' && this.freeTraps > 0);
    const price = this.priceOf(kind);
    if (this.coins < price) return { ok: false, reason: 'Не хватает монет (нужно ' + price + ')' };

    // Главное правило: нельзя отрезать все тыквы от дупла.
    const newType = kind === 'pumpkin' ? TILE.PUMPKIN : (kind === 'scarecrow' ? TILE.SCARECROW : TILE.TRAP);
    const sim = checkPumpkinReachabilityAfterPlacing(col, row, newType);
    if (!sim.ok) return { ok: false, reason: sim.reason };

    // Безопасные маршруты: в начале игры (первые SCARECROW_SAFE_WAVES волн) к тыквам должно
    // вести минимум SCARECROW_MIN_ROUTES независимых путей из дупла; позже — хотя бы один
    // (его наличие гарантирует проверка достижимости выше).
    const minRoutes = this.waveIndex < CONFIG.SCARECROW_SAFE_WAVES ? CONFIG.SCARECROW_MIN_ROUTES : 1;
    if (minRoutes > 1) {
      const sr = checkSafeRoutesAfterPlacing(col, row, newType, minRoutes, false);
      if (!sr.ok) return { ok: false, reason: sr.reason };
    }

    return { ok: true, reason: null, price, free };
  }

  /** Ставит постройку/сажает тыкву. Возвращает true при успехе. */
  place(kind, col, row) {
    const chk = this.canPlace(kind, col, row);
    if (!chk.ok) { UI.toast(chk.reason, '#ff8a80'); Sound.play('error'); return false; }
    const t = this.tileAt(col, row);
    this.coins -= chk.price;
    this.coinsSpent += chk.price;

    if (kind === 'scarecrow') {
      if (chk.free) this.freeScarecrows--;
      t.type = TILE.SCARECROW;
      t.level = 1;
      t.radius = CONFIG.SCARECROW.levels[0].radius;
      t.period = CONFIG.SCARECROW.levels[0].period;
      t.damage = 0; // пугало не наносит урона
      t.timer = 0.6; // первый «пук» чуть раньше
      t.anim = 0;
      t.variant = Utils.hash(col, row, 3);
      Sound.play('buy');
    } else if (kind === 'trap') {
      if (chk.free) this.freeTraps--;
      t.type = TILE.TRAP;
      t.level = 1;
      t.damage = CONFIG.TRAP.levels[0].damage;
      t.capacity = CONFIG.TRAP.levels[0].capacity;
      t.charges = t.capacity;
      t.reload = CONFIG.TRAP.levels[0].reload;
      t.reloadTimer = 0;
      t.anim = 0;
      Sound.play('buy');
    } else if (kind === 'pumpkin') {
      t.type = TILE.PUMPKIN;
      t.stage = STAGE.SEED;
      t.grow = 0;
      t.seeded = true;
      t.variant = Utils.hash(col, row, 11);
      Sound.play('plant');
    }
    this.gridVersion++;
    this.onGridChanged();
    return true;
  }

  /** Продаёт спелую тыкву (только стадия RIPE). Возвращает награду или 0. */
  sellPumpkin(col, row) {
    const t = this.tileAt(col, row);
    if (!t || t.type !== TILE.PUMPKIN) return 0;
    if (t.stage !== STAGE.RIPE) return 0;
    const price = CONFIG.PUMPKIN.sellPrices[STAGE.RIPE];
    t.type = TILE.EMPTY; t.stage = 0; t.grow = 0; t.seeded = false;
    this.coins += price;
    this.coinsEarned += price;
    this.totalSold++;
    this.gridVersion++;
    const c = Utils.tileCenter(col, row);
    this.floats.push(new FloatingText(c.x, c.y - 18, '+' + price + ' монет', '#ffd54a', { size: 17, life: 0.9 }));
    Sound.play('sell');
    this.onGridChanged();
    return price;
  }

  /** Продаёт все спелые тыквы. Возвращает { count, coins }. */
  sellAllRipe() {
    let count = 0, coins = 0;
    for (let r = 0; r < CONFIG.ROWS; r++) {
      for (let c = 0; c < CONFIG.COLS; c++) {
        const t = this.grid[r * CONFIG.COLS + c];
        if (t.type === TILE.PUMPKIN && t.stage === STAGE.RIPE) {
          coins += this.sellPumpkin(c, r);
          count++;
        }
      }
    }
    return { count, coins };
  }

  /** Уровень/стоимость улучшения постройки в тайле. */
  getUpgradeInfo(col, row) {
    const t = this.tileAt(col, row);
    if (!t) return null;
    if (t.type === TILE.SCARECROW) {
      if (t.level >= CONFIG.SCARECROW.maxLevel) return { max: true, type: t.type, level: t.level, cost: 0 };
      return { max: false, type: t.type, level: t.level, cost: CONFIG.SCARECROW.levels[t.level].cost };
    }
    if (t.type === TILE.TRAP) {
      if (t.level >= CONFIG.TRAP.maxLevel) return { max: true, type: t.type, level: t.level, cost: 0 };
      return { max: false, type: t.type, level: t.level, cost: CONFIG.TRAP.levels[t.level].cost };
    }
    return null;
  }

  /** Улучшает постройку в тайле. */
  upgradeAt(col, row) {
    const info = this.getUpgradeInfo(col, row);
    if (!info || info.max) { Sound.play('error'); return false; }
    if (this.coins < info.cost) { UI.toast('Не хватает монет для улучшения', '#ff8a80'); Sound.play('error'); return false; }
    const t = this.tileAt(col, row);
    this.coins -= info.cost; this.coinsSpent += info.cost;
    t.level++;
    if (t.type === TILE.SCARECROW) {
      const L = CONFIG.SCARECROW.levels[t.level - 1];
      t.radius = L.radius; t.period = L.period; // без урона — только шире/чаще пугает
    } else if (t.type === TILE.TRAP) {
      const L = CONFIG.TRAP.levels[t.level - 1];
      const oldCap = t.capacity;
      t.damage = L.damage; t.capacity = L.capacity; t.reload = L.reload;
      // При улучшении ёмкости сразу добавляем недостающие заряды.
      t.charges = Math.min(t.capacity, t.charges + (t.capacity - oldCap));
      if (t.charges > 0) t.reloadTimer = 0;
      t.anim = 0.3;
    }
    Sound.play('upgrade');
    const c = Utils.tileCenter(col, row);
    this.floats.push(new FloatingText(c.x, c.y - 22, 'Ур. ' + t.level, '#9be7ff', { size: 16, life: 0.9 }));
    this.gridVersion++;
    this.onGridChanged();
    return true;
  }

  /** Перезаряжает капкан в тайле за монеты. */
  reloadTrap(col, row) {
    const t = this.tileAt(col, row);
    if (!t || t.type !== TILE.TRAP) return false;
    if (t.charges >= t.capacity && t.reloadTimer <= 0) { UI.toast('Капкан уже заряжен', '#ffd54a'); return false; }
    if (this.coins < CONFIG.TRAP.reloadCost) { UI.toast('Не хватает монет на перезарядку', '#ff8a80'); Sound.play('error'); return false; }
    this.coins -= CONFIG.TRAP.reloadCost; this.coinsSpent += CONFIG.TRAP.reloadCost;
    t.charges = t.capacity;
    t.reloadTimer = 0;
    Sound.play('buy');
    const c = Utils.tileCenter(col, row);
    this.floats.push(new FloatingText(c.x, c.y - 20, 'Заряжен!', '#9be7ff', { size: 15, life: 0.8 }));
    return true;
  }

  /** Убирает постройку (пугало/ловушку) с возвратом 50% вложенного. */
  demolishAt(col, row) {
    const t = this.tileAt(col, row);
    if (!t) return false;
    let refund = 0;
    if (t.type === TILE.SCARECROW) {
      refund = Math.floor(CONFIG.SCARECROW.cost * 0.5);
      for (let i = 1; i < t.level; i++) refund += Math.floor(CONFIG.SCARECROW.levels[i].cost * 0.5);
      t.type = TILE.EMPTY; t.level = 0; t.radius = 0; t.damage = 0;
    } else if (t.type === TILE.TRAP) {
      refund = Math.floor(CONFIG.TRAP.cost * 0.5);
      for (let i = 1; i < t.level; i++) refund += Math.floor(CONFIG.TRAP.levels[i].cost * 0.5);
      t.type = TILE.EMPTY; t.level = 0; t.damage = 0; t.charges = 0; t.capacity = 0;
    } else return false;
    this.coins += refund;
    this.gridVersion++;
    const c = Utils.tileCenter(col, row);
    this.floats.push(new FloatingText(c.x, c.y - 18, '+' + refund + ' монет', '#ffd54a', { size: 15, life: 0.9 }));
    Sound.play('sell');
    this.onGridChanged();
    return true;
  }

  /** Карта изменилась: пересчитать пути/цели гусеницам (не каждый кадр — только по событию). */
  onGridChanged() {
    for (const c of this.caterpillars) {
      if (!c.dead) c.revalidatePath();
    }
    // Если игрок продал/снёс все тыквы, а гусеницы живы — проверяем условие «поле пусто»
    // имеет смысл только после того, как гусеницы не могут дойти до цели; не роняем игру мгновенно,
    // если игрок сам продал весь урожай: даём шанс посадить новую тыкву.
    UI.refreshHud();
  }

  /** Публичный «прокид» для гусеницы, оказавшейся внутри постройки (из 03_entities / 07_main). */
  ejectFromTile(cat, col, row) { return this._ejectFromTile(cat, col, row); }

  /**
   * Множество «c,r» тайлов, которые сейчас опасны (там недавно уничтожили гусеницу).
   * Используется поиском пути: гусеницы стараются обходить такие места.
   */
  dangerSet() {
    if (!this.dangerTiles || this.dangerTiles.size === 0) return null;
    return new Set(this.dangerTiles.keys());
  }

  /**
   * Ключи «c,r» тыкв, на которые уже нацелены другие гусеницы (seek/grab).
   * Нужно, чтобы свежие гусеницы выбирали свободную тыкву и не шли «гуськом»
   * в одну ловушку за одной и той же целью. excludeCat исключает саму гусеницу.
   */
  claimedPumpkinKeys(excludeCat) {
    const s = new Set();
    for (const c of this.caterpillars) {
      if (c === excludeCat || c.dead || c.carrying) continue;
      if ((c.mode === 'seek' || c.mode === 'grab') && c.targetCol >= 0 && c.targetRow >= 0) {
        s.add(c.targetCol + ',' + c.targetRow);
      }
    }
    return s;
  }

  /** Тыква падает с убитой/испуганной гусеницы. Ищет ближайший свободный тайл. */
  dropPumpkinNear(x, y, data, preferCol, preferRow) {
    const col = Utils.clamp(Math.floor(x / CONFIG.TILE), 0, CONFIG.COLS - 1);
    const row = Utils.clamp(Math.floor(y / CONFIG.TILE), 0, CONFIG.ROWS - 1);
    const candidates = [[col, row]];
    for (let rad = 1; rad <= 5 && candidates.length <= 1 + rad * 8; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
          candidates.push([col + dc, row + dr]);
        }
      }
    }
    for (const [c, r] of candidates) {
      if (!Utils.inBounds(c, r)) continue;
      const t = this.tileAt(c, r);
      if (t.type !== TILE.EMPTY) continue;
      // Тайл должен быть достижим из дупла (иначе тыква «за стеной» нарушит правило).
      const sim = checkPumpkinReachabilityAfterPlacing(c, r, TILE.PUMPKIN);
      if (!sim.ok) continue;
      t.type = TILE.PUMPKIN;
      t.stage = data.stage;
      t.grow = data.grow;
      t.seeded = data.stage > 0;
      t.variant = data.variant;
      this.gridVersion++;
      this.onGridChanged();
      const p = Utils.tileCenter(c, r);
      this.floats.push(new FloatingText(p.x, p.y - 16, 'Тыква упала!', '#ffd54a', { size: 14, life: 0.9 }));
      return true;
    }
    // Если места нет — тыква потеряна (крайне редкий случай: всё застроено).
    return false;
  }

  addParticle(x, y, opts) {
    this.particles.push(new Particle(x, y, opts));
  }
  addFloat(x, y, text, color, opts) {
    this.floats.push(new FloatingText(x, y, text, color, opts));
  }
  addShake(time) {
    this.shake = Math.max(this.shake, time);
  }

  win() {
    if (this.status !== 'playing') return;
    this.status = 'win';
    this.waveActive = false;
    Sound.play('win');
    UI.showEnd(true);
  }
  lose(reason) {
    if (this.status !== 'playing') return;
    this.status = 'lose';
    this.loseReason = reason;
    this.waveActive = false;
    Sound.play('lose');
    UI.showEnd(false);
  }

  // -------------------------------------------------------------------------
  //  Главный шаг симуляции
  // -------------------------------------------------------------------------
  update(dt) {
    this.time += dt;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt);

    // Всплывающие тексты и частицы живут и после конца игры (догорают красиво).
    for (let i = this.floats.length - 1; i >= 0; i--) {
      this.floats[i].update(dt);
      if (this.floats[i].dead) this.floats.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      this.particles[i].update(dt);
      if (this.particles[i].dead) this.particles.splice(i, 1);
    }

    if (this.status !== 'playing') return;

    // Таймер «опасных» тайлов (места гибели гусениц): тает и очищается.
    if (this.dangerTiles && this.dangerTiles.size) {
      for (const [k, v] of this.dangerTiles) {
        const nv = v - dt;
        if (nv <= 0) this.dangerTiles.delete(k);
        else this.dangerTiles.set(k, nv);
      }
    }

    // Тыквы растут.
    this._updatePumpkins(dt);
    // Волны/спавн.
    this._updateWaves(dt);
    if (this.status !== 'playing') return;

    // Аура страха: пугала замедляют гусениц и запрещают брать тыквы.
    this._applyFearAuras();

    // Обновляем пугал (атака по площади) и капканы (срабатывание).
    this._updateScarecrows(dt);
    if (this.status !== 'playing') return;
    this._updateTraps(dt);
    if (this.status !== 'playing') return;

    // Гусеницы.
    for (const c of this.caterpillars) {
      if (!c.dead) c.update(dt);
    }

    // Чистим мёртвых/сбежавших (одним проходом).
    let dirty = false;
    for (let i = this.caterpillars.length - 1; i >= 0; i--) {
      if (this.caterpillars[i].dead) { this.caterpillars.splice(i, 1); dirty = true; }
    }
    if (dirty) UI.refreshHud();

    // Победа/поражение по состоянию поля.
    if (this.status === 'playing') this.checkLoseConditions();

    // Страховка «тупика»: игрок не может себе ничего позволить, а поле пустое (тыкв нет).
    // Срабатывает не мгновенно, а после _stuckTime секунд, чтобы дать шанс продать/собрать урожай.
    if (this.status === 'playing') this._checkDeadEnd(dt);
  }

  /** Поражение, если игроку нечем защищаться и нечего продавать (поле пустое, монет нет). */
  _checkDeadEnd(dt) {
    const pk = this.countPumpkinsInPlay();
    if (pk > 0) { this._stuckTimer = 0; return; }
    // «Поле пустое» = нет тыкв; если игрок может позволить себе хоть семечко или у него есть
    // постройки, способные убивать, — это ещё не тупик.
    const canAffordSeed = this.coins >= CONFIG.PUMPKIN.plantCost;
    // Обороной, способной УБИТЬ гусеницу, являются только ловушки-капканы (пугала лишь отпугивают).
    const hasDefense = this.countBuildings(TILE.TRAP) > 0;
    const hasFreeStock = this.freeScarecrows > 0 || this.freeTraps > 0;
    if (canAffordSeed || (hasDefense && this.coins >= CONFIG.TRAP.reloadCost) || hasFreeStock) {
      this._stuckTimer = 0;
      return;
    }
    this._stuckTimer = (this._stuckTimer || 0) + dt;
    if (this._stuckTimer >= 8) {
      this.lose('Поле пусто, а монет не хватает даже на семечко — тыквы защищать нечем.');
    }
  }

  _updatePumpkins(dt) {
    const W = CONFIG.COLS;
    const times = CONFIG.PUMPKIN.growTimes;
    for (let i = 0; i < this.grid.length; i++) {
      const t = this.grid[i];
      if (t.type !== TILE.PUMPKIN) continue;
      if (t.stage >= STAGE.RIPE) continue;
      t.grow += dt;
      const need = times[t.stage] || 1;
      while (t.stage < STAGE.RIPE && t.grow >= times[t.stage]) {
        t.grow -= times[t.stage];
        t.stage++;
        t.seeded = true;
        if (t.stage === STAGE.RIPE) {
          const c = i % W, r = (i / W) | 0;
          const p = Utils.tileCenter(c, r);
          this.floats.push(new FloatingText(p.x, p.y - 16, 'Спелая!', '#b8f28a', { size: 14, life: 0.9, vy: -26 }));
          Sound.play('grow');
        }
      }
      if (t.stage >= STAGE.RIPE) t.grow = 0;
    }
  }

  /** Помечает гусениц, находящихся в ауре пугал (inFear = true, slowMul = slowMul). */
  _applyFearAuras() {
    for (const c of this.caterpillars) {
      if (c.dead) continue;
      c.inFear = false;
      c.slowMul = 1;
    }
    const W = CONFIG.COLS;
    const ts = CONFIG.TILE;
    for (let i = 0; i < this.grid.length; i++) {
      const t = this.grid[i];
      if (t.type !== TILE.SCARECROW) continue;
      const scx = (i % W + 0.5) * ts, scy = ((i / W | 0) + 0.5) * ts;
      const R = t.radius * ts;
      for (const c of this.caterpillars) {
        if (c.dead) continue;
        if (Utils.dist(c.x, c.y, scx, scy) <= R) {
          c.inFear = true;
          c.slowMul = Math.min(c.slowMul, CONFIG.CAT.slowMul);
        }
      }
    }
  }

  _updateScarecrows(dt) {
    const W = CONFIG.COLS;
    const ts = CONFIG.TILE;
    for (let i = 0; i < this.grid.length; i++) {
      const t = this.grid[i];
      if (t.type !== TILE.SCARECROW) continue;
      if (t.anim > 0) t.anim -= dt;
      t.timer -= dt;
      if (t.timer > 0) continue;
      t.timer = t.period;
      const scx = (i % W + 0.5) * ts, scy = ((i / W | 0) + 0.5) * ts;
      const R = t.radius * ts;
      // «Пугание» по площади: всех гусениц в радиусе просто отпугиваем (без урона).
      let hitAny = false;
      for (const c of this.caterpillars) {
        if (c.dead) continue;
        if (Utils.dist(c.x, c.y, scx, scy) <= R + c.bodyR * 0.5) {
          c.scare(CONFIG.SCARECROW.fleeTime);
          hitAny = true;
        }
      }
      if (hitAny) {
        t.anim = 0.35;
        Sound.play('hit');
        // Кольцо «пугания».
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * CONFIG.TAU;
          this.particles.push(new Particle(scx + Math.cos(a) * R * 0.3, scy + Math.sin(a) * R * 0.3, {
            vx: Math.cos(a) * R * 0.9, vy: Math.sin(a) * R * 0.9,
            life: 0.35, size: 2.5, gravity: 0, color: 'rgba(255,225,120,0.85)',
          }));
        }
      }
    }
  }

  _updateTraps(dt) {
    const W = CONFIG.COLS;
    const ts = CONFIG.TILE;
    for (let i = 0; i < this.grid.length; i++) {
      const t = this.grid[i];
      if (t.type !== TILE.TRAP) continue;
      if (t.anim > 0) t.anim -= dt;
      // Капкан срабатывает автоматически при наступании гусеницы на тайл (или касании).
      if (t.charges <= 0) {
        // Нет зарядов — перезаряжается сам по таймеру.
        if (t.reloadTimer > 0) {
          t.reloadTimer -= dt;
          if (t.reloadTimer <= 0) { t.charges = 1; t.reloadTimer = 0; }
        }
        continue;
      }
      const tcx = (i % W + 0.5) * ts, tcy = ((i / W | 0) + 0.5) * ts;
      const half = ts * 0.5;
      for (const c of this.caterpillars) {
        if (c.dead) continue;
        // Наступила: центр гусеницы в пределах тайла (с небольшим допуском).
        // Исключение: гусеница в собственном тайле ловушки после срабатывания не
        // «дожимает» остальные заряды — она уже вытолкнута (`_ejectFromTile`) и уходит.
        if (Math.abs(c.x - tcx) <= half + 4 && Math.abs(c.y - tcy) <= half + 4) {
          // Срабатывание!
          t.charges--;
          t.anim = 0.45;
          const dmg = t.damage;
          c.stunFor(CONFIG.TRAP.stunTime);
          Sound.play('trap');
          this.addShake(0.12);
          for (let k = 0; k < 8; k++) {
            this.particles.push(new Particle(tcx, tcy, {
              vx: (Math.random() - 0.5) * 180, vy: -30 - Math.random() * 120,
              life: 0.5, size: 2 + Math.random() * 3, gravity: 280, shape: 'square',
              color: Math.random() < 0.5 ? 'rgba(220,220,230,0.9)' : 'rgba(160,120,70,0.9)',
            }));
          }
          c.damage(dmg, 'trap');
          if (t.charges <= 0) t.reloadTimer = t.reload;
          // После срабатывания тайл остаётся непроходимым (капкан на нём), так что гусеница
          // «перепрыгнула» на тайл: если она жива — надо вытолкнуть её из ловушки,
          // иначе она застрянет внутри непроходимого тайла. Сдвигаем на ближайший проходимый сосед.
          if (!c.dead) this._ejectFromTile(c, i % W, (i / W | 0));
          break; // один капкан — одна цель за срабатывание
        }
      }
    }
  }

  /** Выталкивает гусеницу из непроходимого тайла (ловушки) на ближайший проходимый сосед. */
  /**
   * Выталкивает гусеницу из непроходимого тайла («прокопка» сквозь постройки):
   * если гусеница оказалась внутри пугала/ловушки — переставляет её на ближайший
   * проходимый соседний тайл (в т.ч. на тайл тыквы, если он рядом). Пугало остаётся
   * непроходимым, но гусеница не застревает.
   */
  _ejectFromTile(cat, col, row) {
    // Если гусеница и так на проходимом тайле — ничего не делаем.
    const cur = this.tileAt(cat.col, cat.row);
    if (cur && (cur.type === TILE.EMPTY || cur.type === TILE.PUMPKIN || cur.type === TILE.PERIMETER)) return;
    // Ищем ближайший проходимый тайл вокруг (по возрастанию расстояния от центра тайла постройки).
    let best = null, bestD = Infinity;
    for (let rad = 1; rad <= 3 && !best; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== rad) continue;
          const nc = col + dc, nr = row + dr;
          if (!Utils.inBounds(nc, nr)) continue;
          const t = this.tileAt(nc, nr);
          if (t.type !== TILE.EMPTY && t.type !== TILE.PUMPKIN && t.type !== TILE.PERIMETER) continue;
          const p = Utils.tileCenter(nc, nr);
          const d = Utils.dist(p.x, p.y, cat.x, cat.y);
          if (d < bestD) { bestD = d; best = { x: p.x, y: p.y, c: nc, r: nr }; }
        }
      }
    }
    if (best) {
      cat.x = best.x; cat.y = best.y;
      for (const s of cat.segments) { s.x = best.x; s.y = best.y; }
      // Пересчёт пути из новой позиции.
      cat.pathVersion = -1;
      cat.repathTimer = 0;
    }
  }

}
