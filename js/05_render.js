// ============================================================================
//  05_render.js — ОТРИСОВКА (canvas 2D): фон, тайлы, дерево, гусеницы, эффекты
//  Статичный фон (трава + дерево) кэшируется в offscreen-canvas и рисуется
//  одним drawImage — это главный залог 60 FPS при десятках гусениц.
// ============================================================================

const Render = (() => {
  let canvas = null, ctx = null;
  let bgCanvas = null;
  const W = CONFIG.COLS * CONFIG.TILE; // 864 (18 тайлов x 48)
  const H = CONFIG.ROWS * CONFIG.TILE; // 576 (12 тайлов x 48)
  const T = CONFIG.TILE;

  // Палитра — в одном месте, чтобы легко подкрутить настроение.
  const COL = {
    grassA: '#7cb45a', grassB: '#74aa53',
    grassDark: '#5c8f43', grassLight: '#96c76e',
    soil: '#7a5a3a', soilDark: '#5b4028',
    pumpkin: '#f08a24', pumpkinDark: '#c96511', pumpkinLight: '#ffb347',
    stem: '#5d7c2a', leaf: '#6ea33d',
    catA: '#6fbf3f', catB: '#3d8f2a', catBelly: '#c9e88a',
    catFatA: '#4c9f62', catFatB: '#2c6b46', catFatBelly: '#b9dfa4',
    wood: '#8a5a2b', woodDark: '#5e3b1a', woodLight: '#b07a3f',
    metal: '#9aa4b0', metalDark: '#59626e', metalLight: '#d7dee6',
    ink: '#2b2118',
  };

  function init(cv) {
    canvas = cv;
    ctx = canvas.getContext('2d');
    buildBackground();
    resize();
    window.addEventListener('resize', resize);
  }

  /** Подгоняет физические пиксели canvas под размер на экране (с учётом DPR, но без фанатизма). */
  function resize() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    // Логическое разрешение фиксировано (864x576), физическое — по ширине на экране * dpr.
    const targetW = Math.max(320, Math.round((rect.width || W) * dpr));
    const targetH = Math.round(targetW * H / W);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
  }

  /** Перевод координат указателя (clientX/Y) в логические координаты поля. */
  function toWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return { x: -1, y: -1 };
    return { x: (clientX - rect.left) / rect.width * W, y: (clientY - rect.top) / rect.height * H };
  }

  // -------------------------------------------------------------------------
  //  СТАТИЧНЫЙ ФОН
  // -------------------------------------------------------------------------
  function buildBackground() {
    bgCanvas = document.createElement('canvas');
    bgCanvas.width = W; bgCanvas.height = H;
    const g = bgCanvas.getContext('2d');

    // 1. Базовый травяной градиент
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, COL.grassA);
    grad.addColorStop(1, COL.grassB);
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);

    // 2. Шахматка тайлов — мягко, чтобы читалась сетка, но не «клетка»
    for (let r = 0; r < CONFIG.ROWS; r++) {
      for (let c = 0; c < CONFIG.COLS; c++) {
        g.fillStyle = (c + r) % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.04)';
        g.fillRect(c * T, r * T, T, T);
      }
    }

    // 2b. Обходная тропа по краю поля: земляная дорожка вокруг внутреннего поля —
    // по ней гусеницы обходят поле сверху/снизу/по бокам и нападают с неожиданной стороны.
    for (let r = 0; r < CONFIG.ROWS; r++) {
      for (let c = 0; c < CONFIG.COLS; c++) {
        if (!Utils.isPerimeter(c, r)) continue;
        g.fillStyle = (c + r) % 2 === 0 ? '#8f6c42' : '#85643c';
        g.fillRect(c * T, r * T, T, T);
        // Камешки/пыль на тропе (детерминированно по hash)
        for (let i = 0; i < 4; i++) {
          const px = c * T + 4 + Utils.hash(c, r, 40 + i) * (T - 8);
          const py = r * T + 4 + Utils.hash(c, r, 50 + i) * (T - 8);
          g.fillStyle = i % 2 === 0 ? 'rgba(60,42,22,0.35)' : 'rgba(220,190,140,0.35)';
          g.beginPath(); g.arc(px, py, 1 + Utils.hash(c, r, 60 + i) * 1.6, 0, CONFIG.TAU); g.fill();
        }
      }
    }
    // Граница между тропой и внутренним полем
    g.strokeStyle = 'rgba(35,60,25,0.6)';
    g.lineWidth = Math.max(2, T * 0.07);
    g.strokeRect(T + 1, T + 1, (CONFIG.COLS - 2) * T - 2, (CONFIG.ROWS - 2) * T - 2);

    // 3. Травинки и цветочки (детерминированно по hash — картинка не «мигает»)
    for (let r = 0; r < CONFIG.ROWS; r++) {
      for (let c = 0; c < CONFIG.COLS; c++) {
        const isTree = CONFIG.TREE_TILES.some(t => t[0] === c && t[1] === r);
        if (isTree || Utils.isPerimeter(c, r)) continue;
        const n = 3 + Math.floor(Utils.hash(c, r, 1) * 3);
        for (let i = 0; i < n; i++) {
          const hx = Utils.hash(c, r, 10 + i), hy = Utils.hash(c, r, 20 + i);
          const x = c * T + 6 + hx * (T - 12), y = r * T + 8 + hy * (T - 14);
          const len = 4 + Utils.hash(c, r, 30 + i) * 5;
          g.strokeStyle = i % 2 === 0 ? 'rgba(70,120,50,0.5)' : 'rgba(160,205,110,0.5)';
          g.lineWidth = 1.4;
          g.beginPath();
          g.moveTo(x, y);
          g.quadraticCurveTo(x + (hx - 0.5) * 4, y - len * 0.6, x + (hx - 0.5) * 7, y - len);
          g.stroke();
        }
        // редкий цветок
        if (Utils.hash(c, r, 2) > 0.86) {
          const fx = c * T + 14 + Utils.hash(c, r, 3) * (T - 28);
          const fy = r * T + 14 + Utils.hash(c, r, 4) * (T - 28);
          g.fillStyle = 'rgba(255,250,235,0.85)';
          for (let p = 0; p < 5; p++) {
            const a = p / 5 * CONFIG.TAU;
            g.beginPath(); g.arc(fx + Math.cos(a) * 2.6, fy + Math.sin(a) * 2.6, 1.8, 0, CONFIG.TAU); g.fill();
          }
          g.fillStyle = '#f2c94c';
          g.beginPath(); g.arc(fx, fy, 1.7, 0, CONFIG.TAU); g.fill();
        }
      }
    }

    // 4. Тень/рамка по краю поля
    const vg = g.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 1.05);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(20,40,10,0.28)');
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);

    // 5. ДЕРЕВО (занимает тайлы 2×2 в левом верхнем углу)
    drawTree(g);
  }

  function drawTree(g) {
    // Дерево рисуется в «дизайн-пространстве» 128×128 (тайл 64) и масштабируется
    // под текущий размер тайла — фигурка уменьшилась вместе с полем (48/64).
    // ВАЖНО: позиция дупла в этом пространстве должна совпадать с GameState.holePx
    // (точка спавна гусениц), поэтому внутри — относительные координаты от левого
    // верхнего тайла дерева (hx/hy ниже считаются от него).
    const treeMinC = Math.min(...CONFIG.TREE_TILES.map(t => t[0]));
    const treeMinR = Math.min(...CONFIG.TREE_TILES.map(t => t[1]));
    g.save();
    g.translate(treeMinC * T, treeMinR * T);
    g.scale(T / 64, T / 64);
    // Тень под кроной
    g.fillStyle = 'rgba(20,45,15,0.28)';
    g.beginPath(); g.ellipse(78, 118, 86, 36, 0, 0, CONFIG.TAU); g.fill();

    // Корни
    g.fillStyle = COL.woodDark;
    g.beginPath();
    g.moveTo(36, 122); g.quadraticCurveTo(58, 106, 70, 104);
    g.lineTo(102, 104); g.quadraticCurveTo(118, 108, 134, 122);
    g.quadraticCurveTo(105, 132, 84, 128); g.quadraticCurveTo(60, 132, 36, 122);
    g.closePath(); g.fill();

    // Ствол
    const trunkGrad = g.createLinearGradient(52, 40, 120, 120);
    trunkGrad.addColorStop(0, COL.woodLight);
    trunkGrad.addColorStop(0.45, COL.wood);
    trunkGrad.addColorStop(1, COL.woodDark);
    g.fillStyle = trunkGrad;
    g.beginPath();
    g.moveTo(56, 46);
    g.bezierCurveTo(64, 70, 52, 94, 54, 112);
    g.quadraticCurveTo(82, 124, 112, 112);
    g.bezierCurveTo(112, 92, 102, 68, 108, 46);
    g.closePath(); g.fill();

    // Кора (штрихи)
    g.strokeStyle = 'rgba(60,35,12,0.45)';
    g.lineWidth = 2;
    g.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      const x = 60 + i * 8 + Utils.hash(i, 1, 5) * 3;
      g.beginPath();
      g.moveTo(x, 56 + Utils.hash(i, 2, 5) * 10);
      g.quadraticCurveTo(x + (i % 2 ? 3 : -3), 80, x + (i % 2 ? -1 : 2), 104);
      g.stroke();
    }

    // ДУПЛО — тёмный овал с ободком
    const hx = CONFIG.HOLE.col * T + T * 0.32; // ≈ 84.5 — совпадает с GameState.holePx
    const hy = CONFIG.HOLE.row * T + T * 0.58; // ≈ 101
    g.fillStyle = '#6a4520';
    g.beginPath(); g.ellipse(hx, hy, 19, 22, 0, 0, CONFIG.TAU); g.fill();
    const holeGrad = g.createRadialGradient(hx, hy + 6, 2, hx, hy, 20);
    holeGrad.addColorStop(0, '#120a04');
    holeGrad.addColorStop(0.7, '#1d1108');
    holeGrad.addColorStop(1, '#3a2410');
    g.fillStyle = holeGrad;
    g.beginPath(); g.ellipse(hx, hy, 15, 18, 0, 0, CONFIG.TAU); g.fill();
    // блик по верхнему краю дупла
    g.strokeStyle = 'rgba(255,210,140,0.25)';
    g.lineWidth = 2;
    g.beginPath(); g.ellipse(hx, hy, 15, 18, 0, Math.PI * 1.1, Math.PI * 1.85); g.stroke();

    // Мох и грибочки у корней
    g.fillStyle = '#5f9a3c';
    g.beginPath(); g.ellipse(44, 122, 12, 5, -0.2, 0, CONFIG.TAU); g.fill();
    g.beginPath(); g.ellipse(122, 120, 10, 4, 0.2, 0, CONFIG.TAU); g.fill();
    drawMushroom(g, 38, 110, 1.0);
    drawMushroom(g, 128, 108, 0.8);

    // КРОНА: несколько перекрывающихся «клякс» от тёмной к светлой
    const blobs = [
      [12, 26, 34, '#3f7a2f'], [58, 14, 36, '#468533'], [100, 22, 34, '#3f7a2f'],
      [26, 50, 36, '#4c8f37'], [72, 42, 38, '#528f39'], [114, 56, 28, '#3f7a2f'],
      [2, 62, 24, '#3a732b'], [44, 28, 28, '#5b9e40'], [86, 26, 26, '#5b9e40'],
    ];
    for (const [x, y, r, col] of blobs) {
      g.fillStyle = col;
      g.beginPath(); g.arc(x, y, r, 0, CONFIG.TAU); g.fill();
    }
    // Световые блики на листве
    g.fillStyle = 'rgba(150,205,95,0.45)';
    for (let i = 0; i < 16; i++) {
      const x = 8 + Utils.hash(i, 0, 9) * 126, y = 6 + Utils.hash(i, 1, 9) * 68;
      g.beginPath(); g.ellipse(x, y, 7 + Utils.hash(i, 2, 9) * 6, 4 + Utils.hash(i, 3, 9) * 3, -0.5, 0, CONFIG.TAU); g.fill();
    }
    // Листочки по контуру
    g.strokeStyle = 'rgba(40,85,30,0.5)';
    g.lineWidth = 1.6;
    for (let i = 0; i < 22; i++) {
      const a = Utils.hash(i, 4, 9) * CONFIG.TAU;
      const rr = 52 + Utils.hash(i, 5, 9) * 22;
      const x = 68 + Math.cos(a) * rr, y = 34 + Math.sin(a) * rr * 0.72;
      g.beginPath(); g.ellipse(x, y, 6, 3, a, 0, CONFIG.TAU); g.stroke();
    }
    // Редкие плоды-жёлуди в кроне
    for (let i = 0; i < 3; i++) {
      const x = 24 + i * 38 + Utils.hash(i, 6, 9) * 8, y = 34 + Utils.hash(i, 7, 9) * 30;
      g.fillStyle = '#d9932f'; g.beginPath(); g.arc(x, y, 4, 0, CONFIG.TAU); g.fill();
      g.fillStyle = '#7a4a1e'; g.beginPath(); g.ellipse(x, y - 4, 4, 2.2, 0, 0, CONFIG.TAU); g.fill();
    }
    g.restore();
  }

  function drawMushroom(g, x, y, s) {
    g.fillStyle = '#f2e8d5';
    g.fillRect(x - 2 * s, y - 4 * s, 4 * s, 7 * s);
    g.fillStyle = '#d9483b';
    g.beginPath(); g.ellipse(x, y - 5 * s, 8 * s, 5 * s, 0, Math.PI, 0); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.beginPath(); g.arc(x - 3 * s, y - 7 * s, 1.4 * s, 0, CONFIG.TAU); g.fill();
    g.beginPath(); g.arc(x + 3 * s, y - 6 * s, 1.2 * s, 0, CONFIG.TAU); g.fill();
  }

  // -------------------------------------------------------------------------
  //  ГЛАВНАЯ ОТРИСОВКА
  // -------------------------------------------------------------------------
  /**
   * @param {GameState} game
   * @param {object} ui { hover:{col,row}, pointer:{x,y}, selectedBuild, selectedTile, showAuras }
   */
  function draw(game, ui) {
    if (!ctx) return;
    const scaleX = canvas.width / W, scaleY = canvas.height / H;
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Тряска экрана
    let ox = 0, oy = 0;
    if (game.shake > 0) {
      const k = game.shake / game.shakeMax;
      const amp = CONFIG.SHAKE_AMP * k;
      ox = (Math.random() * 2 - 1) * amp;
      oy = (Math.random() * 2 - 1) * amp;
    }
    ctx.save();
    ctx.translate(ox, oy);

    // 1. Фон
    ctx.drawImage(bgCanvas, 0, 0, W, H);

    // 2. Ауры пугал (рисуем ПОД тайлами, полупрозрачно)
    drawAuras(game, ui);

    // 2.5. Слоты обороны (тонкие кружки — где можно ставить защиту)
    drawDefenseSlots(game, ui);

    // 3. Тайлы (кроме дерева)
    for (let r = 0; r < CONFIG.ROWS; r++) {
      for (let c = 0; c < CONFIG.COLS; c++) {
        const t = game.grid[r * CONFIG.COLS + c];
        if (t.type === TILE.TREE || t.type === TILE.EMPTY || t.type === TILE.PERIMETER) continue;
        if (t.type === TILE.PUMPKIN) drawPumpkinTile(c, r, t, game.time);
        else if (t.type === TILE.SCARECROW) drawScarecrow(c, r, t, game.time);
        else if (t.type === TILE.TRAP) drawTrap(c, r, t, game.time);
      }
    }

    // 4. Подсветка выбранной постройки / наведения
    drawTileHighlights(game, ui);

    // 5. Гусеницы (сортируем по Y, чтобы перекрытие было естественным)
    const cats = game.caterpillars;
    const sorted = cats.slice().sort((a, b) => a.y - b.y);
    for (const c of sorted) drawCaterpillar(c, game.time);

    // 6. Частицы
    for (const p of game.particles) drawParticle(p);

    // 7. Всплывающие тексты
    for (const f of game.floats) drawFloat(f);

    // 8. Превью постройки под курсором
    drawBuildPreview(game, ui);

    ctx.restore();

    // 9. Оверлеи-подсказки (не трясутся)
    if (ui.selectedBuild) drawPreviewTooltip(game, ui);
  }

  // -------------------------------------------------------------------------
  //  Ауры пугал и подсветка
  // -------------------------------------------------------------------------
  function drawAuras(game, ui) {
    const sel = ui.selectedTile;
    for (let i = 0; i < game.grid.length; i++) {
      const t = game.grid[i];
      if (t.type !== TILE.SCARECROW) continue;
      const c = i % CONFIG.COLS, r = (i / CONFIG.COLS) | 0;
      const cx = (c + 0.5) * T, cy = (r + 0.5) * T;
      const R = t.radius * T;
      const isSel = sel && sel.col === c && sel.row === r;
      const pulse = 0.05 * Math.sin(game.time * 2.5 + i);
      const g = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R);
      g.addColorStop(0, isSel ? 'rgba(255,240,160,0.16)' : 'rgba(255,235,150,0.07)');
      g.addColorStop(0.75, isSel ? 'rgba(255,220,120,0.12)' : 'rgba(255,220,120,0.05)');
      g.addColorStop(1, 'rgba(255,210,100,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, CONFIG.TAU); ctx.fill();
      // Пунктирная граница ауры
      ctx.save();
      ctx.strokeStyle = isSel ? 'rgba(255,230,140,0.75)' : 'rgba(255,230,140,0.22)';
      ctx.lineWidth = isSel ? 2 : 1.2;
      ctx.setLineDash([6, 7]);
      ctx.lineDashOffset = -game.time * 12;
      ctx.beginPath(); ctx.arc(cx, cy, R + pulse * R, 0, CONFIG.TAU); ctx.stroke();
      ctx.restore();
    }
  }

  // -------------------------------------------------------------------------
  //  Слоты обороны (показываем тонкими кружками на поле)
  // -------------------------------------------------------------------------
  function drawDefenseSlots(game, ui) {
    const defSelected = ui.selectedBuild === 'scarecrow' || ui.selectedBuild === 'trap';
    for (const [c, r] of CONFIG.DEFENSE_SLOTS) {
      const cx = (c + 0.5) * T, cy = (r + 0.5) * T;
      const R = 0.32 * T;
      const isOccupied = game.grid[r * CONFIG.COLS + c].type === TILE.SCARECROW || game.grid[r * CONFIG.COLS + c].type === TILE.TRAP;
      const alpha = isOccupied ? 0.15 : (defSelected ? 0.55 : 0.28);
      ctx.save();
      ctx.strokeStyle = 'rgba(120,200,110,' + alpha + ')';
      ctx.lineWidth = defSelected ? 2.2 : 1.5;
      ctx.setLineDash(defSelected ? [4, 4] : [3, 4]);
      ctx.lineDashOffset = defSelected ? -game.time * 8 : 0;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, CONFIG.TAU);
      ctx.stroke();
      // Маленькая точка в центре слота (если не занят)
      if (!isOccupied) {
        ctx.fillStyle = 'rgba(120,200,110,' + (defSelected ? 0.5 : 0.2) + ')';
        ctx.beginPath();
        ctx.arc(cx, cy, 2.5, 0, CONFIG.TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawTileHighlights(game, ui) {
    const sel = ui.selectedTile;
    if (sel && sel.col >= 0) {
      const t = game.tileAt(sel.col, sel.row);
      if (t && (t.type === TILE.SCARECROW || t.type === TILE.TRAP)) {
        const x = sel.col * T, y = sel.row * T;
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(x + 1, y + 1, T - 2, T - 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x + 2, y + 2, T - 4, T - 4);
        ctx.restore();
      }
    }
    if (ui.hover && ui.hover.col >= 0 && ui.hover.row >= 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(ui.hover.col * T + 1.5, ui.hover.row * T + 1.5, T - 3, T - 3);
      ctx.restore();
    }
  }

  // -------------------------------------------------------------------------
  //  ТЫКВА
  // -------------------------------------------------------------------------
  /** Рисует тыкву с центром (x,y) и радиусом R. stage 0..3, variant 0..1. */
  function drawPumpkinShape(g, x, y, R, stage, variant, t, opts) {
    opts = opts || {};
    const wob = opts.wobble || 0;
    // Цвет: незрелая — зеленовато-жёлтая, спелая — оранжевая
    const ripe = stage === STAGE.RIPE;
    let body, dark, light;
    if (stage === STAGE.SEED) { body = '#9cbf5f'; dark = '#6d8f3e'; light = '#c7e08c'; }
    else if (stage === STAGE.SMALL) { body = '#a9c94f'; dark = '#7a9a35'; light = '#d2e98a'; }
    else if (stage === STAGE.MEDIUM) { body = '#d9b23e'; dark = '#a37f26'; light = '#f4dc82'; }
    else { body = variant > 0.5 ? '#f2952f' : '#ec8624'; dark = '#bf5f10'; light = '#ffc063'; }

    // Тень
    g.fillStyle = 'rgba(20,40,10,0.22)';
    g.beginPath(); g.ellipse(x, y + R * 0.78, R * 1.05, R * 0.34, 0, 0, CONFIG.TAU); g.fill();

    // Стебель и лиана
    g.strokeStyle = COL.stem; g.lineWidth = Math.max(2, R * 0.16); g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, y - R * 0.85);
    g.quadraticCurveTo(x + R * 0.25, y - R * 1.25, x + R * 0.55, y - R * 1.15);
    g.stroke();
    if (R > 10) {
      g.fillStyle = COL.leaf;
      g.beginPath(); g.ellipse(x - R * 0.05, y - R * 0.15, R * 0.5, R * 0.32, -0.6, 0, CONFIG.TAU); g.fill();
    }

    // Тело: 5 долек-«шаров»
    const lobes = 5;
    for (let i = 0; i < lobes; i++) {
      const a = (i / lobes) * Math.PI - Math.PI / 2; // веер от -90° до +90°
      const lx = x + Math.cos(a) * R * 0.56;
      const ly = y + Math.sin(a) * R * 0.12;
      const lr = R * (0.52 + 0.18 * Math.cos(a));
      const gr = g.createRadialGradient(lx - lr * 0.25, ly - lr * 0.3, lr * 0.1, lx, ly, lr);
      gr.addColorStop(0, light);
      gr.addColorStop(0.55, body);
      gr.addColorStop(1, dark);
      g.fillStyle = gr;
      g.beginPath(); g.ellipse(lx, ly, lr * 0.72, lr, 0, 0, CONFIG.TAU); g.fill();
    }
    // Центральная долька поверх, чтобы сгладить стыки
    const cg = g.createRadialGradient(x - R * 0.2, y - R * 0.3, R * 0.1, x, y, R * 0.95);
    cg.addColorStop(0, light);
    cg.addColorStop(0.6, body);
    cg.addColorStop(1, dark);
    g.fillStyle = cg;
    g.beginPath(); g.ellipse(x, y, R * 0.78, R * 0.92, 0, 0, CONFIG.TAU); g.fill();

    // Бороздки
    g.strokeStyle = 'rgba(120,60,10,0.28)';
    g.lineWidth = Math.max(1, R * 0.055);
    for (let i = -1; i <= 1; i++) {
      g.beginPath();
      g.moveTo(x + i * R * 0.42, y - R * 0.82);
      g.quadraticCurveTo(x + i * R * 0.62, y, x + i * R * 0.42, y + R * 0.82);
      g.stroke();
    }
    // Черешок
    g.fillStyle = '#6b4a1e';
    g.beginPath(); g.ellipse(x, y - R * 0.92, R * 0.16, R * 0.26, 0, 0, CONFIG.TAU); g.fill();

    // Блик
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.beginPath(); g.ellipse(x - R * 0.34, y - R * 0.4, R * 0.22, R * 0.34, -0.5, 0, CONFIG.TAU); g.fill();

    // Звёздочка у спелой
    if (ripe && !opts.carried) {
      const tw = 0.5 + 0.5 * Math.sin((t || 0) * 4 + variant * 10);
      g.save();
      g.translate(x + R * 0.85, y - R * 0.85);
      g.rotate((t || 0) * 0.8);
      g.fillStyle = 'rgba(255,245,170,' + (0.45 + 0.5 * tw) + ')';
      star(g, 0, 0, R * 0.32, R * 0.13, 4);
      g.fill();
      g.restore();
    }
  }

  function star(g, x, y, R, r, n) {
    g.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * CONFIG.TAU - Math.PI / 2;
      const rr = i % 2 === 0 ? R : r;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
  }

  function drawPumpkinTile(c, r, tile, time) {
    const p = Utils.tileCenter(c, r);
    // Вспаханная земля под тыквой
    ctx.fillStyle = 'rgba(110,80,45,0.35)';
    ctx.beginPath(); ctx.ellipse(p.x, p.y + T * 0.30, T * 0.38, T * 0.15, 0, 0, CONFIG.TAU); ctx.fill();

    if (tile.stage === STAGE.SEED) {
      // Росток из земли
      const sw = 0.65 + 0.35 * Math.min(1, tile.grow / Math.max(0.1, CONFIG.PUMPKIN.growTimes[0]));
      ctx.fillStyle = COL.soil;
      ctx.beginPath(); ctx.ellipse(p.x, p.y + T * 0.22, T * 0.2, T * 0.09, 0, 0, CONFIG.TAU); ctx.fill();
      ctx.strokeStyle = COL.stem; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.x, p.y + T * 0.2); ctx.quadraticCurveTo(p.x - 2, p.y + T * 0.05, p.x + 2, p.y - T * 0.08 * sw); ctx.stroke();
      ctx.fillStyle = COL.leaf;
      ctx.beginPath(); ctx.ellipse(p.x - 7 * sw, p.y - T * 0.06 * sw, 8 * sw, 5 * sw, -0.6, 0, CONFIG.TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(p.x + 8 * sw, p.y - T * 0.08 * sw, 8 * sw, 5 * sw, 0.6, 0, CONFIG.TAU); ctx.fill();
      // Прогресс роста — тонкая дуга
      drawGrowRing(p.x, p.y + T * 0.34, tile, STAGE.SEED);
      return;
    }
    const R = tile.stage === STAGE.SMALL ? T * 0.20 : tile.stage === STAGE.MEDIUM ? T * 0.30 : T * 0.37;
    const bob = tile.stage === STAGE.RIPE ? Math.sin(time * 2 + c + r) * 1.2 : 0;
    drawPumpkinShape(ctx, p.x, p.y + T * 0.06 + bob, R, tile.stage, tile.variant, time);
    if (tile.stage < STAGE.RIPE) drawGrowRing(p.x, p.y + T * 0.40, tile, tile.stage);
  }

  /** Кольцо прогресса роста под тыквой (сектора от 0 до 1 стадии). */
  function drawGrowRing(x, y, tile, stage) {
    const need = CONFIG.PUMPKIN.growTimes[stage] || 1;
    const prog = Utils.clamp(tile.grow / need, 0, 1);
    ctx.save();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = Math.max(2, T * 0.06);
    ctx.beginPath(); ctx.arc(x, y, T * 0.14, 0, CONFIG.TAU); ctx.stroke();
    ctx.strokeStyle = stage >= 2 ? '#ffd54a' : '#c8ef7a';
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(x, y, T * 0.14, -Math.PI / 2, -Math.PI / 2 + CONFIG.TAU * prog); ctx.stroke();
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  //  ПУГАЛО
  // -------------------------------------------------------------------------
  function drawScarecrow(c, r, tile, time) {
    const p = Utils.tileCenter(c, r);
    const sway = Math.sin(time * 2.2 + c * 1.7) * 0.035;
    const hit = tile.anim > 0 ? tile.anim / 0.35 : 0; // 1 → 0 при «пугании» (без урона)
    ctx.save();
    ctx.translate(p.x, p.y + T * 0.34);
    ctx.scale(T / 64, T / 64); // фигурка рисуется в дизайн-тайлах 64 и уменьшена вместе с полем
    const TT = 64;
    // Тень
    ctx.fillStyle = 'rgba(20,40,10,0.25)';
    ctx.beginPath(); ctx.ellipse(0, 2, TT * 0.26, TT * 0.09, 0, 0, CONFIG.TAU); ctx.fill();
    ctx.rotate(sway);
    const s = 1 + hit * 0.12;

    // Столб
    ctx.fillStyle = COL.wood;
    ctx.fillRect(-4, -TT * 0.72, 8, TT * 0.74);
    ctx.fillStyle = COL.woodDark;
    ctx.fillRect(2, -TT * 0.72, 3, TT * 0.74);

    // Перекладина
    ctx.fillStyle = COL.wood;
    ctx.fillRect(-TT * 0.30, -TT * 0.50, TT * 0.60, 7);

    // Рукава-солома
    ctx.strokeStyle = '#e3c25a'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    for (const dir of [-1, 1]) {
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.moveTo(dir * (TT * 0.29), -TT * 0.47 + 3);
        ctx.lineTo(dir * (TT * 0.40), -TT * 0.47 + 3 + i * 5 + Math.sin(time * 5 + i) * 1.5);
        ctx.stroke();
      }
    }

    // Куртка (мешковина)
    ctx.fillStyle = '#5b7fb5';
    ctx.beginPath();
    ctx.moveTo(-TT * 0.18, -TT * 0.52);
    ctx.lineTo(TT * 0.18, -TT * 0.52);
    ctx.lineTo(TT * 0.21, -TT * 0.22);
    ctx.lineTo(-TT * 0.21, -TT * 0.22);
    ctx.closePath(); ctx.fill();
    // заплатка
    ctx.fillStyle = '#c98a4b';
    ctx.fillRect(-TT * 0.13, -TT * 0.40, TT * 0.11, TT * 0.09);
    // пуговицы
    ctx.fillStyle = '#f5e6b8';
    ctx.beginPath(); ctx.arc(0, -TT * 0.42, 2.2, 0, CONFIG.TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(0, -TT * 0.32, 2.2, 0, CONFIG.TAU); ctx.fill();

    // Голова
    ctx.fillStyle = '#e8c98f';
    ctx.beginPath(); ctx.arc(0, -TT * 0.64, TT * 0.155 * s, 0, CONFIG.TAU); ctx.fill();
    // Глаза-крестики / точки
    ctx.fillStyle = COL.ink;
    ctx.beginPath(); ctx.arc(-5, -TT * 0.66, 2.1, 0, CONFIG.TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(5, -TT * 0.66, 2.1, 0, CONFIG.TAU); ctx.fill();
    // Улыбка
    ctx.strokeStyle = COL.ink; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(0, -TT * 0.62, 5.5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    // Румянец
    ctx.fillStyle = 'rgba(220,90,70,0.35)';
    ctx.beginPath(); ctx.arc(-9, -TT * 0.60, 3, 0, CONFIG.TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(9, -TT * 0.60, 3, 0, CONFIG.TAU); ctx.fill();

    // Шляпа
    ctx.fillStyle = '#7b5a2c';
    ctx.beginPath(); ctx.ellipse(0, -TT * 0.76, TT * 0.24, TT * 0.065, 0, 0, CONFIG.TAU); ctx.fill();
    ctx.fillStyle = '#8f6a36';
    ctx.beginPath();
    ctx.moveTo(-TT * 0.13, -TT * 0.77);
    ctx.quadraticCurveTo(-TT * 0.11, -TT * 0.99, 0, -TT * 0.97);
    ctx.quadraticCurveTo(TT * 0.11, -TT * 0.99, TT * 0.13, -TT * 0.77);
    ctx.closePath(); ctx.fill();
    // Лента на шляпе — цвет/количество полосок по уровню
    const lvl = tile.level || 1;
    ctx.fillStyle = lvl >= 4 ? '#e94f37' : lvl === 3 ? '#d98a2b' : lvl === 2 ? '#4f9ad9' : '#c9b37a';
    ctx.fillRect(-TT * 0.128, -TT * 0.84, TT * 0.256, 5);
    // Звёздочки уровня над шляпой
    drawLevelStars(0, -TT * 1.20, lvl, CONFIG.SCARECROW.maxLevel); // локально над шляпой (раньше были мировые координаты под translate — звёздочки уезжали за поле)

    ctx.restore();

    // Мягкая волна «пугания» (визуально показывает радиус ауры в момент срабатывания)
    if (hit > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,240,150,' + (hit * 0.8) + ')';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.arc(p.x, p.y, (tile.radius || 1) * T * (0.55 + 0.45 * (1 - hit)), 0, CONFIG.TAU); ctx.stroke();
      ctx.restore();
    }
  }

  function drawLevelStars(x, y, lvl, max) {
    if (!lvl || lvl <= 1) return;
    const n = lvl, gap = 11;
    const startX = x - (n - 1) * gap / 2;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = '#ffe066';
      ctx.strokeStyle = 'rgba(80,50,0,0.6)';
      ctx.lineWidth = 1;
      star(ctx, startX + i * gap, y, 5, 2.2, 5);
      ctx.fill(); ctx.stroke();
    }
  }

  // -------------------------------------------------------------------------
  //  ЛОВУШКА-КАПКАН
  // -------------------------------------------------------------------------
  function drawTrap(c, r, tile, time) {
    const p = Utils.tileCenter(c, r);
    const armed = tile.charges > 0;
    const snap = tile.anim > 0 ? Math.sin((1 - tile.anim / 0.45) * Math.PI) : 0; // 0→1→0 при срабатывании
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(T / 64, T / 64); // фигурка рисуется в дизайн-тайлах 64 и уменьшена вместе с полем
    const TT = 64;

    // Земляная ямка
    ctx.fillStyle = 'rgba(70,50,30,0.45)';
    ctx.beginPath(); ctx.ellipse(0, TT * 0.14, TT * 0.42, TT * 0.22, 0, 0, CONFIG.TAU); ctx.fill();

    // Деревянное основание (круг)
    ctx.fillStyle = COL.woodDark;
    ctx.beginPath(); ctx.ellipse(0, TT * 0.12, TT * 0.38, TT * 0.19, 0, 0, CONFIG.TAU); ctx.fill();
    ctx.fillStyle = COL.wood;
    ctx.beginPath(); ctx.ellipse(0, TT * 0.08, TT * 0.36, TT * 0.17, 0, 0, CONFIG.TAU); ctx.fill();
    // доски
    ctx.strokeStyle = 'rgba(50,30,10,0.4)'; ctx.lineWidth = 1.5;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath(); ctx.moveTo(i * TT * 0.18, TT * 0.08 - TT * 0.15); ctx.lineTo(i * TT * 0.18, TT * 0.08 + TT * 0.15); ctx.stroke();
    }

    // Челюсти: 2 дуги с зубьями. При взводе раскрыты, при срабатывании схлопываются.
    const openAngle = armed ? 0.9 + Math.sin(time * 3 + c) * 0.04 + slipOffset(tile) : 0.12;
    const half = (openAngle * (1 - snap * 0.85)) * 0.9;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(0, TT * 0.06);
      ctx.rotate(side * half);
      // Дуга челюсти
      ctx.strokeStyle = armed ? COL.metal : '#7c848e';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, 0, TT * 0.28, side > 0 ? -Math.PI * 0.85 : Math.PI * 0.15, side > 0 ? -Math.PI * 0.15 : Math.PI * 0.85, side < 0);
      ctx.stroke();
      // Зубья
      ctx.fillStyle = armed ? COL.metalLight : '#a7aeb6';
      for (let i = 0; i < 5; i++) {
        const a = (side > 0 ? -Math.PI * 0.8 : -Math.PI * 0.2) + (i / 4) * (-side * Math.PI * 0.6);
        // Позиция на дуге — проще через параметр
        const ang = side > 0 ? (-Math.PI * 0.8 + (i / 4) * Math.PI * 0.6) : (Math.PI * 0.2 + (i / 4) * Math.PI * 0.6);
        void a;
        const bx = Math.cos(ang) * TT * 0.28, by = Math.sin(ang) * TT * 0.28;
        ctx.beginPath();
        ctx.moveTo(bx - 3, by - 3);
        ctx.lineTo(bx + Math.cos(ang) * 9, by + Math.sin(ang) * 9);
        ctx.lineTo(bx + 3, by + 3);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    // Пружина в центре
    ctx.fillStyle = armed ? '#8a949f' : '#5e666f';
    ctx.beginPath(); ctx.arc(0, TT * 0.08, 6, 0, CONFIG.TAU); ctx.fill();
    ctx.fillStyle = armed ? '#ffd54a' : '#6b4a1e';
    ctx.beginPath(); ctx.arc(0, TT * 0.08, 2.6, 0, CONFIG.TAU); ctx.fill();

    // Звёздочки уровня
    drawLevelStars(0, -TT * 0.40, tile.level || 1, CONFIG.TRAP.maxLevel);

    ctx.restore();

    // Индикатор зарядов/перезарядки внизу тайла
    const barW = T * 0.56, barH = 6;
    const bx = p.x - barW / 2, by = p.y + T * 0.33;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    roundRect(ctx, bx - 1, by - 1, barW + 2, barH + 2, 4); ctx.fill();
    if (armed) {
      // деления по зарядам
      for (let i = 0; i < tile.capacity; i++) {
        const w = barW / tile.capacity;
        ctx.fillStyle = i < tile.charges ? '#ffd54a' : 'rgba(255,255,255,0.15)';
        roundRect(ctx, bx + i * w + 1, by + 1, w - 2, barH - 2, 2); ctx.fill();
      }
    } else {
      // полоса перезарядки + компактная пиктограмма над капканом (без длинного текста,
      // чтобы надписи не налезали на соседние тайлы)
      const prog = tile.reload > 0 ? 1 - tile.reloadTimer / tile.reload : 1;
      ctx.fillStyle = '#5a9bd8';
      roundRect(ctx, bx + 1, by + 1, Math.max(2, (barW - 2) * Utils.clamp(prog, 0, 1)), barH - 2, 2); ctx.fill();
      // маленькие песочные часики (рисуем примитивами — без зависимости от шрифтовых эмодзи)
      // и оставшееся время до автоперезарядки
      const left = Math.max(0, Math.ceil(tile.reloadTimer || 0)) + 'с';
      ctx.save();
      ctx.font = 'bold 11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(20,15,8,0.85)'; ctx.lineWidth = 3;
      ctx.strokeText(left, p.x + 4, p.y - T * 0.30);
      ctx.fillStyle = '#bfe4ff';
      ctx.fillText(left, p.x + 4, p.y - T * 0.30);
      drawHourglass(ctx, p.x - 13, p.y - T * 0.30, 6.5);
      ctx.restore();
    }
  }

  /** Небольшое дрожание взведённой ловушки, чтобы она «читалась» как активная. */
  function slipOffset(tile) {
    return tile.charges > 0 ? Math.sin(tile.caughtTimer || 0) : 0;
  }

  /** Мини-песочные часики (пиктограмма перезарядки). */
  function drawHourglass(g, x, y, s) {
    g.save();
    g.translate(x, y);
    g.fillStyle = 'rgba(20,15,8,0.85)';
    g.fillRect(-s * 0.9 - 1, -s - 1, s * 1.8 + 2, 3.2);      // верхняя перекладина
    g.fillRect(-s * 0.9 - 1, s - 2.2, s * 1.8 + 2, 3.2);     // нижняя перекладина
    g.fillStyle = '#bfe4ff';
    g.beginPath();
    g.moveTo(-s * 0.75, -s + 1); g.lineTo(s * 0.75, -s + 1);
    g.lineTo(s * 0.12, 0); g.lineTo(s * 0.75, s - 1);
    g.lineTo(-s * 0.75, s - 1); g.lineTo(-s * 0.12, 0);
    g.closePath(); g.fill();
    g.fillStyle = '#ffd54a';                                  // песок внизу
    g.beginPath();
    g.moveTo(-s * 0.45, s - 2); g.lineTo(s * 0.45, s - 2); g.lineTo(0, s * 0.25);
    g.closePath(); g.fill();
    g.restore();
  }

  function roundRect(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  // -------------------------------------------------------------------------
  //  ГУСЕНИЦА
  // -------------------------------------------------------------------------
  function drawCaterpillar(cat, time) {
    const bodyCol = cat.fat ? COL.catFatA : COL.catA;
    const darkCol = cat.fat ? COL.catFatB : COL.catB;
    const bellyCol = cat.fat ? COL.catFatBelly : COL.catBelly;
    const r = cat.bodyR;

    // Тень под гусеницей
    ctx.fillStyle = 'rgba(20,40,10,0.25)';
    ctx.beginPath(); ctx.ellipse(cat.x, cat.y + r * 0.7, r * 1.5, r * 0.6, 0, 0, CONFIG.TAU); ctx.fill();

    // Тело: от хвоста к голове (чтобы голова была поверх)
    for (let i = cat.segments.length - 1; i >= 0; i--) {
      const seg = cat.segments[i];
      const k = i / (cat.segments.length - 1); // 0 — голова, 1 — хвост
      const rr = r * (1 - k * 0.42) * (0.92 + 0.08 * Math.sin(cat.wobble + i * 1.1));
      // Перпендикулярное покачивание — «гусеничная волна»
      const wave = Math.sin(cat.speedAnim * 0.9 + i * 1.25) * rr * 0.14;
      const ang = Math.atan2(seg.y - (cat.segments[Math.max(0, i - 1)].y), seg.x - (cat.segments[Math.max(0, i - 1)].x));
      const nx = -Math.sin(ang) * wave, ny = Math.cos(ang) * wave;
      const sx = seg.x + nx, sy = seg.y + ny;

      // Лапки (только у живых, не в стане — по бокам)
      if (i < cat.segments.length - 1) {
        const legSwing = Math.sin(cat.speedAnim * 1.8 + i * 1.9) * rr * 0.35;
        ctx.strokeStyle = darkCol;
        ctx.lineWidth = Math.max(1.5, rr * 0.22);
        ctx.lineCap = 'round';
        const px = -Math.cos(ang) * rr * 0.7, py = -Math.sin(ang) * rr * 0.7; // вбок
        ctx.beginPath();
        ctx.moveTo(sx - px * 0.8, sy - py * 0.8);
        ctx.lineTo(sx - px * 1.25 + (Math.cos(ang) * legSwing), sy - py * 1.25 + (Math.sin(ang) * legSwing));
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx + px * 0.8, sy + py * 0.8);
        ctx.lineTo(sx + px * 1.25 - (Math.cos(ang) * legSwing), sy + py * 1.25 - (Math.sin(ang) * legSwing));
        ctx.stroke();
      }

      // Сегмент
      const gr = ctx.createRadialGradient(sx - rr * 0.3, sy - rr * 0.35, rr * 0.1, sx, sy, rr);
      gr.addColorStop(0, cat.hitFlash > 0 ? '#ffffff' : bellyCol);
      gr.addColorStop(0.45, cat.hitFlash > 0 ? '#ffe0e0' : bodyCol);
      gr.addColorStop(1, darkCol);
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(sx, sy, rr, 0, CONFIG.TAU); ctx.fill();
      // Поперечная полоска
      if (i > 0 && i < cat.segments.length - 1) {
        ctx.strokeStyle = 'rgba(30,80,20,0.35)';
        ctx.lineWidth = Math.max(1, rr * 0.16);
        ctx.beginPath(); ctx.arc(sx, sy, rr * 0.72, ang - 1.2, ang + 1.2); ctx.stroke();
      }
    }

    // Голова
    const head = cat.segments[0];
    const ha = cat.angle;
    const hr = r * 1.05;
    // Рожки/усики
    ctx.strokeStyle = darkCol; ctx.lineWidth = Math.max(1.5, hr * 0.16); ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      const a = ha + s * 0.55;
      const bx = head.x + Math.cos(a) * hr * 0.8, by = head.y + Math.sin(a) * hr * 0.8;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a) * hr * 0.7, by + Math.sin(a) * hr * 0.7);
      ctx.stroke();
      ctx.fillStyle = '#f2d15a';
      ctx.beginPath(); ctx.arc(bx + Math.cos(a) * hr * 0.78, by + Math.sin(a) * hr * 0.78, hr * 0.18, 0, CONFIG.TAU); ctx.fill();
    }
    const hg = ctx.createRadialGradient(head.x - hr * 0.3, head.y - hr * 0.35, hr * 0.1, head.x, head.y, hr);
    hg.addColorStop(0, cat.hitFlash > 0 ? '#ffffff' : bellyCol);
    hg.addColorStop(0.5, cat.hitFlash > 0 ? '#ffe0e0' : bodyCol);
    hg.addColorStop(1, darkCol);
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.arc(head.x, head.y, hr, 0, CONFIG.TAU); ctx.fill();

    // Глаза (смотрят по направлению движения, косят при панике)
    const ex = Math.cos(ha), ey = Math.sin(ha);
    const px = -ey, py = ex; // перпендикуляр
    for (const s of [-1, 1]) {
      const bx = head.x + ex * hr * 0.42 + px * s * hr * 0.42;
      const by = head.y + ey * hr * 0.42 + py * s * hr * 0.42;
      ctx.fillStyle = cat.panic > 0 ? '#fff6c2' : '#ffffff';
      ctx.beginPath(); ctx.arc(bx, by, hr * 0.30, 0, CONFIG.TAU); ctx.fill();
      ctx.fillStyle = '#1c2a12';
      const look = cat.mode === 'carry' ? 0.05 : 0.10;
      ctx.beginPath(); ctx.arc(bx + ex * hr * look * 1.4, by + ey * hr * look * 1.4, hr * 0.15, 0, CONFIG.TAU); ctx.fill();
      if (cat.inFear) {
        // бровки домиком — испуг
        ctx.strokeStyle = '#1c2a12'; ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(bx - px * s * 3 - ex * 2, by - py * s * 3 - ey * 2);
        ctx.lineTo(bx + px * s * 3 - ex * 2, by + py * s * 3 - ey * 2);
        ctx.stroke();
      }
    }

    // Тыква на спине, если несёт
    if (cat.carrying) {
      const carrySeg = cat.segments[Math.min(2, cat.segments.length - 1)];
      const cr = r * (cat.fat ? 1.25 : 1.15);
      const wob = Math.sin(cat.speedAnim * 0.9) * 2;
      drawPumpkinShape(ctx, carrySeg.x, carrySeg.y - cr * 0.95 + wob, cr, cat.carrying.stage, cat.carrying.variant, time, { carried: true });
      // лямки
      ctx.strokeStyle = 'rgba(90,60,30,0.7)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(carrySeg.x - cr * 0.6, carrySeg.y - cr * 0.2); ctx.lineTo(carrySeg.x - cr * 0.3, carrySeg.y + r * 0.4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(carrySeg.x + cr * 0.6, carrySeg.y - cr * 0.2); ctx.lineTo(carrySeg.x + cr * 0.3, carrySeg.y + r * 0.4); ctx.stroke();
    }

    // Полоска HP (если повреждена или жирная)
    if (cat.hp < cat.maxHp || cat.fat) {
      const bw = Math.max(20, r * 3.2), bh = 5;
      const bx = cat.x - bw / 2, by = cat.y - hr - hr * 1.1;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      roundRect(ctx, bx - 1, by - 1, bw + 2, bh + 2, 3); ctx.fill();
      const frac = Utils.clamp(cat.hp / cat.maxHp, 0, 1);
      ctx.fillStyle = frac > 0.55 ? '#7ed957' : frac > 0.28 ? '#ffd54a' : '#ff5a47';
      roundRect(ctx, bx, by, bw * frac, bh, 2.5); ctx.fill();
    }

    // Стан (капкан): звёздочки над головой
    if (cat.stun > 0) {
      for (let i = 0; i < 3; i++) {
        const a = time * 5 + i * (CONFIG.TAU / 3);
        ctx.fillStyle = '#ffe066';
        star(ctx, head.x + Math.cos(a) * hr * 1.7, head.y - hr - hr * 0.9 + Math.sin(a) * 4, 4.5, 1.8, 4);
        ctx.fill();
      }
    }
    // Испуг/паника: капелька пота
    if (cat.panic > 0 && cat.stun <= 0) {
      ctx.fillStyle = 'rgba(130,200,255,0.9)';
      ctx.beginPath();
      ctx.moveTo(head.x + hr * 0.9, head.y - hr * 1.1);
      ctx.quadraticCurveTo(head.x + hr * 1.45, head.y - hr * 0.6, head.x + hr * 0.9, head.y - hr * 0.45);
      ctx.quadraticCurveTo(head.x + hr * 0.35, head.y - hr * 0.6, head.x + hr * 0.9, head.y - hr * 1.1);
      ctx.fill();
    }
  }

  // -------------------------------------------------------------------------
  //  ЧАСТИЦЫ И ТЕКСТ
  // -------------------------------------------------------------------------
  function drawParticle(p) {
    const a = Utils.clamp(p.life / p.maxLife, 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    if (p.shape === 'square') {
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    } else {
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, CONFIG.TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawFloat(f) {
    const a = Utils.clamp(f.life / (f.maxLife * 0.5), 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.font = '800 ' + f.size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(30,20,10,0.85)';
    ctx.lineWidth = 4;
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
    ctx.restore();
  }

  // -------------------------------------------------------------------------
  //  ПРЕВЬЮ ПОСТРОЙКИ ПОД КУРСОРОМ
  // -------------------------------------------------------------------------
  function drawBuildPreview(game, ui) {
    if (!ui.selectedBuild || !ui.hover || ui.hover.col < 0) return;
    const { col, row } = ui.hover;
    if (!Utils.inBounds(col, row)) return;
    const chk = game.canPlace(ui.selectedBuild, col, row);
    const x = col * T, y = row * T;
    const p = Utils.tileCenter(col, row);

    ctx.save();
    // Подсветка тайла
    ctx.fillStyle = chk.ok ? 'rgba(120,255,120,0.30)' : 'rgba(255,70,60,0.32)';
    ctx.fillRect(x, y, T, T);
    ctx.strokeStyle = chk.ok ? '#8dff8d' : '#ff5a4f';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 2, y + 2, T - 4, T - 4);

    // Для пугала: в режиме выбора показываем запретную зону вокруг дерева
    // (тайлы, где пугало ставить нельзя — красная штриховка).
    if (ui.selectedBuild === 'scarecrow') {
      // Быстрая локальная проверка «можно ли сюда пугало» без canPlace(): слот обороны,
      // пустой тайл внутреннего поля и достаточная дистанция от дерева. (Полный canPlace
      // с BFS по всем тайлам каждый кадр был бы слишком дорог.)
      const canPlaceScarecrowHere = (cc, rr) => {
        const tt = game.tileAt(cc, rr);
        return !!tt && tt.type === TILE.EMPTY && canPlaceDefenseHere(cc, rr) &&
          CONFIG.DEFENSE_SLOTS.some(s => s[0] === cc && s[1] === rr);
      };
      ctx.save();
      ctx.fillStyle = 'rgba(255,80,60,0.13)';
      for (let rr = 0; rr < CONFIG.ROWS; rr++) {
        for (let cc = 0; cc < CONFIG.COLS; cc++) {
          if (canPlaceScarecrowHere(cc, rr)) continue;
          const t2 = game.tileAt(cc, rr);
          if (t2 && t2.type !== TILE.TREE && t2.type !== TILE.EMPTY) continue;
          ctx.fillRect(cc * T + 1, rr * T + 1, T - 2, T - 2);
        }
      }
      ctx.restore();
    }

    // Призрак постройки
    ctx.globalAlpha = 0.75;
    if (ui.selectedBuild === 'scarecrow') {
      // радиус ауры
      const R = CONFIG.SCARECROW.levels[0].radius * T;
      ctx.strokeStyle = chk.ok ? 'rgba(255,240,150,0.85)' : 'rgba(255,120,100,0.7)';
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, CONFIG.TAU); ctx.stroke();
      ctx.setLineDash([]);
      drawScarecrow(col, row, { level: 1, anim: 0 }, game.time);
    } else if (ui.selectedBuild === 'trap') {
      drawTrap(col, row, { level: 1, charges: 1, capacity: 1, reload: 1, reloadTimer: 0, anim: 0 }, game.time);
    } else if (ui.selectedBuild === 'pumpkin') {
      drawPumpkinShape(ctx, p.x, p.y + T * 0.06, T * 0.2, STAGE.SEED === 0 ? 0 : 1, 0.5, game.time);
    }
    ctx.restore();
  }

  function drawPreviewTooltip(game, ui) {
    if (!ui.selectedBuild || !ui.hover || ui.hover.col < 0) return;
    const { col, row } = ui.hover;
    if (!Utils.inBounds(col, row)) return;
    const chk = game.canPlace(ui.selectedBuild, col, row);
    let text = chk.ok ? 'Можно поставить' : chk.reason;
    let color = chk.ok ? '#b8f28a' : '#ff9a8f';
    if (chk.ok) {
      const price = game.priceOf(ui.selectedBuild);
      if (price === 0) text = 'Бесплатно (запас) — можно ставить';
      else text = 'Можно поставить · ' + price + ' ' + Utils.plural(price, 'монета', 'монеты', 'монет');
    }
    const p = Utils.tileCenter(col, row);
    ctx.save();
    ctx.font = '700 14px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const tw = ctx.measureText(text).width + 20;
    let bx = p.x - tw / 2;
    let by = p.y - T * 0.5 - 34;
    bx = Utils.clamp(bx, 6, W - tw - 6);
    if (by < 6) by = p.y + T * 0.5 + 8;
    ctx.fillStyle = 'rgba(20,16,10,0.88)';
    roundRect(ctx, bx, by, tw, 28, 8); ctx.fill();
    ctx.strokeStyle = chk.ok ? 'rgba(150,240,130,0.7)' : 'rgba(255,110,95,0.8)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, bx, by, tw, 28, 8); ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + 10, by + 15);
    ctx.restore();
  }

  return { init, resize, toWorld, draw, LOGICAL_W: W, LOGICAL_H: H };
})();
