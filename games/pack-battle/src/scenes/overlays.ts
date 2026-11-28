// 覆盖层：暂停、设置、规则速览、敌人抽屉、详情卡、确认框、路线条
import { applyVolumes } from '../audio/audio.ts';
import { setMusic, musicMode } from '../audio/music.ts';
import { sfx } from '../audio/sfx.ts';
import { adPlaying } from '../platform/ads.ts';
import { AFFIX_DEFS, BATTLE, DIFFICULTY, ENEMIES, EVENT_DEFS, ITEMS, RARITY_NAMES, ROUNDS, TAG_NAMES } from '../config.ts';
import { saveSettings, settings } from '../core/storage.ts';
import { ease } from '../core/tween.ts';
import { enemyBag } from '../game/enemies.ts';
import { rowTotal, type ReportRow, type SideReport } from '../game/report.ts';
import { shapeOf } from '../game/shapes.ts';
import { fmtRate, type SideStats } from '../game/stats.ts';
import type { Derived, EnemyDef, EventId, ItemId, Lv, Placed } from '../game/types.ts';
import { C, RARITY_COLOR, TAG_COLOR, drawCoin, drawGoldCoin, drawHeart, drawSeal } from '../render/kit.ts';
import type { Rect } from '../render/layout.ts';
import { drawEnemyBadge } from '../render/portraits.ts';
import { drawItem, drawItemAt } from '../render/sprites.ts';
import { HAND, makeCanvas, measure, text, wrap } from '../render/text.ts';
import { stage } from '../render/stage.ts';
import { rgba } from '../render/textures.ts';
import { Button, Toggle, drawPanel, titleText, type UiEl } from '../render/ui/widgets.ts';
import { drawEnemyBag } from '../render/views/bagView.ts';
import { describe, nextLevel } from './describe.ts';

const R = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

/** 动画图层四周留白（纸面投影、伸出边缘的按钮） */
const LAYER_PAD = 24;

export abstract class Panel {
  /** 类型名（调试接口用；打包后类名会被压缩） */
  abstract readonly kind: string;
  t = 0;
  closing = false;
  buttons: Button[] = [];
  pressed: Button | null = null;
  /** 点面板外是否关闭 */
  outsideCloses = true;
  dim = 0.6;
  /** 面板矩形（用于点外判断） */
  abstract rect(): Rect;
  abstract drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void;
  onClose: (() => void) | null = null;
  done = false;

  update(dt: number): void {
    if (this.closing) {
      this.t -= Math.min(dt, 1 / 30) / 0.18;
      if (this.t <= 0) {
        this.t = 0;
        this.done = true;
      }
    } else this.t = Math.min(1, this.t + Math.min(dt, 1 / 30) / 0.32);
  }

  close(): void {
    if (this.closing) return;
    this.closing = true;
    this.onClose?.();
  }

  /** 返回 true 表示消费 */
  down(x: number, y: number): void {
    for (const b of this.buttons) {
      if (b.enabled && b.hit(x, y)) {
        b.down();
        this.pressed = b;
        sfx('click');
        return;
      }
    }
  }

  up(x: number, y: number, tap: boolean, real: number): void {
    const b = this.pressed;
    this.pressed = null;
    if (b) {
      b.release();
      if (b.hit(x, y, 10)) this.activate(b, real);
      return;
    }
    if (tap && this.outsideCloses) {
      const r = this.rect();
      if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) {
        sfx('page');
        this.close();
        return;
      }
    }
    if (tap) this.tapInside(x, y);
  }

  cancel(): void {
    if (this.pressed) this.pressed.release();
    this.pressed = null;
  }

  tapInside(_x: number, _y: number): void {}
  activate(_b: Button, _real: number): void {}
  key(code: string): void {
    if (code === 'Escape') this.close();
  }

  /** 二次确认：第一次点只变字，3 秒内再点才执行 */
  confirm(b: Button, real: number): boolean {
    if (b.confirmUntil > real) {
      b.confirmUntil = 0;
      return true;
    }
    b.confirmUntil = real + 3;
    return false;
  }

  draw(ctx: CanvasRenderingContext2D, W: number, H: number, time: number, real: number): void {
    const k = this.closing ? ease.inQuad(this.t) : this.t;
    if (this.dim > 0) {
      ctx.fillStyle = `rgba(22,11,5,${this.dim * Math.min(1, k * 1.4)})`;
      ctx.fillRect(-2400, -400, W + 4800, H + 800);
    }
    const r = this.rect();
    ctx.save();
    ctx.globalAlpha *= Math.min(1, k * 1.6);
    if (this.closing || this.t < 1) {
      // 弹出 / 收起：整块面板先画进一张图，每帧只平移这一张（对齐到设备像素，不缩放）。
      // 原来是 0.9→1 回弹缩放 + 逐项重画，纸面、按钮、十几段文字每帧各自重采样，
      // 软件光栅的手机上一帧多 10ms 以上，动画只有 30 帧；回弹感改放在上滑位移上
      const dy = this.closing ? (1 - k) * 24 : (1 - ease.outBack(k)) * 40;
      const px = stage.dpr * stage.s;
      ctx.translate(0, Math.round(dy * px) / px);
      this.drawLayer(ctx, r, time, real);
    } else {
      this.layer = null;
      this.drawBody(ctx, time, real);
    }
    ctx.restore();
  }

  private layer: { c: HTMLCanvasElement; key: string } | null = null;
  private drawLayer(ctx: CanvasRenderingContext2D, r: Rect, time: number, real: number): void {
    const P = LAYER_PAD;
    const k = stage.dpr * stage.s;
    const key = stage.version + '/' + this.closing;
    if (!this.layer || this.layer.key !== key) {
      const [c, lc] = makeCanvas((r.w + P * 2) * k, (r.h + P * 2) * k);
      lc.setTransform(k, 0, 0, k, -(r.x - P) * k, -(r.y - P) * k);
      this.drawBody(lc, time, real);
      this.layer = { c, key };
    }
    ctx.drawImage(this.layer.c, r.x - P, r.y - P, r.w + P * 2, r.h + P * 2);
  }

  els(): UiEl[] {
    return this.buttons.filter((b) => b.visible).map((b) => b.el());
  }
}

// ---------- 暂停 ----------

