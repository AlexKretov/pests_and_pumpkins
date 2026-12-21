// ============================================================================
//  02_core.js — КОНФИГ, БАЛАНС, УТИЛИТЫ, ПОИСК ПУТИ (BFS)
// ============================================================================

/** Вся числовая «настройка» игры в одном месте. Меняй здесь — меняется баланс. */
const CONFIG = {
  // ---- Сетка и отрисовка ---------------------------------------------------
  // Логическая сетка 18x12 — это внутреннее поле 16x10 плюс кольцевая
  // обходная тропа толщиной в один тайл по краю поля (верх, низ и бока):
  // гусеницы ползут по ней вокруг поля и нападают сверху/снизу/сбоку, а не
  // только через центр. Строить на тропе нельзя (см. TILE.PERIMETER).
  FIELD_COLS: 16,
  FIELD_ROWS: 10,
  COLS: 18,
  ROWS: 12,
  TILE: 48,              // логический размер тайла (px) — уменьшен с 64: поле и фигурки мельче (canvas 864x576)
  FIXED_DT: 1 / 60,      // шаг симуляции
  MAX_STEPS_PER_FRAME: 8, // максимум «догоняющих» шагов за кадр (защита от спирали смерти)
  TAU: Math.PI * 2,

  // Тайлы дерева: слева-сверху внутри поля, 2x2. Непроходимы, из них спавн.
  // (Сдвинуты на +1: вокруг поля — обходная тропа.)
  TREE_TILES: [[1, 1], [2, 1], [1, 2], [2, 2]],
  HOLE: { col: 2, row: 2 }, // дупло — на углу дерева, ближе к полю

  // ---- Старт партии --------------------------------------------------------
  START_COINS: 70,
  START_SCARECROWS: 1,   // запас пугал: первую оборону ставишь бесплатно
  START_TRAPS: 1,        // ...и один капкан
  START_PUMPKINS: 7,
  START_RIPE: 2,         // пара стартовых тыкв уже спелые — есть на что жить

  // ---- Лимиты и условия поражения -----------------------------------------
  THIEF_LIMIT: 10,       // украдено N тыкв → поражение
  EMPTY_FIELD_GRACE: 6,  // сколько секунд поле может оставаться без единой тыквы (шанс посадить новую), потом поражение
  CATERPILLAR_LIMIT: 60, // живых гусениц больше лимита → поражение
  THIEVES_FOR_FAT: 2,    // после скольких краж появляются «жирные» гусеницы
  SCARECROW_CAP: 12,     // максимум пугал на поле (защита от «стены из пугал»)
  SCARECROW_MIN_ROUTES: 2,   // минимум независимых путей от дупла к тыквам (в начале игры)
  SCARECROW_SAFE_WAVES: 2,   // сколько первых волн действует усиленное правило «минимум 2 пути» (дальше — достаточно 1)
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
    baseHp: 15,
    hpPerWave: 5,          // +HP каждой гусенице с каждой волной
    hpPerTheft: 0.8,       // +HP за каждую украденную тыкву (мир становится злее)
    fatHpMul: 2.6,         // «жирная» гусеница: ×HP
    fatSpeedMul: 0.8,
    baseSpeed: 2.4,        // тайлов/сек на пути к тыкве (гусеницы шустрые)
    carrySpeedMul: 0.62,   // с тыквой на спине — медленнее
    slowMul: 0.45,         // множитель скорости под аурой страха
    radius: 0.26,          // радиус тельца (в долях тайла) — для попаданий
    stealTime: 0.45,       // сколько секунд «откусывает»/захватывает тыкву (можно успеть убить)
    repathTime: 0.25,      // если застряла — пересчёт маршрута раз в N сек (короткий: карта меняется часто)
    fearGiveUp: 2.0,       // сколько секунд гусеница терпит ауру пугала, не имея тыквы, прежде чем сдаться и уйти в дупло
    witnessRadius: 1,      // радиус (клетки, по Чебышёву): гибель соседки в нём гусеница «видит» и меняет цель
    dangerMemory: 5.0,     // сколько секунд тайл, где уничтожили гусеницу, считается опасным (его обходят)
    flankChance: 0.35,     // доля гусениц, идущих в обход по краю поля (сверху или снизу) к тыкве
    flankMaxExtra: 14,     // обход не длиннее прямого пути + столько тайлов (иначе гусеница идёт напрямик)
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
  // Пугало НЕ наносит урона: оно только отпугивает (аура страха + «испуг»).
  // Убивают исключительно ловушки-капканы.
  SCARECROW: {
    cost: 22,
    // Уровни 1..4: радиус (в тайлах; компактный — себя и соседние тайлы), период «пугания» (сек)
    levels: [
      { radius: 1.0, period: 1.4,  cost: 0 },
      { radius: 1.25, period: 1.25, cost: 24 },
      { radius: 1.5, period: 1.1,  cost: 36 },
      { radius: 1.8, period: 0.95, cost: 52 },
    ],
    fleeTime: 1.4,      // сколько секунд длится «испуг» после пугания (визуал + усиление эффекта)
    minDistFromTree: 3, // пугало нельзя ставить ближе этого расстояния (тайлов, по Чебышёву) к любому тайлу дерева
    maxLevel: 4,
  },

  // ---- Ловушка-капкан ------------------------------------------------------
  TRAP: {
    cost: 16,
    minDistFromTree: 3, // ловушка нельзя ставить ближе этого расстояния (тайлов, по Чебышёву) к любому тайлу дерева
    // Уровни 1..4: урон, ёмкость (срабатываний до перезарядки), перезарядка (сек)
    levels: [
      { damage: 28, capacity: 4, reload: 9, cost: 0 },
      { damage: 42, capacity: 5, reload: 7,  cost: 18 },
      { damage: 62, capacity: 6, reload: 5.5, cost: 28 },
      { damage: 92, capacity: 8, reload: 4,  cost: 40 },
    ],
    stunTime: 1.6,      // обездвиживание при срабатывании
    reloadCost: 5,      // монеты за досрочную/полную перезарядку
    maxLevel: 4,
  },

  // ---- Слоты обороны --------------------------------------------------------
  // Ограниченное число позиций, где можно ставить пугала и ловушки.
  // Расставлены так, чтобы гусеницы всегда могли найти путь к тыквам мимо них.
  // Каждый слот находится не ближе 3 тайлов от дерева (Chebyshev distance).
  DEFENSE_SLOTS: [
    [5, 3],  // верхний ряд, ближе к центру
    [7, 4],  // верхний ряд, правее
    [9, 3],  // верхний ряд, ещё правее
    [6, 6],  // средний ряд, центр
    [10, 5], // средний ряд, правее центра
    [12, 4], // средний ряд, дальний правый
    [8, 7],  // нижний средний
    [13, 8], // нижний правый
  ],
  DEFENSE_SLOT_COUNT: 8,  // общее количество слотов (для проверки заполнения)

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
  PERIMETER: 'perimeter', // кольцевая тропа по краю поля: гусеницы обходят поле сверху/снизу/сбоку, строить нельзя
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
  /** Кольцевая обходная тропа по краю поля (внешний ряд/столбец сетки). */
  isPerimeter(col, row) {
    return col === 0 || row === 0 || col === CONFIG.COLS - 1 || row === CONFIG.ROWS - 1;
  },
  /** Внутреннее игровое поле (куда можно сажать/строить) — всё, что не тропа и не дерево. */
  isField(col, row) { return Utils.inBounds(col, row) && !Utils.isPerimeter(col, row); },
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
 *  - tree / scarecrow — непроходимы (дерево и пугало — стены);
 *  - trap — ПРОХОДИМ: капкан лежит на земле, гусеница наступает на него и срабатывает
 *    (после срабатывания гусеницу выталкивает на соседний тайл, см. _ejectFromTile);
 *  - pumpkin — проходим ТОЛЬКО если он является целью (allowedPumpkinSet);
 *  - empty и perimeter (обходная тропа по краю поля) — проходимы всегда.
 * Это позволяет гусенице «войти» в тайл тыквы и забрать её, но не ходить сквозь тыквы,
 * а также обходить поле по краю и заходить к тыквам с неожиданной стороны.
 */
function isWalkable(col, row, allowedPumpkinSet) {
  if (!Utils.inBounds(col, row)) return false;
  const t = Game.grid[Utils.idx(col, row)];
  if (t.type === TILE.EMPTY || t.type === TILE.TRAP || t.type === TILE.PERIMETER) return true;
  if (t.type === TILE.PUMPKIN) return allowedPumpkinSet ? allowedPumpkinSet.has(col + ',' + row) : false;
  return false;
}

/** Является ли постройка «стеной» для планирования пути (пугало — да, капкан — нет: он проходим). */
function blocksPath(type) { return type === TILE.TREE || type === TILE.SCARECROW; }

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
    // Стартовый тайл исключение: с него можно сойти, даже если под гусеницей тыква,
    // которую она по какой-то причине не рассматривает как цель (например, исключила).
    const key = cc + ',' + cr;
    if (cur !== startIdx && pk && pk.has(key)) {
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
 *
 * opts (все необязательны):
 *   exclude   — Set «c,r» тыкв-целей, которые нужно игнорировать (например, уже выбранных
 *               другой гусеницей или той, к которой гусеница ползла до испуга);
 *   avoid     — Set «c,r» опасных тайлов (там недавно уничтожили гусеницу): сначала ищем
 *               путь в обход них, и только если обхода нет — идём как обычно;
 *   gridOverride — альтернативная сетка (для проверок «а что если»).
 */
function findPathToNearestPumpkin(sc, sr, opts) {
  opts = opts || {};
  const W = CONFIG.COLS;
  const grid = opts.gridOverride || Game.grid;
  const exclude = opts.exclude || null;
  const avoid = opts.avoid && opts.avoid.size ? opts.avoid : null;
  const pk = new Set();
  for (let r = 0; r < CONFIG.ROWS; r++) {
    for (let c = 0; c < W; c++) {
      const t = grid[r * W + c];
      if (!t || t.type !== TILE.PUMPKIN) continue;
      const key = c + ',' + r;
      if (exclude && exclude.has(key)) continue;
      pk.add(key);
    }
  }
  if (pk.size === 0) return null;
  // Гусеница уже на тайле тыквы-цели — идти никуда не нужно, можно сразу хватать.
  if (pk.has(sc + ',' + sr)) return { path: [], targetIdx: sr * W + sc, targetCol: sc, targetRow: sr, onTarget: true };
  let res = null;
  if (avoid) {
    // Сначала пробуем обойти опасные тайлы (например, капкан, где погибла соседка).
    res = bfsFrom(sc, sr, { pumpkinTargets: pk, stopAtFirstPumpkin: true, blockedSet: avoid });
    if (res.foundIdx === -1) res = null;
  }
  if (!res) res = bfsFrom(sc, sr, { pumpkinTargets: pk, stopAtFirstPumpkin: true });
  if (res.foundIdx === -1) return null;
  const tc = res.foundIdx % W, tr = (res.foundIdx / W) | 0;
  const path = reconstructPath(res.prev, sr * W + sc, res.foundIdx);
  return { path, targetIdx: res.foundIdx, targetCol: tc, targetRow: tr };
}

/**
 * Кратчайший путь BFS от (sc,sr) до конкретного тайла (tc,tr) — например, до точки
 * на обходной тропе по краю поля или до тыквы-цели при заходе с неожиданной стороны.
 * Тыквы проходимы только если это сам пункт назначения; сквозь чужие тыквы не ходим.
 * opts.avoid — множество «c,r» опасных тайлов (сначала пробуем обойти их).
 * Возвращает { path: [[c,r],...], targetCol, targetRow } или null.
 */
function findPathToTile(sc, sr, tc, tr, opts) {
  opts = opts || {};
  if (!Utils.inBounds(sc, sr) || !Utils.inBounds(tc, tr)) return null;
  if (sc === tc && sr === tr) return { path: [], targetCol: tc, targetRow: tr };
  const destIdx = tr * CONFIG.COLS + tc;
  const destTile = Game.grid[destIdx];
  const pk = destTile && destTile.type === TILE.PUMPKIN ? new Set([tc + ',' + tr]) : null;
  const tryBfs = (blockedSet) => bfsFrom(sc, sr, {
    pumpkinTargets: pk,
    stopAtFirstPumpkin: !!pk,
    blockedSet: blockedSet && blockedSet.size ? blockedSet : null,
  });
  let res = tryBfs(opts.avoid);
  if (res.dist[destIdx] === -1 && opts.avoid && opts.avoid.size) res = tryBfs(null); // обхода нет — идём как обычно
  if (res.dist[destIdx] === -1) return null;
  return { path: reconstructPath(res.prev, sr * CONFIG.COLS + sc, destIdx), targetCol: tc, targetRow: tr };
}

/**
 * Тайл «вне аур страха»? Проверяем расстояние от центра тайла до центров всех пугал
 * по их текущим радиусам (радиус в тайлах, сравнение по центра́м тайлов).
 */
function tileIsSafeFromFear(col, row) {
  const W = CONFIG.COLS;
  for (let i = 0; i < Game.grid.length; i++) {
    const t = Game.grid[i];
    if (t.type !== TILE.SCARECROW) continue;
    const sc = i % W, sr = (i / W) | 0;
    const rad = t.radius || 1;
    // Сравниваем по метрике Евклида между центрами тайлов.
    const dx = col - sc, dy = row - sr;
    if (Math.sqrt(dx * dx + dy * dy) < rad + 0.15) return false;
  }
  return true;
}

/**
 * Ищет ближайший (по BFS) проходимый тайл вне зоны страха, куда гусеница может отступить.
 * Возвращает путь [[c,r],...] (без стартового тайла) или null, если безопасных мест нет
 * (например, всё поле в аурах) — тогда гусеница уходит в дупло.
 */
function findPathToSafeTile(sc, sr, opts) {
  const avoid = opts && opts.avoid && opts.avoid.size ? opts.avoid : null;
  const W = CONFIG.COLS, H = CONFIG.ROWS, N = W * H;
  // Тыквы не считаются проходимыми: отступать нужно на пустой/капканный тайл.
  const pk = null;
  const dist = new Int32Array(N).fill(-1);
  const prev = new Int32Array(N).fill(-1);
  const startIdx = sr * W + sc;
  dist[startIdx] = 0;
  const q = [startIdx];
  let head = 0;
  let found = -1;
  while (head < q.length) {
    const cur = q[head++];
    const cc = cur % W, cr = (cur / W) | 0;
    if (cur !== startIdx && tileIsSafeFromFear(cc, cr)) { found = cur; break; }
    for (let k = 0; k < 4; k++) {
      const nc = cc + NEIGHBORS[k][0], nr = cr + NEIGHBORS[k][1];
      if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
      const ni = nr * W + nc;
      if (dist[ni] !== -1) continue;
      if (avoid && avoid.has(nc + ',' + nr)) continue;
      if (!isWalkable(nc, nr, pk)) continue;
      dist[ni] = dist[cur] + 1;
      prev[ni] = cur;
      q.push(ni);
    }
  }
  if (found === -1) return null;
  return reconstructPath(prev, startIdx, found);
}

/** Расстояние от тайла (col,row) до ближайшего тайла дерева (метрика Чебышёва — «коробка» вокруг дерева). */
function distToTree(col, row) {
  let best = Infinity;
  for (const [tc, tr] of CONFIG.TREE_TILES) {
    const d = Math.max(Math.abs(col - tc), Math.abs(row - tr));
    if (d < best) best = d;
  }
  return best;
}

/** Защита (пугало или ловушка) разрешена ставить только на Достаточном удалении от дерева (безопасная зона у дупла). */
function canPlaceDefenseHere(col, row) {
  return distToTree(col, row) >= Math.max(CONFIG.SCARECROW.minDistFromTree, CONFIG.TRAP.minDistFromTree);
}

/**
 * Считает тыквы, достижимые из дупла при гипотетической карте:
 *   - (newCol,newRow) получает тип newType;
 *   - если newType — постройка (пугало/ловушка), её можно задать «проходимой» флагом passableOverride
 *     (используется для проверки маршрутов, когда сама постройка пускает гусениц, а бояться надо аур).
 * Возвращает { reachable, total, dist } (dist — Int32Array из bfsFrom).
 */
function simulatePumpkinReach(col, row, newType, passableOverride) {
  const W = CONFIG.COLS;
  const grid = Game.grid;
  const pk = new Set();
  let total = 0;
  for (let r = 0; r < CONFIG.ROWS; r++) {
    for (let c = 0; c < W; c++) {
      const t = grid[r * W + c];
      const isPumpkin = t.type === TILE.PUMPKIN || (newType === TILE.PUMPKIN && c === col && r === row);
      if (isPumpkin) { pk.add(c + ',' + r); total++; }
    }
  }
  if (total === 0) return { reachable: 0, total: 0, dist: null, empty: true };

  // Симулируем: ставим новый тип в (col,row) и считаем BFS от дупла по «реальной» проходимости,
  // НО тыквы — конечные достижимые цели (в них входят, но не проходят насквозь).
  const blockedSet = new Set();
  // Блокирующей постановкой может быть только пугало (дерево): ловушка-капкан проходима.
  if (!passableOverride && newType === TILE.SCARECROW) blockedSet.add(col + ',' + row);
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
  return { reachable, total, dist: res.dist, empty: false };
}

/**
 * Ограничение на застройку: после постановки в тайле (col,row) проверяем,
 * что КАЖДАЯ тыква на поле всё ещё достижима из дупла.
 * Если тыкв нет — запрет не действует (гусеницам нечего красть).
 * Возвращает { ok: boolean, reason: string|null, reachable: number, totalPumpkins: number }.
 */
function checkPumpkinReachabilityAfterPlacing(col, row, newType) {
  // Тыква сама становится целью (в неё входят, но не проходят) — просто симулируем.
  const sim = simulatePumpkinReach(col, row, newType, false);
  if (sim.empty || sim.reachable === sim.total) {
    return { ok: true, reason: null, reachable: sim.reachable, totalPumpkins: sim.total };
  }
  return { ok: false, reason: 'Нельзя: гусеницы не смогут добраться до тыквы', reachable: sim.reachable, totalPumpkins: sim.total };
}

/**
 * Считает число независимых (вершинно-непересекающихся) путей от дупла к тыквам
 * на гипотетической карте после постановки (col,row) → newType.
 *
 * Это и есть «безопасные маршруты»: даже если гусеницы пойдут по разным тропам,
 * ни одна постройка не должна оставлять им единственную «бутылочную глотку».
 * Жадный алгоритм: ищем кратчайший путь дупло → тыква, вырезаем его внутренние
 * вершины (сама тыква остаётся целью: второй путь должен прийти к ней с другой
 * стороны) и повторяем до `limit` раз.
 *
 * @param {number} col,row  тайл постановки (-1,-1 — просто проверка текущей карты)
 * @param {string} newType  TILE.*
 * @param {number} limit    сколько путей хотим найти (1..3)
 * @param {boolean} passableOverride  считать постройки проходимыми (проверка «аур», а не стен)
 * @returns {{routes:number}}
 */
function countSafeRoutesAfterPlacing(col, row, newType, limit, passableOverride) {
  const W = CONFIG.COLS, H = CONFIG.ROWS, N = W * H;
  const blocked = new Set();
  // Стена из симуляции: только пугало (капкан проходим — гусеница наступает на него).
  if (!passableOverride && newType === TILE.SCARECROW) blocked.add(col + ',' + row);

  // Цели-тыквы на гипотетической карте.
  const targets = new Set();
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const tp = Game.grid[r * W + c];
      if (tp.type === TILE.PUMPKIN || (newType === TILE.PUMPKIN && c === col && r === row)) targets.add(c + ',' + r);
    }
  }
  if (targets.size === 0) return { routes: limit }; // нечего красть — препятствий нет

  const isOpen = (c, r) => {
    if (c < 0 || r < 0 || c >= W || r >= H) return false;
    if (blocked.has(c + ',' + r)) return false;
    const t = Game.grid[r * W + c];
    if (t.type === TILE.TREE || t.type === TILE.SCARECROW) return false;
    if (passableOverride) return true;
    return t.type === TILE.EMPTY || t.type === TILE.PUMPKIN || t.type === TILE.TRAP || t.type === TILE.PERIMETER;
  };

  const hc = CONFIG.HOLE.col, hr = CONFIG.HOLE.row;
  let routes = 0;

  for (let iter = 0; iter < limit; iter++) {
    // BFS от дупла до ближайшей тыквы по оставшимся открытым тайлам.
    const dist = new Int32Array(N).fill(-1);
    const prev = new Int32Array(N).fill(-1);
    const startIdx = hr * W + hc;
    dist[startIdx] = 0;
    const q = [startIdx];
    let head = 0;
    let foundIdx = -1;
    while (head < q.length) {
      const cur = q[head++];
      const cc = cur % W, cr = (cur / W) | 0;
      const key = cc + ',' + cr;
      if (cur !== startIdx && targets.has(key)) { foundIdx = cur; break; }
      for (let k = 0; k < 4; k++) {
        const nc = cc + NEIGHBORS[k][0], nr = cr + NEIGHBORS[k][1];
        if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
        const ni = nr * W + nc;
        if (dist[ni] !== -1) continue;
        const nk = nc + ',' + nr;
        if (blocked.has(nk)) continue;
        if (!targets.has(nk) && !isOpen(nc, nr)) continue;
        dist[ni] = dist[cur] + 1;
        prev[ni] = cur;
        q.push(ni);
      }
    }
    if (foundIdx === -1) break;
    routes++;
    // Вырезаем найденный путь (кроме дупла) — следующий путь должен быть независим от него.
    let cur = foundIdx;
    let guard = 0;
    while (cur !== -1 && cur !== startIdx && guard++ < 500) {
      const cc = cur % W, cr = (cur / W) | 0;
      // Внутренние клетки пути вырезаем (включая клетку перед тыквой), а саму тыкву-цель
      // оставляем: второй путь должен подойти к ней с другой стороны, не деля клеток.
      if (!targets.has(cc + ',' + cr)) blocked.add(cc + ',' + cr);
      cur = prev[cur];
    }
    if (routes >= limit) break;
  }
  return { routes };
}

