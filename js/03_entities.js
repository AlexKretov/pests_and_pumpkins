// ============================================================================
//  03_entities.js — СУЩНОСТИ: гусеница, всплывающий текст, частица
//  Вся логика движения/состояний гусеницы живёт здесь; игровые события
//  (кража, смерть, спавн) она сообщает через методы Game.*.
// ============================================================================

let __nextCatId = 1;

class Caterpillar {
  /**
   * @param {object} opts { wave, hp, speed, fat, spawnX, spawnY }
   */
  constructor(opts) {
    this.id = __nextCatId++;
    this.fat = !!opts.fat;
    this.maxHp = Math.max(1, Math.round(opts.hp));
    this.hp = this.maxHp;
    this.baseSpeed = opts.speed * (this.fat ? CONFIG.CAT.fatSpeedMul : 1); // тайлов/сек

    // Старт — в дупле (внутри дерева), чуть «выползает» из него по первому движению.
    this.x = opts.spawnX;
    this.y = opts.spawnY;
    this.angle = 0;

    // Цепочка сегментов тела (индекс 0 — голова). Обновляется «догонянием» головы.
    // Фигурки уменьшены вместе с полем: размеры тела — от базовых 64px-тайлов,
    // умноженные на масштаб тайла (48/64).
    const figScale = CONFIG.TILE / 64;
    this.segCount = 6;
    this.segSpacing = (this.fat ? 10 : 7.5) * figScale;
    this.bodyR = (this.fat ? 11.5 : 8.5) * figScale;
    this.segments = [];
    for (let i = 0; i < this.segCount; i++) this.segments.push({ x: this.x, y: this.y });

    this.mode = 'seek';       // seek | grab | carry | burrow
    this.path = [];
    this.pathIdx = 0;
    this.targetCol = -1;
    this.targetRow = -1;
    this.grabTimer = 0;
    this.carrying = null;     // { stage, grow, variant }

    this.stun = 0;            // обездвижена (капкан)
    this.panic = 0;           // визуальный «испуг» после пугания (капелька пота, брови); на движение не влияет
    this.hitFlash = 0;
    this.slowMul = 1;         // множитель скорости от ауры страха (ставит Game)
    this.inFear = false;      // находится ли в ауре пугала
    this.fearTime = 0;        // сколько секунд подряд гусеница не может взять тыкву из-за ауры (пугало её «отпугивает»)
    this.retreating = false;  // отступает от пугала (бежит на безопасный тайл вне аур), не перецеливается по дороге
    this.fleeing = false;     // сейчас в отступлении (режим 'flee')
    this.trailTimer = 0;
    this.repathTimer = 0;
    this.dangerCheckTimer = 0; // как часто проверять, не ведёт ли маршрут в опасный тайл
    this.flankSide = null;     // 'top' | 'bottom' — гусеница обходит поле по краю (или null — идёт напрямик)
    this.pathVersion = -1;    // версия карты, под которую посчитан маршрут
    this.wobble = Math.random() * 10;
    this.dead = false;        // помечена на удаление (убита или сбежала)
    this.removed = false;     // уже удалена из массива (защита от двойной обработки)
    this.speedAnim = 0;       // фаза «ползания» для анимации лапок/покачивания
  }

  get col() { return Utils.clamp(Math.floor(this.x / CONFIG.TILE), 0, CONFIG.COLS - 1); }
  get row() { return Utils.clamp(Math.floor(this.y / CONFIG.TILE), 0, CONFIG.ROWS - 1); }

  // -------------------------------------------------------------------------
  //  Маршрутизация
  // -------------------------------------------------------------------------