export class PausePanel extends Panel {
  readonly kind = 'PausePanel';
  oy: number;
  resume: Button;
  settingsB: Button;
  restart: Button;
  title: Button;
  private act: { resume: () => void; settings: () => void; restart: () => void; title: () => void };
  constructor(H: number, act: { resume: () => void; settings: () => void; restart: () => void; title: () => void }) {
    super();
    this.act = act;
    this.oy = (H - 844) / 2;
    this.outsideCloses = false;
    const y0 = 220 + this.oy;
    this.resume = new Button('pause.resume', R(75, y0 + 92, 240, 52), '继续', 'paper', 11);
    this.settingsB = new Button('pause.settings', R(75, y0 + 156, 240, 52), '设置', 'paper', 12);
    this.restart = new Button('pause.restart', R(75, y0 + 220, 240, 52), '重新开始', 'paper', 13);
    this.title = new Button('pause.title', R(75, y0 + 284, 240, 52), '返回标题', 'paper', 14);
    this.resume.tint = '#e8efd8';
    this.buttons = [this.resume, this.settingsB, this.restart, this.title];
  }
  rect(): Rect {
    return R(45, 220 + this.oy, 300, 380);
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    drawPanel(ctx, this.rect(), 21);
    titleText(ctx, '暂停', 195, 220 + this.oy + 50, 32);
    for (const b of this.buttons) b.draw(ctx, time, real);
  }
  activate(b: Button, real: number): void {
    if (b === this.resume) this.act.resume();
    else if (b === this.settingsB) this.act.settings();
    else if (b === this.restart) {
      if (this.confirm(b, real)) this.act.restart();
    } else if (b === this.title) {
      if (this.confirm(b, real)) this.act.title();
    }
  }
  key(code: string): void {
    if (code === 'Escape' || code === 'Space') this.act.resume();
  }
}

// ---------- 设置 ----------

export class SettingsPanel extends Panel {
  readonly kind = 'SettingsPanel';
  oy: number;
  toggles: Toggle[];
  speeds: Button[];
  tut: Button;
  closeB: Button;
  pressedT: Toggle | null = null;
  private onReplayTutorial: (() => void) | null;
  constructor(H: number, onReplayTutorial: (() => void) | null) {
    super();
    this.onReplayTutorial = onReplayTutorial;
    this.oy = (H - 844) / 2;
    const y0 = 150 + this.oy;
    this.toggles = [
      new Toggle('set.sfx', R(62, y0 + 86, 266, 40), '音效', settings.sfx),
      new Toggle('set.music', R(62, y0 + 134, 266, 40), '音乐', settings.music),
      new Toggle('set.vibrate', R(62, y0 + 182, 266, 40), '震动', settings.vibrate),
      new Toggle('set.shake', R(62, y0 + 230, 266, 40), '画面震动', settings.shake),
    ];
    this.speeds = BATTLE.speeds.map((s, i) => {
      const b = new Button('set.speed' + s, R(160 + i * 58, y0 + 290, 52, 38), s + '×', 'tag', 30 + i);
      b.fontSize = 18;
      return b;
    });
    this.tut = new Button('set.tutorial', R(75, y0 + 350, 240, 50), '重看教程', 'paper', 31);
    this.tut.visible = !!onReplayTutorial;
    this.closeB = new Button('set.close', R(312, y0 + 8, 40, 40), '', 'coin', 33);
    this.closeB.icon = 'close';
    this.buttons = [...this.speeds, this.tut, this.closeB];
  }
  rect(): Rect {
    return R(30, 150 + this.oy, 330, 540);
  }
  down(x: number, y: number): void {
    for (const t of this.toggles) {
      if (t.hit(x, y)) {
        this.pressedT = t;
        return;
      }
    }
    super.down(x, y);
  }
  up(x: number, y: number, tap: boolean, real: number): void {
    const t = this.pressedT;
    this.pressedT = null;
    if (t) {
      if (t.hit(x, y)) {
        t.set(!t.on);
        sfx('click');
        if (t.id === 'set.sfx') settings.sfx = t.on;
        if (t.id === 'set.music') settings.music = t.on;
        if (t.id === 'set.vibrate') settings.vibrate = t.on;
        if (t.id === 'set.shake') settings.shake = t.on;
        saveSettings();
        applyVolumes();
        if (t.id === 'set.music') setMusic(musicMode(), true);
      }
      return;
    }
    super.up(x, y, tap, real);
  }
  activate(b: Button): void {
    if (b === this.closeB) this.close();
    else if (b === this.tut) {
      this.close();
      this.onReplayTutorial?.();
    } else {
      const i = this.speeds.indexOf(b);
      if (i >= 0) {
        settings.speed = BATTLE.speeds[i];
        saveSettings();
      }
    }
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.rect();
    drawPanel(ctx, r, 22);
    titleText(ctx, '设置', 195, r.y + 48, 30);
    for (const t of this.toggles) t.draw(ctx);
    text(ctx, '战斗速度', 62, r.y + 309, { size: 17, weight: 700, align: 'left' });
    text(ctx, '默认', 62, r.y + 330, { size: 11, weight: 700, color: C.pencil, align: 'left' });
    for (let i = 0; i < this.speeds.length; i++) {
      const b = this.speeds[i];
      b.tint = settings.speed === BATTLE.speeds[i] ? '#f3d88a' : '';
      b.draw(ctx, time, real);
    }
    this.tut.draw(ctx, time, real);
    this.closeB.draw(ctx, time, real);
    text(ctx, '行囊对决 PACK BATTLE · v' + __APP_VERSION__, 195, r.y + r.h - 52, { size: 12, weight: 700, color: C.inkSoft });
  }
  els(): UiEl[] {
    return [...this.toggles.map((t) => t.el()), ...super.els()];
  }
}

// ---------- 规则速览 ----------