/**
 * Правило «безопасных маршрутов»: постройка запрещена, если после неё от дупла к тыквам
 * остаётся меньше minRoutes независимых путей.
 * @returns {{ok:boolean, routes:number, reason:string|null}}
 */
function checkSafeRoutesAfterPlacing(col, row, newType, minRoutes, passableOverride) {
  if (minRoutes <= 1) {
    // Достаточно одного пути — это уже проверяет checkPumpkinReachabilityAfterPlacing.
    return { ok: true, routes: 1, reason: null };
  }
  const res = countSafeRoutesAfterPlacing(col, row, newType, minRoutes, passableOverride);
  if (res.routes < minRoutes) {
    return {
      ok: false, routes: res.routes,
      reason: 'Нельзя: у гусениц должно остаться минимум ' + minRoutes + ' ' +
        Utils.plural(minRoutes, 'безопасный путь', 'безопасных пути', 'безопасных путей') +
        ' к тыквам (осталось ' + res.routes + ')',
    };
  }
  return { ok: true, routes: res.routes, reason: null };
}

/** Достижимы ли ВСЕ текущие тыквы из дупла прямо сейчас (для проверки определений застревания). */
function allPumpkinsReachable() {
  return checkPumpkinReachabilityAfterPlacing(-1, -1, TILE.EMPTY).ok;
}