  /**
   * Строит маршрут к тыкве. true — если путь найден.
   *
   * Гусеницы не ходят «гуськом» за одной тыквой и обходят опасные места:
   *   1) сначала пытаемся выбрать «свободную» тыкву, на которую не нацелена другая
   *      гусеница (чтобы не выстраиваться в очередь перед ловушкой);
   *   2) тайлы, где недавно уничтожили гусеницу (там капкан), обходим, если есть обход;
   *   3) opts.exclude — множество тайлов-тыкв «c,r», которые нельзя брать целью
   *      (используется, когда гусеница увидела гибель соседки и ищет другую тыкву).
   */
  repathToPumpkin(opts) {
    opts = opts || {};
    this.flankSide = null; // прямой маршрут (обход по краю применяет только спавн — applyFlankRoute)
    const avoid = Game.dangerSet ? Game.dangerSet() : null;
    const exclude = opts.exclude || null;
    let res = null;

    // 1) Свободные тыквы: те, на которые не нацелена ни одна другая гусеница.
    const claimed = Game.claimedPumpkinKeys ? Game.claimedPumpkinKeys(this) : null;
    if (claimed && claimed.size) {
      const ex1 = new Set(claimed);
      if (exclude) for (const k of exclude) ex1.add(k);
      res = findPathToNearestPumpkin(this.col, this.row, { exclude: ex1, avoid });
    }
    // 2) Любая тыква, кроме явно исключённых.
    if (!res && exclude && exclude.size) {
      res = findPathToNearestPumpkin(this.col, this.row, { exclude, avoid });
    }
    // 3) Запасной вариант — обычный ближайший путь (иначе гусеница могла бы зависнуть).
    if (!res) res = findPathToNearestPumpkin(this.col, this.row, { avoid });

    this.pathVersion = Game.gridVersion;
    if (res && res.onTarget) {
      // Гусеница уже стоит на тайле тыквы — сразу хватаем.
      this.path = [];
      this.pathIdx = 0;
      this.targetCol = res.targetCol;
      this.targetRow = res.targetRow;
      this.mode = 'grab';
      this.grabTimer = CONFIG.CAT.stealTime;
      return true;
    }
    if (!res || res.path.length === 0) {
      // До тыкв не добраться: если это из-за «кармана» из построек — уходим в дупло,
      // прокапываясь под заборами (иначе гусеница зависла бы навсегда).
      this.beginBurrow(0);
      return false;
    }
    this.path = res.path;
    this.pathIdx = 0;
    this.targetCol = res.targetCol;
    this.targetRow = res.targetRow;
    // Если гусеница уже стоит на тайле тыквы-цели — сразу переходим к захвату.
    if (this.path.length === 0) { this.mode = 'grab'; this.grabTimer = CONFIG.CAT.stealTime; }
    else this.mode = 'seek';
    return true;
  }

  /**
   * Строит обходной маршрут к уже выбранной тыкве через заданную сторону края поля:
   * гусеница выходит на кольцевую тропу у дупла (верх или низ), идёт по ней вдоль
   * края до тайла напротив своей тыквы и заходит на неё сверху/снизу — с неожиданной
   * стороны, а не напрямик через центр. Возвращает путь [[c,r],...] или null.
   */
  buildFlankPath(side, avoid) {
    if (this.targetCol < 0 || this.targetRow < 0) return null;
    const top = side === 'top';
    // Точка выхода на тропу у дупла: сверху — первый тайл тропы восточнее дерева,
    // снизу — нижний тайл в колонке дупла.
    const entryCol = top ? 3 : CONFIG.HOLE.col;
    const entryRow = top ? 0 : CONFIG.ROWS - 1;
    // Тайл тропы напротив тыквы (целевой колонки).
    const aboveCol = Utils.clamp(this.targetCol, 1, CONFIG.COLS - 2);
    const aboveRow = entryRow;
    const toEntry = findPathToTile(this.col, this.row, entryCol, entryRow, { avoid });
    if (!toEntry) return null;
    // Участок вдоль тропы: все тайлы по краю поля от выхода до «своей» колонки.
    const ring = [];
    const dir = Math.sign(aboveCol - entryCol);
    for (let c = entryCol + dir; dir !== 0 && c !== aboveCol + dir; c += dir) ring.push([c, aboveRow]);
    // Финальный заход с тропы на тыкву.
    const rest = findPathToTile(aboveCol, aboveRow, this.targetCol, this.targetRow, { avoid });
    if (!rest) return null;
    return toEntry.path.concat(ring, rest.path);
  }

