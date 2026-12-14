// ============================================================================
//  02_core.js — КОНФИГ, БАЛАНС, УТИЛИТЫ, ПОИСК ПУТИ (BFS)
// ============================================================================

/** Вся числовая «настройка» игры в одном месте. Меняй здесь — меняется баланс. */
const CONFIG = {
  // ---- Сетка и отрисовка ---------------------------------------------------
  COLS: 16,
  ROWS: 10,
  TILE: 64,              // логический размер тайла (px); canvas масштабируется целиком
  FIXED_DT: 1 / 60,      // шаг симуляции
  MAX_STEPS_PER_FRAME: 8, // максимум «догоняющих» шагов за кадр (защита от спирали смерти)
  TAU: Math.PI * 2,

  // Тайлы дерева: слева-сверху, 2 ряда по 2 тайла (2×2). Непроходимы, из них спавн.
  TREE_TILES: [[0, 0], [1, 0], [0, 1], [1, 1]],
  HOLE: { col: 1, row: 1 }, // дупло — на углу дерева, ближе к полю

  // ---- Старт партии --------------------------------------------------------
  START_COINS: 70,
  START_SCARECROWS: 1,   // запас пугал: первую оборону ставишь бесплатно
  START_TRAPS: 1,        // ...и один капкан
  START_PUMPKINS: 7,
  START_RIPE: 2,         // пара стартовых тыкв уже спелые — есть на что жить

  // ---- Лимиты и условия поражения -----------------------------------------
  THIEF_LIMIT: 10,       // украдено N тыкв → поражение
  CATERPILLAR_LIMIT: 60, // живых гусениц больше лимита → поражение
  THIEVES_FOR_FAT: 3,    // после скольких краж появляются «жирные» гусеницы
  THIEVES_FOR_SURGE: 2,  // каждая K-я кража → мгновенный «выплёск» гусениц (размножение)
  SURGE_EXTRA: 2,        // ...и +столько гусениц к каждому следующему спавну (эффект накопительный)
  MAX_SPAWN_INTERVAL: 0.28,

  // ---- Тыквы --------------------------------------------------------------
  PUMPKIN: {
    stages: ['seed', 'small', 'medium', 'ripe'],
    // длительность стадий (сек): seed→small, small→medium, medium→ripe
    growTimes: [6, 8, 10],
    sellPrices: [0, 4, 9, 18],     // сколько дают за тыкву на стадиях 0..3
    plantCost: 8,                  // посадить семечко
    startStage: 1,                 // стартовые тыквы начинают со стадии small
  },

  // ---- Гусеницы ------------------------------------------------------------
  CAT: {
    baseHp: 16,
    hpPerWave: 5,          // +HP каждой гусенице с каждой волной
    hpPerTheft: 0.8,       // +HP за каждую украденную тыкву (мир становится злее)
    fatHpMul: 2.6,         // «жирная» гусеница: ×HP
    fatSpeedMul: 0.8,
    baseSpeed: 1.7,        // тайлов/сек на пути к тыкве
    carrySpeedMul: 0.6,    // с тыквой на спине — медленнее
    slowMul: 0.45,         // множитель скорости под аурой страха
    radius: 0.26,          // радиус тельца (в долях тайла) — для попаданий
    stealTime: 0.45,       // сколько секунд «откусывает»/захватывает тыкву (можно успеть убить)
    repathTime: 1.2,       // если застряла — пересчёт маршрута раз в N сек
    pathMaxNodes: 300,     // предохранитель BFS
  },
  // Конечная последовательность волн. spawnInterval — пауза между гусеницами.
  // startDelay — сколько секунд ждём перед началом волны (даём игроку передышку).
  WAVES: [
    { count: 4,  hpMul: 1.0, speedMul: 1.0,  spawnInterval: 2.4, startDelay: 12, fat: 0 },
    { count: 6,  hpMul: 1.0, speedMul: 1.0,  spawnInterval: 2.1, startDelay: 14, fat: 0 },
    { count: 8,  hpMul: 1.1, speedMul: 1.05, spawnInterval: 1.9, startDelay: 14, fat: 1 },
    { count: 10, hpMul: 1.2, speedMul: 1.1,  spawnInterval: 1.7, startDelay: 14, fat: 1 },
    { count: 12, hpMul: 1.35, speedMul: 1.12, spawnInterval: 1.6, startDelay: 15, fat: 2 },
    { count: 15, hpMul: 1.5, speedMul: 1.18, spawnInterval: 1.45, startDelay: 15, fat: 3 },
    { count: 18, hpMul: 1.7, speedMul: 1.22, spawnInterval: 1.3, startDelay: 15, fat: 4 },
    { count: 22, hpMul: 1.9, speedMul: 1.28, spawnInterval: 1.15, startDelay: 16, fat: 5 },
  ],

  // ---- Пугало --------------------------------------------------------------
  SCARECROW: {
    cost: 22,
    // Уровни 1..4: радиус (в тайлах), урон «пугания», период пугания (сек)
    levels: [
      { radius: 1.9, damage: 5,  period: 1.4, cost: 0 },
      { radius: 2.3, damage: 8,  period: 1.25, cost: 24 },
      { radius: 2.7, damage: 12, period: 1.1, cost: 36 },
      { radius: 3.1, damage: 17, period: 0.95, cost: 52 },
    ],
    fleeTime: 1.4,      // сколько секунд гусеница «в панике» (не может брать тыквы) после пугания
    maxLevel: 4,
  },

  // ---- Ловушка-капкан ------------------------------------------------------
  TRAP: {
    cost: 16,
    // Уровни 1..4: урон, ёмкость (срабатываний до перезарядки), перезарядка (сек)
    levels: [
      { damage: 26, capacity: 3, reload: 10, cost: 0 },
      { damage: 40, capacity: 4, reload: 8,  cost: 18 },
      { damage: 60, capacity: 5, reload: 6,  cost: 28 },
      { damage: 90, capacity: 7, reload: 4,  cost: 40 },
    ],
    stunTime: 1.6,      // обездвиживание при срабатывании
    reloadCost: 5,      // монеты за досрочную/полную перезарядку
    maxLevel: 4,
  },

  // ---- Экономика/прочее ----------------------------------------------------
  SELL_RIPE_BONUS: 0,   // задел на будущее: бонус за массовую продажу (0 = без бонуса)
  SHAKE_TIME: 0.25,
  SHAKE_AMP: 6,
  FLOAT_TIME: 1.2,
};