/** 六格规则：插画 + 标题 + 一句话 */
const RULES: { title: string; desc: string; art: (ctx: CanvasRenderingContext2D, cx: number, cy: number) => void }[] = [
  {
    title: '拖进行囊',
    desc: '松手即买，轻点旋转',
    art: (ctx, cx, cy) => {
      arrowArc(ctx, cx - 44, cy + 14, cx - 14, cy - 6);
      drawItemAt(ctx, 'dagger', 1, -0.25, cx + 6, cy, 36);
      drawGoldCoin(ctx, cx + 30, cy + 16, 9);
    },
  },
  {
    title: '相邻加成',
    desc: '共享一条边就互相加成',
    art: (ctx, cx, cy) => {
      drawItemAt(ctx, 'whetstone', 1, 0, cx - 18, cy, 34);
      drawItemAt(ctx, 'dagger', 1, 0, cx + 18, cy, 34);
      ctx.save();
      ctx.strokeStyle = C.goldLight;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy);
      ctx.lineTo(cx + 10, cy);
      ctx.stroke();
      ctx.restore();
    },
  },
  {
    title: '合成升级',
    desc: '同名同级叠在一起',
    art: (ctx, cx, cy) => {
      drawItemAt(ctx, 'herb', 1, 0, cx - 46, cy, 28);
      text(ctx, '+', cx - 23, cy, { size: 18, weight: 900, color: C.inkSoft });
      drawItemAt(ctx, 'herb', 1, 0, cx, cy, 28);
      text(ctx, '→', cx + 24, cy, { size: 16, weight: 900, color: C.inkSoft });
      drawItemAt(ctx, 'herb', 2, 0, cx + 49, cy, 32);
    },
  },
  {
    title: '自动战斗',
    desc: '冷却转满一圈就出手',
    art: (ctx, cx, cy) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = rgba(C.ink, 0.15);
      ctx.beginPath();
      ctx.arc(cx, cy, 25, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = C.gold;
      ctx.beginPath();
      ctx.arc(cx, cy, 25, -Math.PI / 2, Math.PI);
      ctx.stroke();
      ctx.restore();
      drawItemAt(ctx, 'shuriken', 1, 0, cx, cy, 32);
    },
  },
  {
    title: '输了掉心',
    desc: '调整背包，再战同一个对手',
    art: (ctx, cx, cy) => {
      for (let i = 0; i < 3; i++) drawHeart(ctx, cx - 30 + i * 30, cy, 24, 22, i < 2, 5 + i);
    },
  },
  {
    title: '扩包与事件',
    desc: '金币开新格，赢了二选一',
    art: (ctx, cx, cy) => {
      drawCoin(ctx, cx - 16, cy, 19, 'lock', 3);
      drawGoldCoin(ctx, cx + 20, cy + 4, 13);
    },
  },
];