  /**
   * Пытается заменить прямой маршрут обходным по краю поля (вызывается при спавне
   * для части гусениц — см. CONFIG.CAT.flankChance). Сторона выбирается случайно;
   * если выбранный обход слишком длинный, пробуем другой, а если и он длинный —
   * остаёмся идти напрямик. Цель (тыква) при этом не меняется.
   */
  applyFlankRoute() {
    if (this.dead || this.carrying || this.mode !== 'seek' || !this.path.length) return false;
    const avoid = Game.dangerSet ? Game.dangerSet() : null;
    const preferred = Math.random() < 0.5 ? 'top' : 'bottom';
    const sides = [preferred, preferred === 'top' ? 'bottom' : 'top'];
    for (const side of sides) {
      const p = this.buildFlankPath(side, avoid);
      if (p && p.length > this.path.length && p.length <= this.path.length + CONFIG.CAT.flankMaxExtra) {
        this.path = p;
        this.pathIdx = 0;
        this.flankSide = side;
        return true;
      }
    }
    this.flankSide = null;
    return false;
  }

  /**
   * Гусеница увидела, что рядом (в радиусе CONFIG.CAT.witnessRadius клеток) уничтожили
   * другую гусеницу. Она бросает прежнюю цель и выбирает ДРУГУЮ тыкву — не ту, к которой
   * ползла, и не ту, к которой ползла погибшая, — а место гибели обходит стороной.
   * Если других тыкв нет (или до них не добраться), остаётся прежний план.
   */
  witnessDeath(deadCat) {
    if (this.dead || this.carrying) return;
    if (this.mode !== 'seek' && this.mode !== 'grab') return; // с тыквой/в бегах цель не меняем
    const exclude = new Set();
    const addIfPumpkin = (c, r) => {
      if (c < 0 || r < 0) return;
      const t = Game.tileAt(c, r);
      if (t && t.type === TILE.PUMPKIN) exclude.add(c + ',' + r);
    };
    // Своя прежняя цель.
    addIfPumpkin(this.targetCol, this.targetRow);
    // Тыква, к которой ползла погибшая (если она вообще куда-то ползла).
    if (deadCat && deadCat !== this) addIfPumpkin(deadCat.targetCol, deadCat.targetRow);

    this.panic = Math.max(this.panic, 0.8); // визуально «струсила»
    this.repathToPumpkin({ exclude });
    this.dangerCheckTimer = 0;
  }

  /** Строит маршрут к дуплу (для возврата с тыквой). */
  repathToHole(ignoreTowers) {
    const res = findPathToHole(this.col, this.row, ignoreTowers);
    this.pathVersion = Game.gridVersion;
    if (!res) return false;
    this.path = res;
    this.pathIdx = 0;
    return true;
  }

  /**
   * Отступление от пугала: ищем ближайший тайл вне всех аур страха и бежим туда.
   * Если безопасных тайлов нет вовсе (всё поле в аурах) — уходим в дупло «прокопкой».
   */
  startFlee() {
    if (this.carrying) {
      const dropped = Game.dropPumpkinNear(this.x, this.y, this.carrying, this.col, this.row);
      if (dropped) this.carrying = null;
    }
    const safePath = findPathToSafeTile(this.col, this.row);
    this.pathVersion = Game.gridVersion;
    if (safePath && safePath.length > 0) {
      this.mode = 'flee';
      this.fleeing = true;
      this.retreating = false;
      this.path = safePath;
      this.pathIdx = 0;
      return;
    }
    // Безопасного места нет — удираем в дупло (без кражи, если лапы пусты).
    this.mode = 'burrow';
    this.fleeing = false;
    this.retreating = true;
    this.repathToHole(true);
  }

