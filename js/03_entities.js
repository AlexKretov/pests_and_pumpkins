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
    this.segCount = 7;
    this.segSpacing = this.fat ? 12.5 : 10;
    this.bodyR = this.fat ? 14.5 : 11;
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
    this.trailTimer = 0;
    this.repathTimer = 0;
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

  /** Строит маршрут к ближайшей тыкве. true — если путь найден. */
  repathToPumpkin() {
    const res = findPathToNearestPumpkin(this.col, this.row);
    this.pathVersion = Game.gridVersion;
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

  /** Строит маршрут к дуплу (для возврата с тыквой). */
  repathToHole(ignoreTowers) {
    const res = findPathToHole(this.col, this.row, ignoreTowers);
    this.pathVersion = Game.gridVersion;
    if (!res) return false;
    this.path = res;
    this.pathIdx = 0;
    return true;
  }

  /** Аварийный режим: гусеница «прокапывается» к дуплу сквозь постройки. */
  beginBurrow() {
    if (this.mode === 'burrow') return;
    this.mode = 'burrow';
    this.repathToHole(true);
  }

  /** Пересчёт маршрута после изменения карты или потери цели. */
  revalidatePath() {
    if (this.mode === 'burrow') {
      // Если на поле снова появились доступные тыквы (игрок посадил/уронил) — выходим из «прокопки».
      if (!this.carrying && findPathToNearestPumpkin(this.col, this.row)) { this.repathToPumpkin(); return; }
      this.repathToHole(true);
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
    if (t.type === TILE.EMPTY || t.type === TILE.PUMPKIN) return true;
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

  /** Попадание под «пугание» пугала. */
  scare(damage, panicTime) {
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
    this.damage(damage, 'scarecrow');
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

    if (this.stun > 0) {
      this.stun -= dt;
      this.updateSegments(dt, 0);
      return;
    }

    // Карта изменилась — маршрут мог устареть.
    if (this.pathVersion !== Game.gridVersion) {
      this.repathTimer -= dt;
      if (this.repathTimer <= 0) {
        this.repathTimer = CONFIG.CAT.repathTime * 0.5;
        this.revalidatePath();
      }
      // Если прямо сейчас следующий узел перекрыт — пересчитываем немедленно.
      if (this.pathIdx < this.path.length && !this.isNodePassable(this.path[this.pathIdx])) {
        this.revalidatePath();
      }
    } else {
      this.repathTimer = CONFIG.CAT.repathTime;
    }

    // Страховка от застревания: если долго не движемся в режиме seek/grab — пересчёт.
    if (this.mode === 'seek' && this.pathIdx >= this.path.length) this.repathToPumpkin();

    // Замедление от ауры страха уже учтено в slowMul (его выставляет Game._applyFearAuras).
    // Внутри ауры гусеница не паникует и не пятится: она медленно ползёт к цели и не может
    // взять тыкву (см. режим 'grab'), получая урон от «пугания». Паника ниже — только визуал
    // (капелька пота, «испуганные» брови) на время после пугания.
    const pxPerSec = this.baseSpeed * CONFIG.TILE * this.slowMul;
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
        // Стоим на тыкве и «откусываем» её. В ауре страха взять нельзя — ждём (и получаем урон от пугал).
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
          else this.pathIdx++;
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

  /** Гусеница уползла в дупло. */
  escapeIntoHole() {
    if (this.dead) return;
    this.dead = true;
    Game.onCaterpillarEscaped(this);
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