/** Типы тайлов. */
const TILE = {
  EMPTY: 'empty',
  PUMPKIN: 'pumpkin',
  SCARECROW: 'scarecrow',
  TRAP: 'trap',
  TREE: 'tree',
};
/** Стадии роста тыквы (индексы совпадают с PUMPKIN.stages). */
const STAGE = { SEED: 0, SMALL: 1, MEDIUM: 2, RIPE: 3 };

/** Базовые стоимости постройки (с учётом запаса на старте). */
function buildCost(kind) {
  if (kind === 'scarecrow') return CONFIG.SCARECROW.cost;
  if (kind === 'trap') return CONFIG.TRAP.cost;
  if (kind === 'pumpkin') return CONFIG.PUMPKIN.plantCost;
  return 0;
}

// ---------------------------------------------------------------------------
//  Утилиты
// ---------------------------------------------------------------------------
const Utils = {
  clamp(v, a, b) { return v < a ? a : (v > b ? b : v); },
  lerp(a, b, t) { return a + (b - a) * t; },
  dist(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); },
  idx(col, row) { return row * CONFIG.COLS + col; },
  inBounds(col, row) { return col >= 0 && row >= 0 && col < CONFIG.COLS && row < CONFIG.ROWS; },
  /** Центр тайла в пикселях логического поля. */
  tileCenter(col, row) { return { x: (col + 0.5) * CONFIG.TILE, y: (row + 0.5) * CONFIG.TILE }; },
  /** Детерминированный «шум» по координатам — для вариаций тыкв и травы. */
  hash(c, r, k) {
    let h = (c * 374761393 + r * 668265263 + (k || 0) * 2147483647) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    h = h ^ (h >>> 16);
    return ((h >>> 0) % 10000) / 10000;
  },
  /** Склонение числительных: plural(5, 'гусеница', 'гусеницы', 'гусениц'). */
  plural(n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  },
};