  /** Аварийный режим: гусеница «прокапывается» к дуплу сквозь постройки. */
  beginBurrow() {
    if (this.mode === 'burrow') return;
    this.mode = 'burrow';
    this.repathToHole(true);
  }

  /** Пересчёт маршрута после изменения карты или потери цели. */
  revalidatePath() {
    if (this.mode === 'flee') {
      // Во время отступления пересчитываем только если следующий узел перекрыт или
      // путь кончился; иначе просто добегаем до безопасного тайла.
      if (this.pathIdx >= this.path.length || !this.isNodePassable(this.path[this.pathIdx])) {
        this.startFlee();
      }
      return;
    }
    if (this.mode === 'burrow') {
      // «Сдалась и убегает» — цель одна: дупло. Не перецеливается.
      if (this.retreating) { this.repathToHole(true); return; }
      // Если на поле снова появились доступные тыквы (игрок посадил/уронил) — выходим из «прокопки».
      if (!this.carrying && findPathToNearestPumpkin(this.col, this.row)) { this.repathToPumpkin(); return; }
      // Игрок мог снести постройку и открыть проход — пробуем обычный путь, иначе копаем.
      if (!this.repathToHole(false)) this.repathToHole(true);
      return;
    }
    if (this.mode === 'carry') {
      // Проверяем, не перекрыл ли игрок следующий узел возврата.
      const nextBlocked = this.pathIdx < this.path.length && !this.isNodePassable(this.path[this.pathIdx]);
      if (nextBlocked || this.pathIdx >= this.path.length) {
        if (!this.repathToHole(false)) this.beginBurrow();
      }
      return;
    }
    // seek / grab: цель могла исчезнуть (её забрали или продали)
    if (this.mode === 'grab') {
      const t = Game.tileAt(this.targetCol, this.targetRow);
      if (!t || t.type !== TILE.PUMPKIN) { this.repathToPumpkin(); }
      return;
    }
    this.repathToPumpkin();
  }

  /** Можно ли войти в узел пути (для проверки возврата). Дупло — всегда можно. */
  isNodePassable(node) {
    const c = node[0], r = node[1];
    if (c === CONFIG.HOLE.col && r === CONFIG.HOLE.row) return true;
    const t = Game.grid[Utils.idx(c, r)];
    // Капкан проходим (срабатывает при наступании), пугало и дерево — стены.
    if (t.type === TILE.EMPTY || t.type === TILE.PUMPKIN || t.type === TILE.TRAP || t.type === TILE.PERIMETER) return true;
    return this.mode === 'burrow'; // в режиме «прокопки» стены не преграда
  }

  // -------------------------------------------------------------------------
  //  Боевые эффекты
  // -------------------------------------------------------------------------

  /** Нанести урон. Возвращает true, если гусеница погибла. */
  damage(amount, source) {
    if (this.dead) return false;
    this.hp -= amount;
    this.hitFlash = 0.12;
    Game.onCaterpillarDamaged(this, amount);
    if (this.hp <= 0) {
      this.hp = 0;
      this.die(source || 'damage');
      return true;
    }
    return false;
  }

  die(source) {
    if (this.dead) return;
    this.dead = true;
    // Убита с тыквой на спине — тыква падает на землю (стадия сохраняется).
    if (this.carrying) {
      Game.dropPumpkinNear(this.x, this.y, this.carrying, this.col, this.row);
      this.carrying = null;
    }
    Game.onCaterpillarDied(this, source);
  }

  stunFor(sec) { this.stun = Math.max(this.stun, sec); }

  /**
   * Попадание под «пугание» пугала. Пугало НЕ наносит урон — только отпугивает:
   * гусеница пугается (визуал), бросает тыкву (если несла) и не может взять новую.
   * Убивают только ловушки.
   */
  scare(panicTime) {
    if (this.dead) return;
    // В панике гусеница бросает тыкву (если есть куда её положить).
    if (this.carrying) {
      const dropped = Game.dropPumpkinNear(this.x, this.y, this.carrying, this.col, this.row);
      if (dropped) {
        this.carrying = null;
        if (this.mode === 'carry') { this.mode = 'seek'; this.repathToPumpkin(); }
      }
    }
    this.panic = Math.max(this.panic, panicTime);
    // ВАЖНО: здесь намеренно нет damage() — пугала не убивают.
  }