/** 弯箭头（规则插画用） */
function arrowArc(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.save();
  ctx.strokeStyle = C.inkSoft;
  ctx.fillStyle = C.inkSoft;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(x0 + 4, y1 - 6, x1, y1);
  ctx.stroke();
  ctx.setLineDash([]);
  const a = Math.atan2(y1 - (y1 - 6), x1 - (x0 + 4));
  ctx.translate(x1, y1);
  ctx.rotate(a);
  ctx.beginPath();
  ctx.moveTo(3, 0);
  ctx.lineTo(-5, -5);
  ctx.lineTo(-5, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

const RULE_TILE = { w: 149, h: 132, gap: 12 };

export class RulesPanel extends Panel {
  readonly kind = 'RulesPanel';
  oy: number;
  closeB: Button;
  constructor(H: number) {
    super();
    this.oy = (H - 844) / 2;
    const r = this.rect();
    this.closeB = new Button('rules.close', R(r.x + r.w - 48, r.y + 8, 40, 40), '', 'coin', 41);
    this.closeB.icon = 'close';
    this.buttons = [this.closeB];
  }
  rect(): Rect {
    return R(20, 124 + this.oy, 350, 594);
  }
  activate(): void {
    this.close();
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.rect();
    drawPanel(ctx, r, 23);
    titleText(ctx, '规则速览', 195, r.y + 48, 28);
    const T = RULE_TILE;
    const x0 = r.x + (r.w - T.w * 2 - T.gap) / 2;
    const y0 = r.y + 86;
    RULES.forEach((rule, i) => {
      const tx = x0 + (i % 2) * (T.w + T.gap);
      const ty = y0 + Math.floor(i / 2) * (T.h + T.gap);
      ctx.fillStyle = rgba(C.ink, 0.06);
      ctx.beginPath();
      ctx.roundRect(tx, ty, T.w, T.h, 10);
      ctx.fill();
      // 角标序号
      ctx.fillStyle = C.wax;
      ctx.beginPath();
      ctx.arc(tx + 14, ty + 14, 9, 0, Math.PI * 2);
      ctx.fill();
      text(ctx, String(i + 1), tx + 14, ty + 15, { size: 12, family: HAND, color: '#fff3e0' });
      rule.art(ctx, tx + T.w / 2, ty + 44);
      text(ctx, rule.title, tx + T.w / 2, ty + 90, { size: 16, weight: 900 });
      text(ctx, rule.desc, tx + T.w / 2, ty + 112, { size: 12, weight: 700, color: C.inkSoft, maxW: T.w - 14 });
    });
    // 通关目标
    const gy = y0 + 3 * (T.h + T.gap);
    const gw = T.w * 2 + T.gap;
    ctx.fillStyle = rgba(C.wax, 0.1);
    ctx.beginPath();
    ctx.roundRect(x0, gy, gw, 64, 10);
    ctx.fill();
    drawEnemyBadge(ctx, 'dragon', x0 + 36, gy + 32, 22);
    text(ctx, '第 10 轮击败古龙即通关', x0 + 70, gy + 22, { size: 16, weight: 900, color: C.wax, align: 'left' });
    text(ctx, '之后开启无尽模式', x0 + 70, gy + 44, { size: 12, weight: 700, color: C.inkSoft, align: 'left' });
    this.closeB.draw(ctx, time, real);
  }
}

// ---------- 战报 ----------

const REPORT_PARTS: { key: 'dmg' | 'broke' | 'poison' | 'shield' | 'heal' | 'block'; label: string; color: string }[] = [
  { key: 'dmg', label: '伤害', color: C.hp },
  { key: 'broke', label: '破盾', color: '#d98a6a' },
  { key: 'poison', label: '中毒', color: C.poison },
  { key: 'shield', label: '护盾', color: C.shield },
  { key: 'heal', label: '回复', color: C.heal },
  { key: 'block', label: '减伤', color: C.shieldLight },
];
const REPORT_MAX_ROWS = 12;

/** 一场战斗里每件装备做了多少事：伤害 / 破盾 / 中毒 / 护盾 / 回复，按贡献排序 */
export class ReportPanel extends Panel {
  readonly kind = 'ReportPanel';
  private H: number;
  private side: 0 | 1 = 0;
  private rep: [SideReport, SideReport];
  private names: [string, string];
  private scale: number;
  private closeB: Button;
  private tabs: [Button, Button];
  constructor(H: number, rep: [SideReport, SideReport], enemyName: string) {
    super();
    this.H = H;
    this.rep = rep;
    this.names = ['我方', enemyName];
    let mx = 1;
    for (const sr of rep) for (const r of sr.rows) mx = Math.max(mx, rowTotal(r));
    this.scale = mx;
    this.closeB = new Button('report.close', R(0, 0, 40, 40), '', 'coin', 61);
    this.closeB.icon = 'close';
    this.tabs = [new Button('report.me', R(0, 0, 110, 34), '我方', 'tag', 62), new Button('report.enemy', R(0, 0, 110, 34), '对手', 'tag', 63)];
    this.buttons = [this.closeB, ...this.tabs];
    this.layout();
  }
  private rows(): ReportRow[] {
    return this.rep[this.side].rows.slice(0, REPORT_MAX_ROWS);
  }
  private h(): number {
    const n = Math.max(this.rep[0].rows.length, this.rep[1].rows.length, 3);
    return 150 + Math.min(n, REPORT_MAX_ROWS) * 40 + 40;
  }
  private layout(): void {
    const r = this.rect();
    this.closeB.r = R(r.x + r.w - 48, r.y + 8, 40, 40);
    this.tabs[0].r = R(80, r.y + 66, 110, 34);
    this.tabs[1].r = R(200, r.y + 66, 110, 34);
  }
  rect(): Rect {
    const h = this.h();
    return R(16, Math.max(20, (this.H - h) / 2), 358, h);
  }
  activate(b: Button): void {
    if (b === this.closeB) this.close();
    else this.side = b === this.tabs[0] ? 0 : 1;
  }
  key(code: string): void {
    if (code === 'Escape') this.close();
    else if (code === 'ArrowLeft' || code === 'ArrowRight') this.side = this.side === 0 ? 1 : 0;
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.rect();
    drawPanel(ctx, r, 25);
    titleText(ctx, '战报', 195, r.y + 40, 26);
    this.tabs.forEach((b, i) => {
      b.tint = i === this.side ? '#f3d88a' : '';
      b.draw(ctx, time, real);
    });
    const sr = this.rep[this.side];
    const x0 = r.x + 18;
    const x1 = r.x + r.w - 18;
    let y = r.y + 128;
    for (const row of this.rows()) {
      const def = ITEMS[row.id];
      const sh = shapeOf(row.id, 0);
      const cell = Math.min(15, 32 / sh.w, 32 / sh.h);
      drawItemAt(ctx, row.id, row.lv, 0, x0 + 16, y + 6, cell, 'tile', true);
      text(ctx, def.name + (row.lv > 1 ? ' ' + '★'.repeat(row.lv) : ''), x0 + 40, y, { size: 14, weight: 800, align: 'left' });
      const total = rowTotal(row);
      if (total === 0) {
        const why = def.tag === 'tool' ? '加成相邻装备' : row.fires === 0 ? '没有出手' : '没起作用';
        text(ctx, why, x1, y, { size: 12, weight: 700, color: C.pencil, align: 'right' });
      } else {
        const parts = REPORT_PARTS.filter((p) => row[p.key] > 0).map((p) => p.label + ' ' + row[p.key]);
        text(ctx, parts.join(' · '), x1, y, { size: 12, weight: 700, color: C.inkSoft, align: 'right' });
        // 贡献条（全场统一比例，两边可比）
        let bx = x0 + 40;
        const bw = x1 - bx;
        ctx.fillStyle = 'rgba(43,29,20,0.1)';
        ctx.fillRect(bx, y + 11, bw, 7);
        for (const p of REPORT_PARTS) {
          const w = (row[p.key] / this.scale) * bw;
          if (w <= 0) continue;
          ctx.fillStyle = p.color;
          ctx.fillRect(bx, y + 11, w, 7);
          bx += w;
        }
      }
      y += 40;
    }
    // 合计 + 装备以外的伤害
    const sum = (k: (typeof REPORT_PARTS)[number]['key']): number => sr.rows.reduce((a, x) => a + x[k], 0);
    const foot: string[] = [];
    const dmg = sum('dmg') + sum('poison');
    if (dmg) foot.push('伤害 ' + dmg);
    if (sum('shield')) foot.push('护盾 ' + sum('shield'));
    if (sum('heal')) foot.push('回复 ' + sum('heal'));
    if (sum('block')) foot.push('减伤 ' + sum('block'));
    if (sr.traitDmg) foot.push('首领特性 ' + sr.traitDmg);
    if (this.rep[this.side].storm) foot.push('受风暴 ' + this.rep[this.side].storm);
    ctx.strokeStyle = 'rgba(43,29,20,0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x0, r.y + r.h - 46);
    ctx.lineTo(x1, r.y + r.h - 46);
    ctx.stroke();
    text(ctx, this.names[this.side] + ' 合计　' + (foot.join(' · ') || '—'), 195, r.y + r.h - 26, { size: 13, weight: 800, color: C.ink });
    this.closeB.draw(ctx, time, real);
  }
}

// ---------- 确认框 ----------

export class ConfirmPanel extends Panel {
  readonly kind = 'ConfirmPanel';
  oy: number;
  ok: Button;
  no: Button;
  private msg: string;
  private onOk: () => void;
  constructor(H: number, msg: string, okLabel: string, onOk: () => void) {
    super();
    this.msg = msg;
    this.onOk = onOk;
    this.oy = (H - 844) / 2;
    this.ok = new Button('confirm.ok', R(70, 470 + this.oy, 120, 52), okLabel, 'paper', 51);
    this.ok.tint = '#f0d8c8';
    this.no = new Button('confirm.cancel', R(200, 470 + this.oy, 120, 52), '再想想', 'paper', 52);
    this.buttons = [this.ok, this.no];
  }
  rect(): Rect {
    return R(45, 320 + this.oy, 300, 230);
  }
  activate(b: Button): void {
    this.close();
    if (b === this.ok) this.onOk();
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.rect();
    drawPanel(ctx, r, 24);
    const lines = wrap(ctx, this.msg, 240, 18, 800);
    lines.forEach((l, i) => text(ctx, l, 195, r.y + 60 + i * 28, { size: 18, weight: 800 }));
    for (const b of this.buttons) b.draw(ctx, time, real);
  }
}

// ---------- 路线条 ----------

export class RoutePanel extends Panel {
  readonly kind = 'RoutePanel';
  private round: number;
  private cleared: number;
  constructor(round: number, cleared: number) {
    super();
    this.round = round;
    this.cleared = cleared;
    this.dim = 0.25;
  }
  rect(): Rect {
    return R(16, 56, 358, 74);
  }
  tapInside(): void {
    this.close();
  }
  drawBody(ctx: CanvasRenderingContext2D): void {
    const r = this.rect();
    drawPanel(ctx, r, 25, 1, false);
    const x0 = r.x + 26;
    const dx = (r.w - 52) / (ROUNDS - 1);
    const y = r.y + 30;
    ctx.strokeStyle = rgba(C.ink, 0.6);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x0 + dx * (ROUNDS - 1), y);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < ROUNDS; i++) {
      const x = x0 + dx * i;
      const e = ENEMIES[i];
      const cur = i + 1 === this.round;
      const done = i + 1 <= this.cleared;
      ctx.fillStyle = cur ? C.wax : done ? C.ok : e.boss ? '#5a3a2a' : C.paperShade;
      ctx.beginPath();
      ctx.arc(x, y, cur ? 11 : 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      text(ctx, e.boss ? '☠' : String(i + 1), x, y + 1, { size: e.boss ? 11 : 12, family: e.boss ? undefined : HAND, color: cur || done || e.boss ? '#fff3e0' : C.ink });
      text(ctx, e.title.slice(0, 3), x, y + 25, { size: 9, weight: 700, color: cur ? C.wax : C.inkSoft });
    }
  }
}

// ---------- 敌人抽屉 ----------

/** 对比条占用的高度 */
const CMP_H = 100;

export class DrawerPanel extends Panel {
  readonly kind = 'DrawerPanel';
  closeB: Button;
  sel: Placed | null = null;
  private bag: Placed[];
  private list: { id: ItemId; lv: Lv; n: number }[];
  private r: Rect;
  private e: EnemyDef;
  private stats: [SideStats, SideStats];
  /** 宽布局右栏常驻：顶边固定、无关闭按钮 */
  readonly inline: boolean;
  constructor(r: Rect, e: EnemyDef, round: number, stats: [SideStats, SideStats], inline = false) {
    super();
    this.inline = inline;
    this.r = r;
    this.e = e;
    this.stats = stats;
    this.dim = 0.4;
    this.bag = enemyBag(round);
    // 装备清单（同名同级合并）
    const seen = new Map<string, { id: ItemId; lv: Lv; n: number }>();
    for (const it of this.bag) {
      const k = it.id + ':' + it.lv;
      const g = seen.get(k);
      if (g) g.n++;
      else seen.set(k, { id: it.id, lv: it.lv, n: 1 });
    }
    this.list = [...seen.values()];
    // 高度按内容自适应（底边不动）
    const cell = Math.min(inline ? 50 : 40, Math.floor((r.w - 40) / e.cols));
    const want = 70 + CMP_H + e.rows * cell + 26 + (e.traits.length + (e.affixes?.length ?? 0)) * 22 + 4 + this.list.length * 40 + 64;
    const h = Math.max(300, Math.min(r.h, want));
    this.r = r = { x: r.x, y: inline ? r.y : r.y + r.h - h, w: r.w, h };
    this.closeB = new Button('drawer.close', R(r.x + r.w - 46, r.y + 6, 40, 40), '', 'coin', 61);
    this.closeB.icon = 'close';
    this.buttons = inline ? [] : [this.closeB];
  }
  rect(): Rect {
    return this.r;
  }
  activate(): void {
    this.close();
  }
  private grid(): { x: number; y: number; cell: number } {
    const e = this.e;
    const cell = Math.min(this.inline ? 50 : 40, Math.floor((this.r.w - 40) / e.cols), Math.floor((this.r.h - 170 - CMP_H) / e.rows));
    return { x: this.r.x + (this.r.w - cell * e.cols) / 2, y: this.r.y + 70 + CMP_H, cell };
  }
  tapInside(x: number, y: number): void {
    const g = this.grid();
    const cx = Math.floor((x - g.x) / g.cell);
    const cy = Math.floor((y - g.y) / g.cell);
    this.sel = null;
    for (const it of this.bag) {
      const s = shapeOf(it.id, it.rot);
      if (s.cells.some(([a, b]) => it.x + a === cx && it.y + b === cy)) {
        this.sel = it;
        sfx('page');
      }
    }
  }
  draw(ctx: CanvasRenderingContext2D, W: number, H: number, time: number, real: number): void {
    // 抽屉：从下往上滑出
    const k = this.closing ? ease.inQuad(this.t) : ease.outCubic(this.t);
    ctx.fillStyle = `rgba(22,11,5,${this.dim * k})`;
    ctx.fillRect(-2400, -400, W + 4800, H + 800);
    ctx.save();
    ctx.translate(0, (1 - k) * (H - this.r.y + 20));
    this.drawBody(ctx, time, real);
    ctx.restore();
  }
  /** 我方 / 对手：生命、每秒伤害、每秒防护 */
  private drawCompare(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
    const h = CMP_H - 14;
    ctx.fillStyle = rgba(C.ink, 0.06);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.fill();
    const lw = 58;
    const cw = (w - lw) / 3;
    const cols = ['生命', '每秒伤害', '每秒防护'];
    cols.forEach((c, i) => text(ctx, c, x + lw + cw * (i + 0.5), y + 15, { size: 12, weight: 800, color: C.inkSoft }));
    // 两行之间一道细墨线
    ctx.fillStyle = rgba(C.ink, 0.12);
    ctx.fillRect(x + 10, y + 57, w - 20, 1);
    const rows: [string, string, SideStats][] = [['我方', C.ink, this.stats[0]], ['对手', C.wax, this.stats[1]]];
    rows.forEach(([name, color, st], j) => {
      const ry = y + 42 + j * 30;
      text(ctx, name, x + 14, ry, { size: 14, weight: 900, color, align: 'left' });
      const vals = [String(st.hp), fmtRate(st.dps), fmtRate(st.guard)];
      const other = this.stats[1 - j];
      const better = [st.hp > other.hp, st.dps > other.dps, st.guard > other.guard];
      vals.forEach((v, i) => text(ctx, v, x + lw + cw * (i + 0.5), ry, { size: better[i] ? 20 : 17, weight: better[i] ? 900 : 700, color: i === 0 ? C.hp : color }));
    });
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.r;
    const e = this.e;
    drawPanel(ctx, r, 26);
    drawEnemyBadge(ctx, e.portrait, r.x + 36, r.y + 34, 22);
    text(ctx, `${e.title}「${e.name}」`, r.x + 66, r.y + 26, { size: 18, weight: 900, align: 'left' });
    if (e.boss) text(ctx, '首领', r.x + 66, r.y + 47, { size: 13, weight: 800, color: C.wax, align: 'left' });
    this.drawCompare(ctx, r.x + 16, r.y + 60, r.w - 32);
    const g = this.grid();
    const frame = 12;
    drawEnemyBag(ctx, { x: g.x - frame, y: g.y - frame, w: e.cols * g.cell + frame * 2, h: e.rows * g.cell + frame * 2, gx: g.x, gy: g.y, cell: g.cell, frame }, e.frame, e.cols, e.rows);
    for (const it of this.bag) drawItem(ctx, it.id, it.lv, it.rot, g.x + it.x * g.cell, g.y + it.y * g.cell, g.cell);
    if (this.sel) {
      const s = shapeOf(this.sel.id, this.sel.rot);
      ctx.strokeStyle = C.goldLight;
      ctx.lineWidth = 2.5;
      for (const [a, b] of s.cells) ctx.strokeRect(g.x + (this.sel.x + a) * g.cell + 2, g.y + (this.sel.y + b) * g.cell + 2, g.cell - 4, g.cell - 4);
    }
    let y = g.y + e.rows * g.cell + 26;
    if (this.sel) {
      const d = describe(this.sel.id, this.sel.lv);
      text(ctx, ITEMS[this.sel.id].name + ' ' + '★'.repeat(this.sel.lv), r.x + 24, y, { size: 15, weight: 900, color: RARITY_COLOR[ITEMS[this.sel.id].rarity], align: 'left' });
      text(ctx, d.effect, r.x + 24, y + 22, { size: 13, weight: 700, align: 'left', maxW: r.w - 48 });
      y += 48;
    } else {
      for (const a of e.affixes ?? []) {
        text(ctx, `◆ ${AFFIX_DEFS[a].name}：${AFFIX_DEFS[a].desc}`, r.x + 24, y, { size: 13, weight: 800, color: C.wax, align: 'left', maxW: r.w - 48 });
        y += 22;
      }
      for (const tr of e.traits) {
        const s = tr.kind === 'enrage' ? `半血狂暴：全部冷却速度 +${Math.round(tr.speed * 100)}%` : `龙怒：半血时喷吐 ${tr.trueDmg} 真实伤害，冷却速度 +${Math.round(tr.speed * 100)}%`;
        text(ctx, '◆ ' + s, r.x + 24, y, { size: 13, weight: 800, color: C.wax, align: 'left', maxW: r.w - 48 });
        y += 22;
      }
      y += 4;
    }
    // 装备清单
    const bottom = r.y + r.h - 48;
    for (const g of this.list) {
      if (y + 30 > bottom) break;
      const def = ITEMS[g.id];
      const d = describe(g.id, g.lv);
      text(ctx, `${def.name} ${'★'.repeat(g.lv)}${g.n > 1 ? ' ×' + g.n : ''}`, r.x + 24, y, { size: 14, weight: 900, color: RARITY_COLOR[def.rarity], align: 'left' });
      text(ctx, d.effect, r.x + 24, y + 18, { size: 12, weight: 700, color: C.ink, align: 'left', maxW: r.w - 48 });
      y += 40;
    }
    text(ctx, '“' + e.hint + '”', r.x + r.w / 2, r.y + r.h - 26, { size: 14, weight: 800, color: C.inkSoft, maxW: r.w - 40 });
    if (!this.inline) this.closeB.draw(ctx, time, real);
  }
}

// ---------- 详情卡 ----------

export interface DetailOpts {
  id: ItemId;
  lv: Lv;
  d: Derived | null;
  /** 来自商店：可购买 */
  shop?: { slot: number; price: number; canMerge: boolean; afford: boolean };
  sell?: number;
  peek: boolean;
  /** 弹出起点 */
  fx: number;
  fy: number;
  names?: Map<number, string>;
}

export class DetailPanel extends Panel {
  readonly kind = 'DetailPanel';
  buyB: Button | null = null;
  mergeB: Button | null = null;
  private r: Rect;
  o: DetailOpts;
  private onBuy: (slot: number, merge: boolean) => void;
  constructor(H: number, o: DetailOpts, onBuy: (slot: number, merge: boolean) => void) {
    super();
    this.o = o;
    this.onBuy = onBuy;
    this.dim = o.peek ? 0.25 : 0.45;
    const h = o.shop ? 300 : 250;
    const y = Math.max(70, Math.min(H - h - 30, o.fy - h - 30));
    this.r = R(40, y, 310, h);
    if (o.shop) {
      this.buyB = new Button('detail.buy', R(56, y + h - 66, o.shop.canMerge ? 132 : 278, 50), '购买', 'paper', 71);
      this.buyB.enabled = o.shop.afford;
      this.buttons.push(this.buyB);
      if (o.shop.canMerge) {
        this.mergeB = new Button('detail.merge', R(198, y + h - 66, 136, 50), '购买并合成', 'paper', 72);
        this.mergeB.tint = '#f3dfa0';
        this.mergeB.fontSize = 17;
        this.mergeB.enabled = o.shop.afford;
        this.buttons.push(this.mergeB);
      }
    }
  }
  rect(): Rect {
    return this.r;
  }
  activate(b: Button): void {
    if (!this.o.shop) return;
    this.close();
    this.onBuy(this.o.shop.slot, b === this.mergeB);
  }
  draw(ctx: CanvasRenderingContext2D, W: number, H: number, time: number, real: number): void {
    // 从装备位置弹出（scale 0.6→1，略超冲）
    const k = this.closing ? ease.inQuad(this.t) : this.t;
    ctx.fillStyle = `rgba(22,11,5,${this.dim * Math.min(1, k * 1.4)})`;
    ctx.fillRect(-2400, -400, W + 4800, H + 800);
    const r = this.r;
    const s = this.closing ? 0.6 + 0.4 * k : 0.6 + 0.4 * ease.outBack(k);
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const px = this.o.fx + (cx - this.o.fx) * Math.min(1, k * 1.3);
    const py = this.o.fy + (cy - this.o.fy) * Math.min(1, k * 1.3);
    ctx.save();
    ctx.globalAlpha *= Math.min(1, k * 2);
    ctx.translate(px, py);
    ctx.scale(s, s);
    ctx.translate(-cx, -cy);
    this.drawBody(ctx, time, real);
    ctx.restore();
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.r;
    const o = this.o;
    const def = ITEMS[o.id];
    drawPanel(ctx, r, 27);
    ctx.fillStyle = TAG_COLOR[def.tag];
    ctx.fillRect(r.x + 16, r.y + 18, 4, 40);
    text(ctx, def.name, r.x + 28, r.y + 30, { size: 22, weight: 900, color: RARITY_COLOR[def.rarity], align: 'left' });
    const nw = measure(ctx, def.name, 22, 900);
    text(ctx, '★'.repeat(o.lv) + '☆'.repeat(3 - o.lv), r.x + 36 + nw, r.y + 31, { size: 16, color: C.goldDark, align: 'left' });
    text(ctx, `${RARITY_NAMES[def.rarity]} · ${TAG_NAMES[def.tag]}`, r.x + 28, r.y + 54, { size: 12, weight: 700, color: C.inkSoft, align: 'left' });
    // 右上角装备
    const s = shapeOf(o.id, 0);
    const cell = Math.min(26, 70 / s.w, 70 / s.h);
    drawItem(ctx, o.id, o.lv, 0, r.x + r.w - 28 - s.w * cell, r.y + 20, cell);
    const d = describe(o.id, o.lv, o.d);
    let y = r.y + 90;
    const lines = wrap(ctx, d.effect, r.w - 44, 15, 800);
    for (const l of lines) {
      text(ctx, l, r.x + 22, y, { size: 15, weight: 800, align: 'left' });
      y += 21;
    }
    text(ctx, '相邻：' + d.adj, r.x + 22, y + 2, { size: 13, weight: 700, color: C.inkSoft, align: 'left', maxW: r.w - 44 });
    y += 26;
    if (o.d && o.d.sources.length) {
      const src = o.d.sources.slice(0, 3).map((x) => x.label).join('；');
      text(ctx, '加成：' + src, r.x + 22, y, { size: 12, weight: 700, color: C.ok, align: 'left', maxW: r.w - 44 });
      y += 22;
    }
    const nx = nextLevel(o.id, o.lv);
    if (nx) {
      text(ctx, '合成后：' + nx, r.x + 22, y, { size: 12, weight: 700, color: C.goldDark, align: 'left', maxW: r.w - 44 });
      y += 22;
    }
    if (o.sell !== undefined) {
      drawGoldCoin(ctx, r.x + 30, r.y + r.h - 28, 9);
      text(ctx, `出售可得 ${o.sell} 金`, r.x + 44, r.y + r.h - 27, { size: 14, weight: 800, color: C.inkSoft, align: 'left' });
    }
    if (o.shop) {
      drawGoldCoin(ctx, r.x + 30, r.y + r.h - 86, 9);
      text(ctx, `价格 ${o.shop.price} 金${o.shop.afford ? '' : '（金币不足）'}`, r.x + 44, r.y + r.h - 85, { size: 14, weight: 800, color: o.shop.afford ? C.inkSoft : C.bad, align: 'left' });
      for (const b of this.buttons) b.draw(ctx, time, real);
    }
    if (o.peek) text(ctx, '松手关闭', r.x + r.w - 20, r.y + r.h - 20, { size: 11, weight: 700, color: C.pencil, align: 'right' });
  }
}

/** 覆盖层栈 */
/** 预热用的常用面板（回调都是空的，只画不交互）。见 main.ts 的面板预热 */
export function warmPanels(H: number): (() => Panel)[] {
  const no = (): void => {};
  return [
    () => new PausePanel(H, { resume: no, settings: no, restart: no, title: no }),
    () => new SettingsPanel(H, no),
    () => new ConfirmPanel(H, '确定吗？', '确定', no),
    () => new RulesPanel(H),
    () => new RoutePanel(1, 0),
    () => new StartPanel(H, 0, null, no),
  ];
}

export class Overlays {
  stack: Panel[] = [];
  open(p: Panel): Panel {
    this.stack.push(p);
    sfx('page');
    return p;
  }
  get top(): Panel | null {
    for (let i = this.stack.length - 1; i >= 0; i--) if (!this.stack[i].closing) return this.stack[i];
    return null;
  }
  get active(): boolean {
    return this.top !== null;
  }
  has(ctor: abstract new (...a: never[]) => Panel): boolean {
    return this.stack.some((p) => p instanceof ctor && !p.closing);
  }
  closeAll(): void {
    for (const p of this.stack) p.close();
  }
  update(dt: number): void {
    for (const p of this.stack) p.update(dt);
    for (let i = this.stack.length - 1; i >= 0; i--) if (this.stack[i].done) this.stack.splice(i, 1);
  }
  /** 宽布局：面板仍按 390 竖栏排，整体右移到画面中间 */
  dx = 0;
  draw(ctx: CanvasRenderingContext2D, W: number, H: number, time: number, real: number): void {
    if (!this.stack.length) return;
    ctx.save();
    ctx.translate(this.dx, 0);
    for (const p of this.stack) p.draw(ctx, W, H, time, real);
    ctx.restore();
  }
  els(): UiEl[] {
    const t = this.top;
    const out = t ? t.els() : [];
    if (this.dx) for (const e of out) e.x += this.dx;
    return out;
  }
}


// ---------- 轮间事件 ----------

export interface ChoiceCard {
  id: EventId;
  desc: string[];
}

export class ChoicePanel extends Panel {
  readonly kind = 'ChoicePanel';
  private oy: number;
  private cards: ChoiceCard[];
  private onPick: (id: EventId) => void;
  private both: { ready: () => boolean; pick: () => void } | null;
  private bothB: Button;
  constructor(H: number, cards: ChoiceCard[], onPick: (id: EventId) => void, both: { ready: () => boolean; pick: () => void } | null = null) {
    super();
    this.oy = (H - 844) / 2;
    this.cards = cards;
    this.onPick = onPick;
    this.both = both;
    this.outsideCloses = false;
    this.buttons = cards.map((c, i) => new Button('choice.' + i, R(30 + i * 170, 300 + this.oy, 160, 230), EVENT_DEFS[c.id].name, 'paper', 70 + i));
    this.bothB = new Button('choice.both', R(65, 572 + this.oy, 260, 56), '看广告两张都要', 'reward', 73);
    this.bothB.glyph = '▶';
    this.bothB.visible = false;
    this.buttons.push(this.bothB);
  }
  update(dt: number): void {
    super.update(dt);
    this.bothB.visible = !this.closing && !!this.both?.ready();
  }
  rect(): Rect {
    return R(16, 230 + this.oy, 358, 330);
  }
  key(code: string): void {
    if (code === 'Digit1' || code === 'Digit2') this.activate(this.buttons[code === 'Digit1' ? 0 : 1]);
  }
  activate(b: Button): void {
    if (this.closing || adPlaying()) return;
    if (b === this.bothB) {
      this.both?.pick();
      return;
    }
    const c = this.cards[this.buttons.indexOf(b)];
    if (!c) return;
    sfx('page');
    this.close();
    this.onPick(c.id);
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.rect();
    titleText(ctx, '岔路', 195, r.y + 2, 30, C.paper, true);
    this.cards.forEach((c, i) => {
      const b = this.buttons[i];
      const br = b.r;
      const k = this.pressed === b ? 0.96 : 1;
      ctx.save();
      ctx.translate(br.x + br.w / 2, br.y + br.h / 2);
      ctx.rotate(i === 0 ? -0.025 : 0.025);
      ctx.scale(k, k);
      ctx.translate(-(br.x + br.w / 2), -(br.y + br.h / 2));
      drawPanel(ctx, br, 31 + i);
      const def = EVENT_DEFS[c.id];
      drawSeal(ctx, br.x + br.w / 2, br.y + 62, 34, def.glyph, 7 + i, c.id === 'elite' ? C.wax : '#7a5a2a');
      text(ctx, def.name, br.x + br.w / 2, br.y + 122, { size: 22, weight: 900 });
      c.desc.forEach((l, j) => text(ctx, l, br.x + br.w / 2, br.y + 160 + j * 24, { size: 15, weight: 700, color: C.inkSoft }));
      ctx.restore();
    });
    this.bothB.draw(ctx, time, real);
  }
}

// ---------- 选择冒险（难度 / 每日挑战） ----------

export class StartPanel extends Panel {
  readonly kind = 'StartPanel';
  private oy: number;
  private unlocked: number;
  private dailyBest: number | null;
  private onPick: (tier: number, daily: boolean) => void;
  private closeB: Button;
  private rows: Button[];
  private dailyB: Button;
  constructor(H: number, unlocked: number, dailyBest: number | null, onPick: (tier: number, daily: boolean) => void) {
    super();
    this.oy = (H - 844) / 2;
    this.unlocked = unlocked;
    this.dailyBest = dailyBest;
    this.onPick = onPick;
    const r = this.rect();
    this.closeB = new Button('start.close', R(r.x + r.w - 48, r.y + 8, 40, 40), '', 'coin', 80);
    this.closeB.icon = 'close';
    this.rows = DIFFICULTY.names.map((n, i) => {
      const b = new Button('start.tier' + i, R(r.x + 20, r.y + 70 + i * 58, r.w - 40, 50), n, 'paper', 81 + i);
      b.enabled = i <= unlocked;
      return b;
    });
    this.dailyB = new Button('start.daily', R(r.x + 20, r.y + 70 + DIFFICULTY.names.length * 58 + 14, r.w - 40, 50), '每日挑战', 'paper', 90);
    this.buttons = [this.closeB, ...this.rows, this.dailyB];
  }
  rect(): Rect {
    return R(16, 150 + this.oy, 358, 70 + DIFFICULTY.names.length * 58 + 14 + 50 + 24);
  }
  activate(b: Button): void {
    if (this.closing) return;
    if (b === this.closeB) {
      this.close();
      return;
    }
    const daily = b === this.dailyB;
    const tier = daily ? DIFFICULTY.dailyTier : this.rows.indexOf(b);
    this.close();
    this.onPick(tier, daily);
  }
  drawBody(ctx: CanvasRenderingContext2D, time: number, real: number): void {
    const r = this.rect();
    drawPanel(ctx, r, 41);
    titleText(ctx, '选择冒险', 195, r.y + 40, 26);
    const row = (b: Button, label: string, desc: string, locked: boolean, k: number): void => {
      const br = b.r;
      const s = this.pressed === b ? 0.97 : 1;
      ctx.save();
      ctx.translate(br.x + br.w / 2, br.y + br.h / 2);
      ctx.scale(s, s);
      ctx.translate(-(br.x + br.w / 2), -(br.y + br.h / 2));
      ctx.globalAlpha *= locked ? 0.45 : 1;
      ctx.fillStyle = k > 0 ? rgba(C.wax, 0.06 + 0.04 * k) : 'rgba(43,29,20,0.06)';
      ctx.strokeStyle = 'rgba(43,29,20,0.35)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(br.x, br.y, br.w, br.h, 6);
      ctx.fill();
      ctx.stroke();
      text(ctx, label, br.x + 16, br.y + br.h / 2, { size: 18, weight: 900, align: 'left' });
      if (desc) text(ctx, desc, br.x + br.w - 14, br.y + br.h / 2, { size: 13, weight: 700, color: C.inkSoft, align: 'right' });
      ctx.restore();
    };
    this.rows.forEach((b, i) => row(b, DIFFICULTY.names[i], DIFFICULTY.desc[i], i > this.unlocked, i / 4));
    row(this.dailyB, '每日挑战', this.dailyBest != null ? `今日最高 ${this.dailyBest}` : DIFFICULTY.names[DIFFICULTY.dailyTier], false, 0.6);
    this.closeB.draw(ctx, time, real);
  }
}