/** Список 4-х соседей тайла (без выхода за границы). */
const NEIGHBORS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// ---------------------------------------------------------------------------
//  Поиск пути (BFS по сетке)
// ---------------------------------------------------------------------------
/**
 * Проходимость тайла для гусениц:
 *  - tree / scarecrow / trap — непроходимы (заняты);
 *  - pumpkin — проходим ТОЛЬКО если он является целью (canEnterPumpkin);
 *  - empty — проходим всегда.
 * Это позволяет гусенице «войти» в тайл тыквы и забрать её, но не ходить сквозь тыквы.
 */
function isWalkable(col, row, allowedPumpkinSet) {
  if (!Utils.inBounds(col, row)) return false;
  const t = Game.grid[Utils.idx(col, row)];
  if (t.type === TILE.EMPTY) return true;
  if (t.type === TILE.PUMPKIN) return allowedPumpkinSet ? allowedPumpkinSet.has(col + ',' + row) : false;
  return false;
}

/**
 * BFS от стартового тайла. Возвращает:
 *   { dist: Int32Array, prev: Int32Array, order: [] }
 * dist[i] = число шагов от старта; -1 = недостижимо. prev[i] = откуда пришли.
 * opts.allowStart  — разрешить стартовать даже с непроходимого тайла (дупло).
 * opts.pumpkinTargets — множество "c,r" тайлов-тыкв, в которые можно войти (конечные точки).
 * opts.blockedSet — множество "c,r", которые считаем заблокированными поверх сетки (для симуляции постройки).
 * opts.stopAtFirstPumpkin — ранний выход: нашли ближайшую тыкву (по BFS-порядку) — стоп.
 */
function bfsFrom(startCol, startRow, opts) {
  opts = opts || {};
  const W = CONFIG.COLS, H = CONFIG.ROWS, N = W * H;
  const dist = new Int32Array(N).fill(-1);
  const prev = new Int32Array(N).fill(-1);
  const order = [];
  const blocked = opts.blockedSet || null;
  const pk = opts.pumpkinTargets || null;
  const startIdx = startRow * W + startCol;
  dist[startIdx] = 0;
  const q = [startIdx];
  let head = 0;
  let foundIdx = -1;

  while (head < q.length) {
    const cur = q[head++];
    const cc = cur % W, cr = (cur / W) | 0;
    order.push(cur);
    // Если это тыква-цель — в неё мы «входим», но дальше НЕ идём (сквозь тыквы нельзя).
    const key = cc + ',' + cr;
    if (pk && pk.has(key)) {
      if (opts.stopAtFirstPumpkin) { foundIdx = cur; break; }
      continue;
    }
    for (let k = 0; k < 4; k++) {
      const nc = cc + NEIGHBORS[k][0], nr = cr + NEIGHBORS[k][1];
      if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
      const ni = nr * W + nc;
      if (dist[ni] !== -1) continue;
      const nk = nc + ',' + nr;
      if (blocked && blocked.has(nk)) continue;
      if (!isWalkable(nc, nr, pk)) continue;
      dist[ni] = dist[cur] + 1;
      prev[ni] = cur;
      q.push(ni);
    }
  }
  return { dist, prev, order, foundIdx };
}

/** Восстанавливает путь (список тайлов [c,r]) от prev-массива до targetIdx. */
function reconstructPath(prev, startIdx, targetIdx) {
  const W = CONFIG.COLS;
  const path = [];
  let cur = targetIdx, guard = 0;
  while (cur !== -1 && cur !== startIdx && guard++ < 1000) {
    path.push([cur % W, (cur / W) | 0]);
    cur = prev[cur];
  }
  path.reverse();
  return path;
}