  // -------------------------------------------------------------------------
  //  Обновление (вызывается на фиксированном шаге dt)
  // -------------------------------------------------------------------------

  update(dt) {
    if (this.dead) return;

    // Таймеры
    if (this.hitFlash > 0) this.hitFlash -= dt;
    if (this.panic > 0) this.panic -= dt;
    this.wobble += dt * 6;
    this.speedAnim += dt * (this.stun > 0 ? 0 : 10);

    // «Страх»: если гусеницу держат в ауре пугала и она не может взять тыкву, она отступает
    // на ближайший тайл ВНЕ аур (отбегает от пугала). Оттуда снова идёт к тыкве — так пугало
    // «отпугивает» и не даёт обчистить тыкву, пока стоит, но гусеница не исчезает и её всё
    // равно нужно убить капканами (волна не закончится, пока гусеницы живы).
    if (this.inFear && !this.dead) {
      const patience = CONFIG.CAT.fearGiveUp * (this.fat ? 1.5 : 1);
      if (this.mode !== 'carry' && this.mode !== 'burrow' && this.mode !== 'flee') {
        this.fearTime += dt;
        if (this.fearTime >= patience) {
          this.fearTime = 0;
          this.startFlee();
        }
      } else {
        this.fearTime = 0;
      }
    } else if (!this.inFear && this.fearTime > 0) {
      this.fearTime = Math.max(0, this.fearTime - dt * 2); // вне ауры «страх» быстро проходит
    }

    if (this.stun > 0) {
      this.stun -= dt;
      this.updateSegments(dt, 0);
      return;
    }

    // Карта изменилась — маршрут мог устареть. Пересчитываем НЕМЕДЛЕННО (важно для
    // «прокопки»: иначе гусеница секунду стоит в раздумьях и выглядит зависшей).
    // Дорого это не стоит: gridVersion меняется только при действиях игрока/кражах.
    if (this.pathVersion !== Game.gridVersion) {
      this.revalidatePath();
      if (this.pathIdx < this.path.length && !this.isNodePassable(this.path[this.pathIdx])) this.revalidatePath();
    }

    // Страховка от застревания: если долго не движемся в режиме seek/grab — пересчёт.
    if (this.mode === 'seek' && this.pathIdx >= this.path.length) this.repathToPumpkin();

    // Периодически проверяем, не ведёт ли маршрут в опасный тайл (там недавно погибла
    // гусеница — например, сработал капкан). Если да и есть обход — пересчитываем маршрут,
    // чтобы гусеницы не ползли гуськом в одну и ту же ловушку.
    this.dangerCheckTimer -= dt;
    if (this.dangerCheckTimer <= 0) {
      this.dangerCheckTimer = 0.3;
      if (this.mode === 'seek' && !this.carrying && Game.dangerSet) {
        const danger = Game.dangerSet();
        if (danger && danger.size) {
          let hit = false;
          const end = Math.min(this.path.length, this.pathIdx + 4);
          for (let i = this.pathIdx; i < end; i++) {
            const n = this.path[i];
            if (danger.has(n[0] + ',' + n[1])) { hit = true; break; }
          }
          if (hit) this.repathToPumpkin();
        }
      }
    }

    // Замедление от ауры страха уже учтено в slowMul (его выставляет Game._applyFearAuras).
    // Внутри ауры гусеница не паникует и не пятится: она медленно ползёт к цели и не может
    // взять тыкву (см. режим 'grab'). Паника — только визуал (капелька пота, брови).
    // «Сдавшаяся» (retreating) гусеница удирает в дупло на полной скорости и не тормозит.
    const fleeingNow = this.mode === 'flee' || this.retreating;
    const pxPerSec = this.baseSpeed * CONFIG.TILE * (fleeingNow ? 1.15 : this.slowMul);
    const speedMul = 1;

    switch (this.mode) {
      case 'seek': {
        if (this.pathIdx >= this.path.length) { this.repathToPumpkin(); break; }
        const node = this.path[this.pathIdx];
        const tx = (node[0] + 0.5) * CONFIG.TILE, ty = (node[1] + 0.5) * CONFIG.TILE;
        const arrived = this.moveToward(tx, ty, pxPerSec * speedMul, dt);
        if (arrived) {
          const isLast = this.pathIdx === this.path.length - 1;
          if (isLast) {
            const t = Game.tileAt(node[0], node[1]);
            if (t && t.type === TILE.PUMPKIN) {
              this.targetCol = node[0]; this.targetRow = node[1];
              this.mode = 'grab';
              this.grabTimer = CONFIG.CAT.stealTime;
            } else {
              this.repathToPumpkin();
            }
          } else {
            this.pathIdx++;
          }
        }
        break;
      }
      case 'grab': {
        // Стоим на тыкве и «откусываем» её. В ауре страха взять нельзя — ждём, пока «страх»
        // не заставит отступить (см. блок «Страх» выше).
        const t = Game.tileAt(this.targetCol, this.targetRow);
        if (!t || t.type !== TILE.PUMPKIN) { this.mode = 'seek'; this.repathToPumpkin(); break; }
        if (this.inFear) { this.grabTimer = Math.max(this.grabTimer, CONFIG.CAT.stealTime * 0.5); break; }
        this.grabTimer -= dt;
        if (this.grabTimer <= 0) {
          const data = Game.takePumpkin(this.targetCol, this.targetRow);
          if (data) {
            this.carrying = data;
            this.mode = 'carry';
            // Возврат: обратный путь до дупла.
            const back = [];
            for (let i = this.path.length - 2; i >= 0; i--) back.push(this.path[i]);
            back.push([CONFIG.HOLE.col, CONFIG.HOLE.row]);
            this.path = back;
            this.pathIdx = 0;
            this.pathVersion = Game.gridVersion;
            Game.onPumpkinGrabbed(this);
          } else {
            this.mode = 'seek'; this.repathToPumpkin();
          }
        }
        break;
      }
      case 'flee': {
        // Бежим на безопасный тайл. Добежали (или тайл уже безопасен) — снова идём к тыкве.
        if (this.pathIdx >= this.path.length || !this.inFear) { this.fleeing = false; this.repathToPumpkin(); break; }
        const node = this.path[this.pathIdx];
        const tx = (node[0] + 0.5) * CONFIG.TILE, ty = (node[1] + 0.5) * CONFIG.TILE;
        if (this.moveToward(tx, ty, pxPerSec * 1.15, dt)) {
          this.pathIdx++;
          if (this.pathIdx >= this.path.length) { this.fleeing = false; this.repathToPumpkin(); }
        }
        break;
      }
      case 'carry':
      case 'burrow': {
        if (this.pathIdx >= this.path.length) {
          // Дошли до дупла.
          this.escapeIntoHole();
          break;
        }
        const node = this.path[this.pathIdx];
        const tx = (node[0] + 0.5) * CONFIG.TILE, ty = (node[1] + 0.5) * CONFIG.TILE;
        const mul = (this.mode === 'carry' ? CONFIG.CAT.carrySpeedMul : 1) * (this.mode === 'burrow' ? 0.9 : 1);
        if (this.moveToward(tx, ty, pxPerSec * mul, dt)) {
          const isHole = node[0] === CONFIG.HOLE.col && node[1] === CONFIG.HOLE.row;
          if (isHole) this.escapeIntoHole();
          else {
            this.pathIdx++;
            // Гусеница в режиме «прокопки» может оказаться внутри пугала/капкана: выталкиваем
            // её на соседний проходимый тайл.
            const tn = Game.tileAt(node[0], node[1]);
            if (tn && (tn.type === TILE.SCARECROW || tn.type === TILE.TRAP)) {
              Game.ejectFromTile(this, node[0], node[1]);
            }
          }
        }
        break;
      }
    }

    this.updateSegments(dt, pxPerSec * speedMul);
    this.emitTrail(dt);
  }

  /** Плавное движение к точке. Возвращает true по прибытии. */
  moveToward(tx, ty, speedPx, dt) {
    const dx = tx - this.x, dy = ty - this.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const step = speedPx * dt;
    if (d <= step + 0.01 || d < 0.01) {
      this.x = tx; this.y = ty;
      return true;
    }
    this.x += (dx / d) * step;
    this.y += (dy / d) * step;
    this.angle = Math.atan2(dy, dx);
    return false;
  }

  /** Цепочка сегментов: каждый сегмент подтягивается к предыдущему на расстояние spacing. */
  updateSegments(dt, speedPx) {
    this.segments[0].x = this.x;
    this.segments[0].y = this.y;
    for (let i = 1; i < this.segments.length; i++) {
      const prev = this.segments[i - 1], cur = this.segments[i];
      const dx = prev.x - cur.x, dy = prev.y - cur.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      const target = this.segSpacing;
      if (d > target) {
        const k = (d - target) / d;
        cur.x += dx * k;
        cur.y += dy * k;
      } else if (d > 0) {
        // При остановке цепочка немного «сжимается», чтобы не растягивалась.
        const k = ((d - target) * 0.5) / d;
        cur.x += dx * k; cur.y += dy * k;
      }
    }
  }

  /** Пыльные следы при движении. */
  emitTrail(dt) {
    this.trailTimer -= dt;
    if (this.trailTimer > 0) return;
    this.trailTimer = this.slowMul < 1 ? 0.22 : 0.14;
    Game.addParticle(this.x, this.y + this.bodyR * 0.5, {
      vx: (Math.random() - 0.5) * 12, vy: -Math.random() * 10,
      life: 0.45, size: 2 + Math.random() * 2, color: 'rgba(120,95,55,0.55)', gravity: 0,
    });
  }