/**
 * Находит кратчайший путь от тайла (sc,sr) до ближайшей доступной тыквы.
 * Возвращает { path: [[c,r],...], targetIdx (индекс тайла тыквы), targetCol, targetRow }
 * или null, если дойти не до чего.
 * Здесь тыквы — допустимые цели (в них можно войти), а пугала/ловушки/дерево — стены.
 */
function findPathToNearestPumpkin(sc, sr, gridOverride) {
  const W = CONFIG.COLS;
  const pk = new Set();
  // Цели — только тайлы с тыквой, которые ещё не «заняты» идущей к ним гусеницей смысла нет исключать:
  // несколько гусениц могут идти к одной тыкве, кто первый — тот и заберёт (остальные перецелятся).
  for (let r = 0; r < CONFIG.ROWS; r++) {
    for (let c = 0; c < W; c++) {
      const t = (gridOverride || Game.grid)[r * W + c];
      if (t && t.type === TILE.PUMPKIN) pk.add(c + ',' + r);
    }
  }
  if (pk.size === 0) return null;
  const res = bfsFrom(sc, sr, { pumpkinTargets: pk, stopAtFirstPumpkin: true });
  if (res.foundIdx === -1) return null;
  const tc = res.foundIdx % W, tr = (res.foundIdx / W) | 0;
  const path = reconstructPath(res.prev, sr * W + sc, res.foundIdx);
  return { path, targetIdx: res.foundIdx, targetCol: tc, targetRow: tr };
}

/**
 * Ограничение на застройку: после постановки в тайле (col,row) проверяем,
 * что КАЖДАЯ тыква на поле всё ещё достижима из дупла.
 * Если тыкв нет — запрет не действует (гусеницам нечего красть).
 * Возвращает { ok: boolean, reason: string|null, reachable: number, totalPumpkins: number }.
 */
function checkPumpkinReachabilityAfterPlacing(col, row, newType) {
  const W = CONFIG.COLS;
  const grid = Game.grid; // ссылка на сетку активной партии
  const pk = new Set();
  let total = 0;
  for (let r = 0; r < CONFIG.ROWS; r++) {
    for (let c = 0; c < W; c++) {
      const t = grid[r * W + c];
      const isPumpkin = t.type === TILE.PUMPKIN || (newType === TILE.PUMPKIN && c === col && r === row);
      if (isPumpkin) { pk.add(c + ',' + r); total++; }
    }
  }
  if (total === 0) return { ok: true, reason: null, reachable: 0, totalPumpkins: 0 };

  // Симулируем: ставим новый тип в (col,row) и считаем BFS от дупла по «реальной» проходимости,
  // НО тыквы — конечные достижимые цели (в них входят, но не проходят насквозь).
  const blockedSet = new Set();
  if (newType !== TILE.EMPTY && newType !== TILE.PUMPKIN) blockedSet.add(col + ',' + row);
  // Тайл, который сейчас пустой, но станет тыквой, тоже «блокирует проход сквозь себя» —
  // это учтено в bfsFrom (тыквы-цели не раскрываются дальше).
  const res = bfsFrom(CONFIG.HOLE.col, CONFIG.HOLE.row, {
    pumpkinTargets: pk,
    blockedSet,
    stopAtFirstPumpkin: false,
  });
  let reachable = 0;
  for (const key of pk) {
    const p = key.split(',');
    if (res.dist[Utils.idx(+p[0], +p[1])] !== -1) reachable++;
  }
  if (reachable < total) {
    return { ok: false, reason: 'Нельзя: гусеницы не смогут добраться до тыквы', reachable, totalPumpkins: total };
  }
  return { ok: true, reason: null, reachable, totalPumpkins: total };
}

/** Достижимы ли ВСЕ текущие тыквы из дупла прямо сейчас (для проверки определений застревания). */
function allPumpkinsReachable() {
  return checkPumpkinReachabilityAfterPlacing(-1, -1, TILE.EMPTY).ok;
}