  /**
   * Гусеница уползла в дупло. Если она несла тыкву — это кража (усиливает поток).
   * Если убежала с пустыми лапами (например, сдалась из-за ауры пугала) — просто исчезает
   * без зачёта кражи и без «размножения».
   */
  escapeIntoHole() {
    if (this.dead) return;
    this.dead = true;
    if (this.carrying) Game.onCaterpillarEscaped(this);
    else Game.onCaterpillarFled(this);
  }
}

// ---------------------------------------------------------------------------
//  Всплывающий текст («+1 украдено», «+18 монет» и т.п.)
// ---------------------------------------------------------------------------
class FloatingText {
  constructor(x, y, text, color, opts) {
    opts = opts || {};
    this.x = x; this.y = y;
    this.text = text;
    this.color = color || '#fff';
    this.life = opts.life || CONFIG.FLOAT_TIME;
    this.maxLife = this.life;
    this.vy = opts.vy !== undefined ? opts.vy : -38;
    this.size = opts.size || 20;
    this.dead = false;
  }
  update(dt) {
    this.y += this.vy * dt;
    this.vy *= 0.96;
    this.life -= dt;
    if (this.life <= 0) this.dead = true;
  }
}

// ---------------------------------------------------------------------------
//  Частицы (пыль, брызги, щепки)
// ---------------------------------------------------------------------------
class Particle {
  constructor(x, y, opts) {
    this.x = x; this.y = y;
    this.vx = opts.vx || 0;
    this.vy = opts.vy || 0;
    this.gravity = opts.gravity !== undefined ? opts.gravity : 180;
    this.life = opts.life || 0.5;
    this.maxLife = this.life;
    this.size = opts.size || 3;
    this.color = opts.color || '#fff';
    this.dead = false;
    this.shape = opts.shape || 'circle'; // circle | square
  }
  update(dt) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.vy += this.gravity * dt;
    this.life -= dt;
    if (this.life <= 0) this.dead = true;
  }
}
