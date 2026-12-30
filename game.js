/* 绿茵冠军路 2 — 像素五人制街机足球（三文件之一，双击 index.html 即可运行）
 *
 * 阅读顺序：配置 → 工具与对象池 → 输入 → 开球与动作 → AI 与扑救 → 球的物理与比赛流程 → 点球大战 → 渲染 → 主循环
 * 约定：
 *   1. 所有位移写成「速度(像素/秒) × dt」，dt 恒为固定步长 STEP；
 *   2. 循环与绘制函数内不创建对象，实体数组开局一次性分配；
 *   3. 监听统一走 bind()，unbindAll() 一次摘干净；
 *   4. 逻辑世界 1600×900，镜头跟随足球；HUD 用视口 CSS 像素坐标绘制。
 */
(function () {
  'use strict';

  // ======================================================================
  // 一、配置（所有数值集中在这里，改手感只动这一段）
  // ======================================================================
  const STEP = 1 / 60;        // 固定逻辑步长（秒）
  const MAX_FRAME = 0.25;     // 单帧最大 delta（秒）
  const MAX_STEPS = 5;        // 单帧最大补步数，防止死亡螺旋
  const TAU = Math.PI * 2;
  const FONT = '"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif';
  const TEAM0 = '蓝鲸 FC';

  // 世界与球场几何（逻辑像素）：比一代 960×600 大一圈，镜头装不下整座球场
  const WORLD = { w: 1600, h: 900 };
  const FIELD = { x: 100, y: 100, w: 1400, h: 700 };
  const FR = FIELD.x + FIELD.w;      // 1500 右边线
  const FB = FIELD.y + FIELD.h;      // 800 下边线
  const CX = 800;                    // 场地横向中心
  const CY = 450;                    // 场地纵向中心
  const GOAL_HALF = 124;             // 球门半高（一代 84，二代明显加大）
  const GOAL_TOP = CY - GOAL_HALF;   // 326
  const GOAL_BOT = CY + GOAL_HALF;   // 574
  const GOAL_DEPTH = 46;

  const BALL_R = 10;
  const PLAYER_R = 15;        // 判定半径与一代保持一致，不破坏既有物理手感
  const HUMAN_SPEED = 228;    // 人类基础速度（像素/秒）
  const MATE_SPEED = 210;     // 队友基础速度
  const GK_SPEED = 275;       // 门将基础移动速度
  const CONTROL_R = 22;       // 拿球半径
  const GK_PICK_R = 26;       // 门将拿脚下/慢速球半径
  const GK_STAND_R = 30;      // 门将站立扑救半径
  const GK_DIVE_R = 34;       // 门将飞身扑救时手部半径（扩大覆盖，两侧死角也能碰到）
  const GK_PEN_R = 46;        // 点球大战里门将飞身时手套覆盖半径（镜头更近、判定更宽容，保证「猜对方向就能扑到」）
  const GK_PEN_STAND_R = 40;  // 点球大战里门将站立封堵半径（点球点后移、球在门前 34 像素处还有横向偏移与误差，站桩封中路更稳）
  const GK_PEN_DOWN_R = 42;   // 点球大战里门将已落地（倒地后摇）时身体仍能挡到的半径：提前起跳猜对方向照样能扑出
  const GK_BODY_R = 26;       // 飞身时身体半径
  // 门将扑救时机：球到门线的剩余飞行时间 ≤ GK_DIVE_LEAD（略小于飞身时长 GK_DIVE_DUR，保证球到门时门将仍在飞身伸展过程中，
  // 而不是提前起跳、球还没到就已倒地；飞身时长缩短到 0.20 秒，让门将即使晚一点判断也能在球到门前伸到位），
  // 或球已进入距门将 GK_ENGAGE_R 的有效扑救范围且时间上来得及，才启动扑救动作
  const GK_DIVE_LEAD = 0.17;
  const GK_ENGAGE_R = 220;
  const GK_CENTER_BAND = 30;  // 读成中路（|guessY-CY| 小于该值）就站立封堵不飞身
  const GK_DIVE_DUR = 0.20;
  const GK_OUT_MAX = 252;     // 门将最多可以离开门线多少像素出击（不再被限制在门框内）
  const GK_SWEEP_R = 240;     // 门前自由球 / 直塞时门将出击拦截的纵深（距门线）
  const GK_RUSH_R = 210;      // 对手单刀逼近时门将弃门封堵的纵深（距门线）
  const STEAL_R = 23;         // 抢断半径（对球心）
  const GK_HOLD_R = 210;      // 门将持球时的保护区半径
  const GK_RELEASE_SAFE = 0.42; // 门将发球后的短暂保护时间（秒）
  const GK_DASH = [9, 8];     // 保护区虚线圈线段
  const BALL_FRICTION = 1.02; // 球速每秒指数衰减系数
  const WALL_BOUNCE = 0.72;   // 边线反弹保留比例
  const CHARGE_TIME = 0.50;   // 蓄满射门所需时间（秒）
  const POWER_CHARGE = 0.88;  // 达到这个蓄力值算「全力射门」，触发重炮特效
  const GOAL_COINS = 15;
  const UP_MAX = 4;           // 每项强化最高等级
  const GM = 1e9;
  const DIFF_KEY = 'lvq2_difficulty';
  const TIME_KEY = 'lvq2_versus_time';   // 双人时长记忆（localStorage）
  const KEY_STORE = 'lvq2_keys';         // 自定义键位

  // 双人对战可选时长（秒）
  const VERSUS_TIMES = [
    { sec: 60, name: '60 秒', desc: '快速局：节奏快，适合随时来一局' },
    { sec: 90, name: '90 秒', desc: '标准局：推荐，攻守都有余地' },
    { sec: 120, name: '120 秒', desc: '长局：适合认真分胜负' },
  ];
  const VERSUS_TIME_DEF = 90;
  const FORMAT_LIMITS = {
    timed: { max: 3600, step: 10, unit: '秒', label: '每场时长' },
    race: { max: 99, step: 1, unit: '球', label: '获胜所需进球数' },
  };

  // 16 队锦标赛：四轮淘汰赛（16 强 → 8 强 → 半决赛 → 决赛）
  const ROUNDS = [
    { label: '16 强赛', opp: '河港联', f: 0.90, time: 70, body: '#e11d48', ring: '#fecdd3', text: '#ffffff' },
    { label: '8 强赛', opp: '北岭雄狮', f: 0.96, time: 72, body: '#ea580c', ring: '#fed7aa', text: '#ffffff' },
    { label: '半决赛', opp: '云岭飞鹰', f: 1.02, time: 75, body: '#0d9488', ring: '#99f6e4', text: '#ffffff' },
    { label: '决赛', opp: '赤焰王朝', f: 1.08, time: 80, body: '#7c3aed', ring: '#ddd6fe', text: '#ffffff' },
  ];
  const ROUNDS_TOTAL = ROUNDS.length;

  // 难度：只影响单人征程里的对手、门将与 AI 点球射手；双人完全镜像，不受难度影响
  const DIFFICULTIES = [
    { id: 'easy', name: '轻松', desc: '对手慢半拍、门将反应迟钝，射门更有力，适合刚上手',
      aiSpeed: 1.00, aiShoot: 0.60, aiPass: 0.72, gk: 0.72, gkReact: 0.34, shotErr: 1.40, power0: 1.08, power1: 0.97, penErr: 0.085, penReact: 0.12, penRead: 0.32 },
    { id: 'normal', name: '标准', desc: '对手有来有回，门将偶有神扑也会判断失误，推荐给玩过一轮的玩家',
      aiSpeed: 1.12, aiShoot: 0.82, aiPass: 0.88, gk: 0.85, gkReact: 0.27, shotErr: 1.15, power0: 1.00, power1: 1.00, penErr: 0.060, penReact: 0.10, penRead: 0.48 },
    { id: 'hard', name: '挑战', desc: '对手更快更准、门将反应敏捷，想被虐就选它',
      aiSpeed: 1.24, aiShoot: 0.97, aiPass: 0.98, gk: 0.97, gkReact: 0.22, shotErr: 0.95, power0: 0.95, power1: 1.03, penErr: 0.040, penReact: 0.08, penRead: 0.64 },
  ];
  const DIFF_DEFAULT = 'easy';

  function makeCfg(roundIdx, diffId) {
    const r = ROUNDS[roundIdx];
    let d = DIFFICULTIES[1];
    for (let i = 0; i < DIFFICULTIES.length; i++) if (DIFFICULTIES[i].id === diffId) d = DIFFICULTIES[i];
    return {
      label: r.label, opp: r.opp, f: r.f, time: r.time, body: r.body, ring: r.ring, text: r.text,
      aiSpeed: d.aiSpeed * r.f,
      aiShoot: clamp(d.aiShoot * r.f, 0, 1),
      aiPass: clamp(d.aiPass * r.f, 0, 1),
      gk: d.gk * r.f,
      gkReact: d.gkReact / r.f,
      shotErrMul: d.shotErr,
      penErr: d.penErr,
      penReact: d.penReact / r.f,   // 点球 AI 门将反应延迟（秒）
      penRead: d.penRead,           // 点球 AI 门将读对射门方向的概率
      power0: d.power0,
      power1: d.power1,
    };
  }

  // 本地双人对战：双方数值完全对等，不吃单人强化，也不受难度影响
  const VERSUS_CFG = {
    label: '双人对战', opp: '赤焰王朝', aiSpeed: 1.0, aiShoot: 0.82, aiPass: 0.88, gk: 0.86, gkReact: 0.25, time: VERSUS_TIME_DEF,
    f: 1, shotErrMul: 1, penErr: 0.06, penReact: 0.10, penRead: 0.48, power0: 1, power1: 1,
    body: '#dc2626', ring: '#fecaca', text: '#ffffff',
  };

  function makeVersusCfg(sec) {
    const c = VERSUS_CFG;
    return {
      label: c.label, opp: c.opp, aiSpeed: c.aiSpeed, aiShoot: c.aiShoot, aiPass: c.aiPass, gk: c.gk, gkReact: c.gkReact,
      time: sec, f: c.f, shotErrMul: c.shotErrMul, penErr: c.penErr, penReact: c.penReact, penRead: c.penRead,
      power0: c.power0, power1: c.power1, body: c.body, ring: c.ring, text: c.text,
    };
  }

  // 每次开赛、晋级或调整难度时，根据同一份赛前选择生成比赛规则。
  function makeMatchCfg(mode, round) {
    const cfg = mode === 'versus' ? makeVersusCfg(state.versusTime) : makeCfg(round, state.difficulty);
    const prefs = state.formatPrefs[mode];
    cfg.format = prefs.format;
    cfg.targetGoals = prefs.format === 'race' ? prefs.race : 0;
    if (cfg.targetGoals) cfg.time = 0;
    else if (prefs.format === 'timed') cfg.time = prefs.timed;
    return cfg;
  }

  function matchRuleText() {
    return state.cfg.targetGoals ? '先得 ' + state.cfg.targetGoals + ' 球获胜' : state.cfg.time + ' 秒';
  }

  // 单人点球 / 双人点球共用的展示配置（不改变比赛 cfg 的比分语义）
  function makePenCfg(kind, diffId) {
    if (kind === 'duel') {
      const c = makeVersusCfg(VERSUS_TIME_DEF);
      c.label = '点球大战';
      return c;
    }
    const r = ROUNDS[0];
    let d = DIFFICULTIES[1];
    for (let i = 0; i < DIFFICULTIES.length; i++) if (DIFFICULTIES[i].id === diffId) d = DIFFICULTIES[i];
    return {
      label: '点球大战', opp: r.opp, f: 1, time: 0, body: r.body, ring: r.ring, text: r.text,
      aiSpeed: 1, aiShoot: d.aiShoot, aiPass: d.aiPass, gk: d.gk, gkReact: d.gkReact,
      shotErrMul: d.shotErr, penErr: d.penErr, penReact: d.penReact, penRead: d.penRead, power0: 1, power1: 1,
    };
  }

  // 六项球队强化，每项 4 级，仅限单人征程赢球后用金币购买
  const UPGRADES = [
    { name: '冲刺', desc: '全队移动速度 +5%', costs: [60, 100, 150, 210] },
    { name: '重炮', desc: '射门力量 +7%，弹道更准', costs: [60, 100, 150, 210] },
    { name: '传球', desc: '传球更快，提前量更准', costs: [60, 100, 150, 210] },
    { name: '射术', desc: '射门散布 -22%，蓄力更快', costs: [60, 100, 150, 210] },
    { name: '抢断', desc: '抢断范围 +4，更容易断球', costs: [60, 100, 150, 210] },
    { name: '门神', desc: '门将移动 +3.5%，反应更快', costs: [60, 100, 150, 210] },
  ];
  const UP_COUNT = UPGRADES.length;

  // 每队 5 人：2 后卫 + 1 中场 + 1 前锋 + 1 门将（下标 0..4 主队，5..9 客队）
  const ROLE = ['DF', 'DF', 'MF', 'FW', 'GK'];
  const ROLE_NAMES = { DF: '后卫', MF: '中场', FW: '前锋', GK: '门将' };
  const TEAM_N = 5;
  const TEAM_SIZE = TEAM_N * 2;
  const NUMBERS = [4, 5, 8, 9, 1, 3, 6, 10, 11, 1];
  const SKINS = ['#f2c7a5', '#d9a074', '#8d5a3b', '#f5d0b0', '#c68a5f'];
  const HAIRS = ['#1f2937', '#3f2a1d', '#0f172a', '#b45309', '#e5e7eb'];

  // 阵型站位：主队基准，客队按场地中心镜像（x→1600-x，y→900-y）
  const HOME_BASE = [
    { x: 400, y: 280 }, { x: 400, y: 620 }, { x: 660, y: 450 }, { x: 1000, y: 430 }, { x: FIELD.x + 34, y: CY },
  ];
  const KICKOFF_BASE = [
    { x: 470, y: 300 }, { x: 470, y: 600 }, { x: 630, y: 540 }, { x: 760, y: CY }, { x: FIELD.x + 34, y: CY },
  ];
  const HOMES = [];
  const KICKOFF = [];
  for (let i = 0; i < TEAM_SIZE; i++) {
    const b = HOME_BASE[i % TEAM_N], k = KICKOFF_BASE[i % TEAM_N];
    if (i < TEAM_N) { HOMES.push({ x: b.x, y: b.y }); KICKOFF.push({ x: k.x, y: k.y }); }
    else { HOMES.push({ x: CX * 2 - b.x, y: WORLD.h - b.y }); KICKOFF.push({ x: CX * 2 - k.x, y: WORLD.h - k.y }); }
  }
  const CONFETTI = ['#facc15', '#22d3ee', '#f472b6', '#4ade80', '#fb923c', '#ffffff'];

  // 点球大战参数
  const PEN_DIVE_REACH = 116;   // 点球门将飞身可覆盖的纵向距离（扩大后两侧死角也能扑到）
  const PEN_DIVE_TIME = 0.28;
  const PEN_DOWN_TIME = 0.52;
  const PEN_RESULT_HOLD = 1.55;
  const PEN_SPOT = 288;         // 点球点到门线距离（比初版 232 后移，增加射门难度与门将反应空间）
  const PEN_RUN_BACK = 88;      // 助跑起点比「站在球后 22 像素」再后退的距离：球员先退到远处，按键后冲上来踢
  const PEN_RUN_DIST = PEN_RUN_BACK + 14; // 助跑实际水平距离：起点（球后 22+88）→ 触球点（球后 8）= 102 像素
  const PEN_RUN_TIME = 0.70;    // 助跑时长（秒）：从远处起跑、越跑越快冲向球，触球瞬间才按当时操作定方向
  const PEN_SHOT_SPEED = 1220;  // 点球固定球速（px/s）：不用选力度；出脚到过线约 0.24 秒，比常规比赛满力射门（约 1090）更快，门将看清再反应来不及
  const PEN_SHOT_POWER = 0.80;  // 记入 ball.power 的固定力度（只用于扑救特效配色，不触发重炮）
  const PEN_BALL_DAMP = 0.55;   // 点球场景里球速每秒的指数衰减系数（stepPenBall 与 AI 门将预判共用）
  const PEN_CATCH_MAX_SPEED = 420; // 点球里慢于该速度的来球只要被门将挡到（站定 / 飞身 / 倒地）就一律直接没收；更快的球一律扑出
  const PEN_AI_CENTER = 26;     // 点球 AI 门将读成中路（|读到的落点 - 球门中心| 小于该值）就原地站定封堵，不飞身
  const PEN_AI_REACT_DEF = 0.10; // 点球 AI 门将默认反应延迟（秒）
  const PEN_AI_READ_DEF = 0.48;  // 点球 AI 门将默认读对方向的概率
  // 禁区（与球场白线绘制一致：纵深 200、宽度 420）与 AI 禁区防守放铲
  const BOX_W = 200;
  const BOX_H = 420;
  const AI_BOX_FOUL_CHANCE = 0.55; // 单人征程：玩家带球杀入禁区时，AI 后卫本次进攻选择放铲的概率
  const AI_BOX_FOUL_R = 48;     // AI 后卫距持球者多近时起铲（滑铲命中半径 45，贴身才铲得到）
  const AI_BOX_FOUL_CD = 5.0;   // 两次 AI 禁区放铲之间的最短间隔（秒）
  // 禁区内犯规判罚衔接：裁判从中场跑向犯规点 → 鸣哨并指向点球点 → 提示「犯规，点球」→ 自然切入点球画面
  const FOUL_REVIEW_TIME = 2.30; // 犯规到进入点球画面的总时长（秒）
  const FOUL_REF_SPEED = 330;    // 裁判跑动速度（像素/秒）
  const FOUL_REF_OFFSET = 250;   // 裁判起跑点距犯规点的水平距离（从中场方向跑来）

  // 球员技能条（每人独立）：满槽才可触发，用完后清空并按 SKILL_RECOVER 秒独立恢复
  const SKILL_RECOVER = 3.2;    // 技能条从 0 恢复到满所需时间（秒）——每名球员各自计时
  const DASH_TIME = 0.36;       // 持球加速持续（秒）
  const DASH_MUL = 1.68;        // 持球加速时的移动速度倍率
  const SLIDE_TIME = 0.34;      // 滑铲持续（秒）
  const SLIDE_SPEED = 580;      // 滑铲初速度（像素/秒）
  const SLIDE_R = 30;           // 滑铲命中判定半径（对对手身体）
  const STUN_TIME = 0.95;       // 被铲中对手的眩晕时长（秒）
  const SLIDE_DOWN_TIME = 0.62; // 滑铲未命中后自己倒地后摇（秒）

  // ======================================================================
  // 技能模式：疾跑 / 滑铲是独立的基本技能（冷却 3.2 秒，所有模式可用）；
  // 这里的 SKILLS 是「独特技能」：赛前携带 1 个，只有主控球员可以释放。
  // 基本技能按球员冷却，独特技能按阵营冷却：切换主控球员不会刷新冷却；AI 不会主动放独特技能。
  // ======================================================================
  const BASIC_CD = SKILL_RECOVER;      // 基本技能（疾跑 / 滑铲）冷却
  const SKILLS = [
    { id: 'wall', name: '冰晶壁垒', icon: '墙', color: '#7dd3fc', tag: '障碍 · 防守', cd: 12, short: '门前或身前竖起冰墙，我方可通过',
      desc: '无球施放时在自家球门前竖起一道覆盖球门宽度的冰墙，持球施放时改为在当前主控球员前方竖起；持续 3 秒：我方球员（含幻影）可自由穿过，敌方球员会被阻挡；可挡下一次普通射门并震碎冰墙，大力射门（蓄力重炮 / 幻影重炮）可直接击碎冰墙，普通传球与带球碰到则弹开（不消耗次数）。',
      limit: '冷却 12 秒 · 存在 3 秒 · 挡 1 次射门 · 重炮可击碎' },
    { id: 'gold', name: '金身护体', icon: '金', color: '#fde047', tag: '金身 · 加速', cd: 12, short: '全队 2.5 秒金身 + 加速',
      desc: '2.5 秒金身作用于我方所有球员（含门将与幻影）：免疫眩晕、冰冻、减速、沉默、魅惑以及普通抢断与滑铲，球权受保护；期间全队移动速度提升 25%。',
      limit: '冷却 12 秒 · 持续 2.5 秒 · 我方全队 + 加速 25%' },
    { id: 'missile', name: '制导导弹', icon: '弹', color: '#fb923c', tag: '追踪 · 范围爆炸', cd: 14, short: '追踪对方主控，命中爆炸击退并眩晕',
      desc: '无需持球：发射一枚自动追踪对方主控球员的制导导弹（单人模式追踪对方前锋，双人模式追踪对方真人主控）。命中后触发范围爆炸（半径 170）：直接命中者掉球并眩晕 0.95 秒，范围内的其他敌方球员被向外击退并眩晕 0.6 秒；金身可以弹开导弹，闪现可以甩开。',
      limit: '冷却 14 秒 · 追踪 2.6 秒 · 爆炸半径 170 · 眩晕 0.95 / 0.6 秒' },
    { id: 'clone', name: '幻影分身', icon: '分', color: '#67e8f9', tag: '分身 · 增强', cd: 15, short: '召唤两名强力抢断、接传球能重炮射门的幻影',
      desc: '召唤两名 AI 幻影，持续 5 秒。幻影移速提高 25%，抢断半径增加 10 像素，会提前跑位接应。每名幻影首次接到己方主控的传球时会立即踢出一记重炮，受沉默时无法射门。抢断、捡球或接普通队友的传球不消耗这次机会。',
      limit: '冷却 15 秒 · 持续 5 秒 · 移速 +25% · 抢断半径 +10' },
    { id: 'flash', name: '空间闪现', icon: '闪', color: '#22d3ee', tag: '瞬移 · 机动', cd: 12, maxCharges: 2, short: '朝按键方向瞬移 150 像素，可储存 2 次',
      desc: '沿当前按下的移动方向（没按方向时沿最近移动朝向）瞬间瞬移 150 像素，可越过球员；带球时球随人走；不能穿过冰墙或越出边线。每回合开始只默认存有 1 次，开始后按 12 秒冷却回充第 2 次（至多 2 次）；两次释放之间至少间隔 1 秒。',
      limit: '每回合起始 1 次 · 至多 2 次 · 12 秒回充 · 间隔 1 秒 · 距离 150 像素' },
    { id: 'stop', name: '时光停滞', icon: '停', color: '#c4b5fd', tag: '时间 · 停滞', cd: 18, short: '时间静止 4 秒，仅双方主控与门将能动',
      desc: '让时间凝固 4 秒：画面变暗，只有双方主控球员保持明亮并能移动（单人模式对方主控为对方前锋），双方门将也能移动，其余球员全部静止；停滞期间无法切换主控球员。',
      limit: '冷却 18 秒 · 持续 4 秒 · 仅主控与门将可动' },
    { id: 'frost', name: '霜冻陷阱', icon: '霜', color: '#93c5fd', tag: '减速 · 冰冻', cd: 11, short: '跟随自身移动的冰霜领域，减速并冻结敌人',
      desc: '以自身为中心展开半径 96、持续 5 秒的霜冻领域，并跟随你一起移动：敌人进入后减速 50%，连续停留 0.7 秒被冰冻 1.3 秒（随后 2.5 秒免疫再次冰冻）；金身免疫。',
      limit: '冷却 11 秒 · 持续 5 秒 · 半径 96 · 跟随施法者' },
    { id: 'power', name: '蓄力重炮', icon: '炮', color: '#f97316', tag: '暴力射门', cd: 12, short: '击晕沿途敌人，只有门将能阻挡',
      desc: '必须持球发动：立刻朝对方球门踢出一记满蓄力重炮（按住上/下可选射门角度），球速极快且不会被打断；击晕沿途的敌方场上球员 0.6 秒，金身免疫，场上球员无法拦截或抢断，冰墙也会被直接击碎，只有对方门将可以扑救。无球按下不触发、不进冷却。',
      limit: '冷却 12 秒 · 需持球 · 只能被门将防守' },
    { id: 'silence', name: '静默领域', icon: '默', color: '#c084fc', tag: '沉默 · 控制', cd: 12, short: '沉默周围敌人并大幅减速',
      desc: '以自身为中心 200 像素释放沉默脉冲：范围内的敌方场上球员沉默 2.2 秒（不能传球、射门或使用技能）并减速 45%；金身免疫。',
      limit: '冷却 12 秒 · 半径 200 · 沉默 2.2 秒 · 减速 45%' },
    { id: 'camo', name: '迷彩球衣', icon: '迷', color: '#86efac', tag: '隐身 · 混淆', cd: 16, short: '全员同色，敌方普通球员停止追球',
      desc: '迷彩持续 5 秒，双方球衣变为迷彩绿，敌方主控的光环和头顶角标隐藏。敌方普通球员回守阵型，不主动追球，敌方主控与门将仍能行动。传球后迷彩继续生效，施法者射门或被抢断时现形。',
      limit: '冷却 16 秒 · 持续 5 秒 · 传球不打断 · 射门 / 被断现形' },
    { id: 'charm', name: '魅惑', icon: '魅', color: '#f472b6', tag: '控制 · 颠倒', cd: 13, short: '颠倒对方主控球员的方向控制',
      desc: '对对方主控球员施加 3 秒魅惑：上下左右方向控制完全颠倒（单人模式作用于对方前锋，双人模式作用于对方真人主控）；魅惑期间对方切换主控球员时，魅惑效果与剩余时间会延续到新的主控球员身上，不重置也不提前解除；金身免疫。',
      limit: '冷却 13 秒 · 持续 3 秒 · 目标：对方主控' },
    { id: 'thunder', name: '雷霆链锁', icon: '雷', color: '#fde047', tag: '连锁 · 爆发', cd: 14, short: '闪电连锁击中附近至多 3 名敌人',
      desc: '释放瞬间以自身为起点，在 280 像素内连锁劈中至多 3 名敌人：每人眩晕 0.85 秒，持球者直接掉球；金身免疫。范围内没有敌人时不触发、不进冷却。',
      limit: '冷却 14 秒 · 范围 280 · 最多 3 人 · 眩晕 0.85 秒' },
    { id: 'vortex', name: '引力黑洞', icon: '洞', color: '#818cf8', tag: '聚怪 · 坍缩', cd: 15, short: '身前生成黑洞，追向最近敌人并拉扯坍缩',
      desc: '在当前主控球员前方 230 像素处制造持续 3.5 秒、半径 125 的引力黑洞：黑洞会以中速（约 100 像素/秒）持续朝距离最近的敌方场上球员靠近，不断把范围内的敌人往中心拉并减速；黑洞坍缩时范围内敌人眩晕 0.7 秒，持球者掉球；金身免疫。',
      limit: '冷却 15 秒 · 持续 3.5 秒 · 半径 125 · 身前生成 · 自动追最近敌人' },
    { id: 'meteor', name: '天降陨石', icon: '陨', color: '#fb7185', tag: '延迟 · 区域', cd: 15, short: '1 秒后陨石砸向对方主控，留下 3 秒区域每秒眩晕',
      desc: '锁定对方主控球员当前脚下位置，1 秒后陨石砸落：半径 112 内的敌人眩晕 1.15 秒并掉球，可被走位、闪现或位移躲开；砸落后原地形成持续 3 秒的陨石区域，区域内每隔 1 秒眩晕一次敌人（每次 0.55 秒）；金身免疫。',
      limit: '冷却 15 秒 · 延迟 1 秒 · 区域 3 秒 · 每秒眩晕' },
    { id: 'swap', name: '乾坤换位', icon: '换', color: '#38bdf8', tag: '换位 · 减速', cd: 12, short: '与对方主控瞬间换位，并减速对方 45%',
      desc: '与对方主控球员瞬间交换位置：各自带着脚下的球换位，自由球留在原地；换位后对对方主控球员施加持续 3 秒、降低 45% 移动速度的减速效果；目标处于金身时无法换位。金身与换位期间均不会被打断。',
      limit: '冷却 12 秒 · 瞬发 · 换位后对方减速 45% / 3 秒' },
    { id: 'ram', name: '狂暴冲撞', icon: '撞', color: '#f43f5e', tag: '冲撞 · 破阵', cd: 13, maxCharges: 2, short: '沿方向冲撞，可储存 2 次连续释放',
      desc: '沿当前按下的方向（没按则沿朝向）以 504 像素/秒的速度冲撞 0.65 秒：途中撞到的敌人眩晕 0.95 秒并被击退，持球者直接掉球；金身无效，撞到冰墙会提前停下。每回合开始只默认存有 1 次，开始后按 13 秒冷却回充第 2 次（至多 2 次）；冲撞中或刚结束时再次按键可直接衔接下一次冲撞（不卡顿、不吞键），连续释放的第二次冲撞距离衰减为 80%。',
      limit: '每回合起始 1 次 · 至多 2 次 · 13 秒回充 · 持续 0.65 秒 · 二连距离 80%' },
  ];
  const SKILL_COUNT = SKILLS.length;
  const SKILL_ID = {};
  for (let k = 0; k < SKILL_COUNT; k++) SKILL_ID[SKILLS[k].id] = k;
  // 技能参数（集中在此，调平衡只改这一段）
  const FLASH_DIST = 150;          // 空间闪现距离
  const FLASH_MAX_CHARGES = 2;     // 空间闪现最多储存次数
  const FLASH_MIN_GAP = 1.0;       // 空间闪现两次释放的最小间隔（秒）
  const WALL_GOAL_DIST = 96;       // 冰墙距本方门线的距离
  const WALL_FRONT_DIST = 60;      // 持球时冰墙距主控球员的距离（生成在主控身前）
  const WALL_LIFE = 3.0;           // 冰墙存在时间
  const WALL_HALF = 104;           // 冰墙半长（总宽 208，覆盖球门）
  const WALL_HALF_T = 10;          // 冰墙半厚
  const WALL_BOUNCE_E = 0.5;       // 足球撞冰墙的能量保留
  const GOLD_TIME = 2.5;           // 金身持续（v3.4：2.5 秒）
  const GOLD_SPEED = 1.25;         // 金身期间移动速度倍率（金身同时附带加速）
  const MISSILE_SPEED = 640;       // 制导导弹飞行速度
  const MISSILE_TURN = 5.5;        // 制导导弹最大转向角速度（弧度/秒）
  const MISSILE_LIFE = 2.6;        // 制导导弹最长飞行时间
  const MISSILE_STUN = 0.95;       // 直接命中眩晕
  const MISSILE_HIT_R = 24;        // 命中判定半径
  const MISSILE_BLAST_R = 170;     // 命中后的范围爆炸半径
  const MISSILE_BLAST_STUN = 0.60; // 爆炸范围内其他敌人的眩晕时长
  const MISSILE_KNOCK = 380;       // 爆炸击退初速度（像素/秒）
  const CLONE_LIFE = 5.0;          // 幻影分身持续
  const CLONE_COUNT = 2;           // 每方同时存在的幻影数量
  const CLONE_SPEED_MUL = 1.25;    // 幻影移动速度倍率
  const CLONE_STEAL_BONUS = 10;    // 幻影额外抢断半径
  const POWER_STUN = 0.60;         // 重炮沿途命中眩晕（同一脚只晕每人一次）
  const CLONE_PASS_LEAD = 0.19;    // 幻影接应队友传球时的提前量（比普通 AI 的 0.10 更灵敏）
  const CLONE_VOLLEY_MIN_SPEED = 140;  // 低于此速度已是散球，捡球不消耗重炮机会
  const STOP_TIME = 4.0;           // 时光停滞持续（秒）
  const FROST_R = 96;              // 霜冻领域半径（已增强）
  const FROST_LIFE = 5.0;          // 霜冻领域持续（已增强，跟随施法者）
  const FROST_CHILL = 0.7;         // 连续停留多久被冰冻（已缩短）
  const FROST_FREEZE = 1.3;        // 冰冻时长（已延长）
  const FROST_IMMUNE = 2.5;        // 冰冻后的免疫时长
  const FROST_SLOW = 0.5;          // 霜冻减速倍率（-50%，已增强）
  const SILENCE_R = 200;           // 静默领域半径
  const SILENCE_TIME = 2.2;        // 沉默时长
  const SILENCE_SLOW = 0.55;       // 沉默减速倍率（-45%，已加强）
  const CAMO_TIME = 5.0;           // 迷彩隐身时长（v3.3 统一为 5 秒）
  const CHARM_TIME = 3.0;          // 魅惑时长（v3.4：3 秒）
  const THUNDER_R = 280;           // 雷霆链锁索敌半径
  const THUNDER_CHAIN = 3;         // 最多命中人数
  const THUNDER_STUN = 0.85;       // 雷霆眩晕
  const VORTEX_DIST = 230;         // 黑洞放置距离（主控球员前方）
  const VORTEX_R = 125;            // 黑洞半径
  const VORTEX_LIFE = 3.5;         // 黑洞持续（v3.4：3.5 秒）
  const VORTEX_PULL = 190;         // 黑洞拉扯强度（像素/秒，中心附近更快）
  const VORTEX_STUN = 0.7;         // 坍缩眩晕
  const VORTEX_SPEED = 100;        // 黑洞追向最近敌人的移动速度（像素/秒，中速）
  const VORTEX_STOP_R = 8;         // 黑洞距目标小于该值时不再继续贴近
  const METEOR_DELAY = 1.0;        // 陨石延迟
  const METEOR_R = 112;            // 陨石爆炸半径
  const METEOR_STUN = 1.15;        // 陨石砸落初始眩晕
  const METEOR_ZONE_LIFE = 3.0;    // 陨石区域持续（秒）
  const METEOR_ZONE_TICK = 1.0;    // 陨石区域每隔多久眩晕一次（秒）
  const METEOR_ZONE_STUN = 0.55;   // 陨石区域每次眩晕时长
  const METEOR_ZONE_MAX = 4;       // 陨石区域对象池上限
  const SWAP_SLOW_TIME = 3.0;      // 乾坤换位后对对方主控的减速持续
  const SWAP_SLOW_MUL = 0.55;      // 乾坤换位减速倍率（降低 45% 移速）
  const RAM_TIME = 0.65;           // 狂暴冲撞持续
  const RAM_SPEED = 504;           // 狂暴冲撞速度
  const RAM_R = 34;                // 冲撞命中半径
  const RAM_STUN = 0.95;           // 冲撞眩晕
  const RAM_KNOCK = 170;           // 冲撞击退速度
  const RAM_MAX_CHARGES = 2;       // 狂暴冲撞最多储存次数
  const RAM_CHAIN_WINDOW = 0.9;    // 冲撞结束后仍视为「连续释放」的衔接窗口（秒）
  const RAM_CHAIN_MUL = 0.8;       // 连续释放时第二次冲撞的距离倍率（80%）
  const SKILL_MODE_KEY = 'lvq2_skillmode';   // 比赛模式记忆（normal 普通 / skill 技能）
  const SKILL_SEL_KEY = 'lvq2_skills_v3';    // 携带独特技能记忆（v3：按 id 存储，兼容旧版下标存档）

  // ---- 技能模式增益球（buff orb）与随机增益 ----
  // 技能模式下每隔 10~20 秒刷新一颗（场上至多 2 个）；任何球员（含 AI）靠近即自动拾取，随机获得一种增益
  // v3.3：所有增益统一持续 5 秒；增益球视觉改为缩小的像素风
  const ORB_MAX = 2;
  const ORB_LIFE = 12.0;       // 单个增益球在场上的存活时间
  const ORB_FIRST = 4.0;       // 开局后第一颗增益球出现的时间
  const ORB_MIN_GAP = 10.0;    // 刷新间隔下限（秒）
  const ORB_MAX_GAP = 20.0;    // 刷新间隔上限（秒）
  const ORB_PICK_R = 75;       // 拾取半径（球员中心到球心）
  const ORB_PIX = 2;           // 像素风：每个像素块的世界尺寸
  const ORB_GRID = 14;         // 像素风：14×14 像素块（含 1 格深色描边）
  const BUFF_DUR = 5.0;        // 增益统一持续时间（秒）
  const BUFFS = [
    { id: 'speed', name: '疾风之靴', icon: '靴', color: '#38bdf8', field: 'bSpeedT', short: '移动速度 +30%',
      pix: ['...###', '..##..', '.###..', '####..', '..##..', '.##...'] },
    { id: 'power', name: '重炮强化', icon: '力', color: '#f97316', field: 'bPowerT', short: '射门力量 +22%',
      pix: ['..##..', '.####.', '######', '..##..', '..##..', '..##..'] },
    { id: 'acc', name: '精准瞄射', icon: '准', color: '#22d3ee', field: 'bAccT', short: '射门散布 -70%',
      pix: ['..##..', '..##..', '######', '######', '..##..', '..##..'] },
    { id: 'cd', name: '冷却加速', icon: '冷', color: '#a78bfa', field: '', team: true, short: '技能冷却 -40% 并加速流转',
      pix: ['######', '.#..#.', '..##..', '..##..', '.#..#.', '######'] },
    { id: 'pass', name: '稳健传球', icon: '传', color: '#4ade80', field: 'bPassT', short: '传球不会被拦截',
      pix: ['..#...', '...#..', '######', '######', '...#..', '..#...'] },
    { id: 'shield', name: '护球大师', icon: '护', color: '#fbbf24', field: 'bShieldT', short: '持球时免疫普通抢断',
      pix: ['######', '######', '######', '.####.', '..##..', '..#...'] },
    { id: 'frenzy', name: '狂攻节奏', icon: '狂', color: '#fb7185', field: 'bFrenzyT', short: '蓄力速度 +80%',
      pix: ['..##..', '.#..#.', '#.##.#', '######', '######', '.####.'] },
    { id: 'iron', name: '钢铁意志', icon: '钢', color: '#94a3b8', field: 'bIronT', short: '眩晕 / 冰冻时长减半',
      pix: ['..##..', '.####.', '######', '######', '.####.', '..##..'] },
  ];
  const BUFF_COUNT = BUFFS.length;
  const BUFF_FIELDS = ['bSpeedT', 'bPowerT', 'bAccT', 'bPassT', 'bShieldT', 'bFrenzyT', 'bIronT'];

  // ======================================================================
  // 二、工具、随机数与对象池
  // ======================================================================
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  let rngState = 0x9e3779b9;
  function rng() {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  }
  let vrngState = 0x1234abcd;
  function vrng() {
    vrngState = (Math.imul(vrngState, 1664525) + 1013904223) >>> 0;
    return vrngState / 4294967296;
  }

  function attackDir(team) { return team === 0 ? 1 : -1; }
  function attackGoalX(team) { return team === 0 ? FR : FIELD.x; }
  function ownGoalX(team) { return team === 0 ? FIELD.x : FR; }
  function teamStart(team) { return team * TEAM_N; }
  // 持球者是否位于「自己进攻方向」的对方禁区内：防守方在这里放铲就是犯规，判点球
  function inAttackingBox(p) {
    const gx = attackGoalX(p.team), dir = attackDir(p.team);
    const depth = (gx - p.x) * dir;
    return depth >= 0 && depth <= BOX_W && Math.abs(p.y - CY) <= BOX_H * 0.5;
  }

  // ---- 技能模式与主控切换的通用小工具 ----
  function skillSelIndexForTeam(team) {
    if (state.mode === 'versus') return team === 0 ? 1 : 2;
    return 0;
  }
  function skillDefForTeam(team) {
    if (!state.skillMode) return null;
    let idx = state.skillSel[skillSelIndexForTeam(team)];
    if (idx < 0 || idx >= SKILL_COUNT) idx = 0;
    return SKILLS[idx];
  }
  function skillIdForTeam(team) {
    const d = skillDefForTeam(team);
    return d ? d.id : '';
  }
  function skillNameForTeam(team) {
    const d = skillDefForTeam(team);
    return d ? d.name : '无技能';
  }
  function isHumanCtrlPlayer(p) {
    if (p.i === state.controlIdx) return true;
    return state.mode === 'versus' && p.i === state.controlIdx2;
  }
  // 双方「主控球员」：双人模式是两位真人的主控；单人模式对方没有真人主控，取对方前锋（与导弹 / 魅惑 / 陨石的目标一致）
  function isMainPlayer(p) {
    if (p.i === state.controlIdx) return true;
    if (state.mode === 'versus') return p.i === state.controlIdx2;
    return p.i === enemyMainIdxFor(0);
  }
  // 魅惑延续：主控从 oldIdx 切到 newIdx 时，若旧主控处于魅惑，效果与剩余时间转给新主控（不重置也不提前解除）
  function transferCharmMain(team, oldIdx, newIdx) {
    if (oldIdx === newIdx || oldIdx < 0 || newIdx < 0) return;
    const a = players[oldIdx], b = players[newIdx];
    if (!a || !b || a.charmT <= 0) return;
    const rem = a.charmT;
    a.charmT = 0;
    b.charmT = Math.max(b.charmT, rem);
    b.flash = Math.max(b.flash, 0.3);
    spawnRing(b.x, b.y, 8, 56, 0.32, '#f472b6', 4);
    showEvent('魅惑延续 · 剩余 ' + b.charmT.toFixed(1) + ' 秒！', team !== 0);
  }
  // 某阵营当前是否有球员处于迷彩球衣状态
  function teamCamoActive(team) {
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (p.active && p.team === team && p.camoT > 0) return true;
    }
    return false;
  }
  // 迷彩球衣：生效期间仅隐藏敌方当前主控球员的光环，其他球员不受影响；效果结束自动恢复
  function haloHiddenForMain(p) {
    if (!p) return false;
    return p.team === 0 ? teamCamoActive(1) : teamCamoActive(0);
  }
  // 时光停滞期间：只有双方主控球员与门将可以移动 / 行动，其余球员被冻结
  function frozenByStop(p) {
    return state.stopT > 0 && state.phase === 'play' && state.mode !== 'penalty' && !p.isGK && !isMainPlayer(p);
  }
  // 钢铁意志：眩晕 / 冰冻时长减半
  function stunDur(p, t) {
    return p.bIronT > 0 ? t * 0.5 : t;
  }
  // 某名球员当前某种增益的剩余时间（冷却加速为阵营级）
  function buffTimeFor(p, k) {
    const d = BUFFS[k];
    if (d.team) return state.buffCdT[p.team];
    return p[d.field] || 0;
  }
  function speedMulOf(p) {
    let m = 1;
    if (p.slowT > 0) m *= p.slowMul;
    if (p.goldT > 0) m *= GOLD_SPEED;
    if (p.bSpeedT > 0) m *= 1.3;
    return m;
  }
  function resetPlayerStatus(p) {
    p.slowT = 0; p.slowMul = 1; p.frozenT = 0; p.freezeImmT = 0; p.chillT = 0; p.frostIn = false;
    p.silenceT = 0; p.goldT = 0; p.camoT = 0; p.powerBuffT = 0;
    p.cloneT = 0; p.cloneGotBall = false;
    p.charmT = 0; p.ramT = 0; p.ramFx = 0; p.ramHitMask = 0; p.ramChain = 0; p.ramChainT = 0; p.ramMul = 1;
    p.bSpeedT = 0; p.bPowerT = 0; p.bAccT = 0; p.bPassT = 0; p.bShieldT = 0; p.bFrenzyT = 0; p.bIronT = 0;
  }
  // 关闭幻影并（可选）放掉它脚下的球
  function deactivateClone(p, poof) {
    if (!p.isClone || !p.active) return;
    if (ball.owner === p) {
      ball.owner = null;
      const pw = p.team === 0 ? 1 : -1;
      ball.vx = pw * 90 + (vrng() - 0.5) * 80; ball.vy = (vrng() - 0.5) * 100;
      ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.powerStrike = false; ball.parryT = 0;
    }
    if (poof) {
      spawnRing(p.x, p.y, 8, 46, 0.30, '#a5f3fc', 4);
      for (let k = 0; k < 8; k++) {
        const a = vrng() * TAU, s = 40 + vrng() * 90;
        emitParticle(p.x, p.y - 12, Math.cos(a) * s, Math.sin(a) * s - 24, 0.22 + vrng() * 0.16, 2 + vrng() * 2,
          k % 2 ? '#cffafe' : '#ffffff', 0, false, true);
      }
    }
    p.active = false; p.cloneLife = 0;
    p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0;
    p.dashT = 0; p.slideT = 0; p.stunT = 0; p.downT = 0; p.kickT = 0;
    resetPlayerStatus(p);
  }
  function clearClones(poof) {
    for (let t = 0; t < 2; t++) {
      for (let c = 0; c < 2; c++) deactivateClone(players[CLONE_BASE + t * 2 + c], poof);
    }
  }
  // 独特技能储存次数：狂暴冲撞 / 空间闪现最多 2 次，其余技能 1 次
  function maxChargesOfTeam(team) {
    if (team !== 0 && team !== 1) return 1;
    const def = skillDefForTeam(team);
    if (!def) return 1;
    if (def.id === 'flash') return FLASH_MAX_CHARGES;
    if (def.id === 'ram') return RAM_MAX_CHARGES;
    return 1;
  }
  function specialChargesOf(team) {
    if (team !== 0 && team !== 1) return 0;
    return clamp(state.charges.special[team], 0, maxChargesOfTeam(team));
  }
  // 消耗 1 次储存；消耗后若未满且当前没有回充计时，则开始按技能冷却回充下一次
  function useSpecialCharge(team, def) {
    playFx('skill');
    const mx = maxChargesOfTeam(team);
    const c = specialChargesOf(team);
    state.charges.special[team] = Math.max(0, c - 1);
    if (state.cd.special[team] <= 0 && state.charges.special[team] < mx) state.cd.special[team] = def.cd;
  }
  function controlledPlayer(team) {
    return players[team === 0 ? state.controlIdx : state.controlIdx2];
  }
  function basicProgress(p) {
    return clamp(1 - p.basicCd / BASIC_CD, 0, 1);
  }
  function clearCooldowns() {
    for (const p of players) p.basicCd = 0;
    for (let t = 0; t < 2; t++) {
      state.specialGap[t] = 0;
      const mx = maxChargesOfTeam(t);
      const def = skillDefForTeam(t);
      // 每回合开始默认只存有 1 次；可储存 2 次的技能从回合开始即按冷却回充第 2 次（至多 2 次）
      state.charges.special[t] = 1;
      state.cd.special[t] = (mx > 1 && def) ? def.cd : 0;
    }
  }
  function resetCd(team, kind) {
    if (team !== 0 && team !== 1) return;
    if (kind === 'basic') controlledPlayer(team).basicCd = 0;
    else { state.cd.special[team] = 0; state.specialGap[team] = 0; state.charges.special[team] = maxChargesOfTeam(team); }
  }
  function clearFieldSkills() {
    for (let i = 0; i < WALL_MAX; i++) skillWalls[i].active = false;
    for (let i = 0; i < ZONE_MAX; i++) { frostZones[i].active = false; frostZones[i].follow = -1; }
    for (let i = 0; i < MISSILE_MAX; i++) missiles[i].active = false;
    for (let i = 0; i < VORTEX_MAX; i++) vortices[i].active = false;
    for (let i = 0; i < METEOR_MAX; i++) meteors[i].active = false;
    for (let i = 0; i < METEOR_ZONE_MAX; i++) meteorZones[i].active = false;
    for (let i = 0; i < ZAP_MAX; i++) zaps[i].active = false;
    for (let i = 0; i < ORB_MAX; i++) orbs[i].active = false;
    ball.passTo = -1;
    ball.homingT = 0; ball.homingX = 0; ball.homingY = 0; ball.powerStrike = false; ball.passSafe = false;
    state.stopT = 0; state.stopTeam = 0;
    state.buffCdT[0] = 0; state.buffCdT[1] = 0;
    state.orbT = ORB_FIRST;
    clearClones(false);
  }
  // 对方「主控球员」：双人模式是对方真人当前操控的球员；单人模式对方由 AI 控制，取对方前锋（最具威胁的进攻点）
  function enemyMainIdxFor(team) {
    const enemy = 1 - team;
    if (state.mode === 'versus') return enemy === 0 ? state.controlIdx : state.controlIdx2;
    const fw = enemy * TEAM_N + 3;
    return fw;
  }
  function enemyMainFor(team) {
    const idx = enemyMainIdxFor(team);
    const q = players[idx];
    return q && q.active ? q : null;
  }
  function snapBallToOwner() {
    const o = ball.owner;
    if (!o) return;
    ball.x = clamp(o.x + o.dirX * 22, FIELD.x + 4, FR - 4);
    ball.y = clamp(o.y + o.dirY * 22, FIELD.y + 4, FB - 4);
    ball.trailLen = 0; ball.trailHead = 0;
  }
  // 强制持球者掉球：球弹到脚前并进入短暂不能立刻捡回的窗口
  function forceDropBall(owner, dx, dy, speed) {
    if (!owner || ball.owner !== owner) return false;
    const ang = Math.atan2(dy || (owner.y - CY), dx || (owner.dirX >= 0 ? 1 : -1));
    ball.owner = null;
    ball.x = clamp(owner.x + Math.cos(ang) * 20, FIELD.x + 6, FR - 6);
    ball.y = clamp(owner.y + Math.sin(ang) * 20, FIELD.y + 6, FB - 6);
    ball.vx = Math.cos(ang) * speed; ball.vy = Math.sin(ang) * speed;
    ball.speed2 = speed * speed;
    ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.powerStrike = false; ball.parryT = 0; ball.passSafe = false;
    ball.lastTeam = owner.team; ball.lastTouch = owner;
    ball.trailLen = 0; ball.trailHead = 0;
    owner.pickupCd = Math.max(owner.pickupCd, 0.95);
    owner.shieldT = 0; owner.tackleCd = Math.max(owner.tackleCd, 0.5);
    return true;
  }
  // 当前站位最靠前的前锋：同队前锋里离对方球门最近的那个（每队 1 名前锋，按进攻方向比较 x）
  function frontForwardIdx(team) {
    const start = team * TEAM_N, dir = attackDir(team);
    let best = -1, bestProg = -GM;
    let fb = -1, fbProg = -GM;
    for (let k = 0; k < TEAM_N; k++) {
      const q = players[start + k];
      if (q.isGK) continue;
      const prog = (q.x - CX) * dir;
      if (q.role === 'FW' && prog > bestProg) { bestProg = prog; best = q.i; }
      else if (prog > fbProg) { fbProg = prog; fb = q.i; }
    }
    return best >= 0 ? best : fb;
  }
  function switchControlToFront(team, silent) {
    const idx = frontForwardIdx(team);
    if (idx < 0) return false;
    if (team === 0) {
      if (state.controlIdx !== idx) {
        transferCharmMain(0, state.controlIdx, idx);
        state.controlIdx = idx;
        state.charging = false; state.charge = 0;
        if (!silent) players[idx].flash = 0.4;
      }
    } else {
      if (state.mode !== 'versus') return false;   // 单人模式客队是 AI，不存在主控切换
      if (state.controlIdx2 !== idx) {
        transferCharmMain(1, state.controlIdx2, idx);
        state.controlIdx2 = idx;
        state.charging2 = false; state.charge2 = 0;
        if (!silent) players[idx].flash = 0.4;
      }
    }
    return true;
  }
  function focusFrontForHumans(silent) {
    switchControlToFront(0, silent);
    if (state.mode === 'versus') switchControlToFront(1, silent);
  }

  // ---- 全局状态 ----
  const state = {
    screen: 'menu',          // menu | playing | pause | result | champion | versusEnd | draw | penEnd | keys
    mode: 'solo',            // solo | versus | penalty
    phase: 'kickoff',        // kickoff | play | foul | goal | ended | penReady | penFlight | penResult | penOver
    golden: false,
    round: 0,
    difficulty: DIFF_DEFAULT,
    versusTime: VERSUS_TIME_DEF,
    formatPrefs: {
      solo: { format: 'standard', timed: 120, race: 3 },
      versus: { format: 'standard', timed: 120, race: 3 },
    },
    versusKick: 0,
    skillMode: true,            // 比赛模式：true 技能模式（疾跑/滑铲 + 携带 1 个独特技能）/ false 普通模式（仅疾跑/滑铲）
    skillSel: [0, 0, 0],        // 携带独特技能下标：[单人征程, 双人 P1, 双人 P2]（默认 0 = 冰晶壁垒）
    camoColors: false,          // 迷彩球衣生效期间：双方球衣统一换成同色迷彩
    skillTarget: 0,             // 赛前设置面板当前正在为谁选技能（0 单人 / 1 双人 P1 / 2 双人 P2）
    setupKind: 'solo',          // 赛前设置入口：solo（单人征程）/ versus（双人对战）
    tick: 0,
    cfg: makeCfg(0, DIFF_DEFAULT),
    timeLeft: ROUNDS[0].time,
    phaseT: 0,
    kickoffTeam: 0,
    score: [0, 0],
    winner: -1,
    primary: 'start',
    coins: 0,
    matchCoins: 0,
    upgrades: [0, 0, 0, 0, 0, 0],
    controlIdx: 0,
    controlIdx2: 5,
    charge: 0,
    charging: false,
    charge2: 0,
    charging2: false,
    gkReleaseT: 0,
    shake: 0,
    flash: 0,
    zoomPunch: 0,
    elapsed: 0,
    eventText: '',
    eventT: 0,
    eventGood: true,
    penNote: '',
    penContext: 'standalone',   // standalone | soloMatch | versusMatch | match（比赛中因禁区内犯规判罚的单次点球）
    penKind: 'solo',            // solo：只守门（AI 主罚）| duel：踢五防五分块罚球
    penSoloHuman: false,        // 点球里玩家用单人键位（单人征程平局后的点球大战 / 比赛中玩家主罚）
    pendingPenalty: -1,         // 禁区内犯规判罚的待处理点球（被犯规球队下标；判罚衔接结束后进入点球流程）
    aiFoulPlan: -1,             // 单人模式 AI 本次禁区防守是否安排放铲（-1 未定，-2 不放铲，>=5 执行放铲的 AI 球员下标）
    aiFoulCd: 0,                // AI 禁区放铲冷却（秒）
    // 独特技能按阵营记录：切换主控球员不会刷新；[0] 主队 / P1，[1] 客队 / P2
    cd: { special: [0, 0] },
    // 独特技能的储存次数（狂暴冲撞 / 空间闪现最多 2 次；其余技能 1 次）与释放最小间隔（闪现 1 秒）
    charges: { special: [1, 1] },
    specialGap: [0, 0],
    // 时光停滞：剩余时间与释放方（>0 时画面变暗，仅双方主控与门将可动，禁止切换主控）
    stopT: 0, stopTeam: 0,
    // 增益球：下一颗刷新倒计时；随机增益的阵营级冷却加速剩余时间
    orbT: ORB_FIRST,
    buffCdT: [0, 0],
    lastGoalOwn: false,       // 上一粒进球是否为乌龙球
    stats: { saves: 0, catches: 0, parries: 0, powerShots: 0, dashes: 0, slides: 0, slideSteals: 0, penalties: 0, skillCasts: 0, wallBlocks: 0, wallBreaks: 0, missilesHit: 0, clonesSpawned: 0, orbsTaken: 0, ownGoals: 0 },
    menuT: 0,
  };

  // ---- 禁区内犯规判罚衔接（一次性分配，无逐帧新建对象）----
  const foul = {
    active: false,     // 是否处于「裁判跑向犯规点 → 鸣哨指向点球点」的判罚衔接阶段
    t: 0,              // 本次衔接已过时间（秒）
    whistleT: 0,       // 鸣哨 / 判罚动作后的时间（秒）
    stage: 0,          // 0 跑向犯规点，1 鸣哨指向点球点
    x: 0, y: 0,        // 犯规地点（被铲倒的持球者位置）
    spotX: 0, spotY: CY, // 主罚点球点位置
    refX: 0, refY: 0,  // 裁判当前位置
    refTx: 0, refTy: 0, // 裁判跑向的站位（犯规点旁侧，避免与倒地球员重叠）
    face: 1,           // 裁判朝向
    shooterTeam: -1,   // 被犯规方（获得点球的一方）
    offender: -1, victim: -1,
  };

  // ---- 球员（一次性分配：10 名常规球员 + 4 个幻影分身槽位；循环中只改字段）----
  // 下标 0..4 主队，5..9 客队；10/11 主队幻影，12/13 客队幻影。幻影由「幻影分身」激活，默认 active=false。
  const TOTAL_PLAYERS = TEAM_SIZE + 4;
  const CLONE_BASE = TEAM_SIZE;
  const players = [];
  for (let i = 0; i < TOTAL_PLAYERS; i++) {
    const isClone = i >= TEAM_SIZE;
    let team, slot, role, num, hx, hy;
    if (!isClone) {
      slot = i % TEAM_N; role = ROLE[slot]; team = i < TEAM_N ? 0 : 1; num = NUMBERS[i];
      hx = HOMES[i].x; hy = HOMES[i].y;
    } else {
      const ci = i - TEAM_SIZE;
      team = ci < 2 ? 0 : 1;
      slot = (ci % 2 === 0) ? 3 : 2;            // 一个前锋型、一个中场型
      role = (ci % 2 === 0) ? 'FW' : 'MF';
      num = team === 0 ? (ci % 2 === 0 ? 14 : 12) : (ci % 2 === 0 ? 19 : 17);
      hx = team === 0 ? 1160 : 440; hy = ci % 2 === 0 ? 340 : 560;
    }
    players.push({
      i: i, team: team, slot: slot, role: role, isGK: role === 'GK',
      isClone: isClone, active: !isClone, cloneLife: 0,
      num: num,
      x: hx, y: hy, vx: 0, vy: 0, dvx: 0, dvy: 0,
      dirX: team === 0 ? 1 : -1, dirY: 0, face: team === 0 ? 1 : -1,
      homeX: hx, homeY: hy, lane: role === 'FW' ? (team === 0 ? -46 : 46) : 0,
      tx: hx, ty: hy,
      pickupCd: 0, tackleCd: 0, shieldT: 0, holdT: 0, decideT: 0, reactT: 0, passCd: 0, flash: 0,
      aiT: 0, animT: i * 0.37, markIdx: -1,
      diveState: 0,      // 0 站立/准备，1 飞身扑救中，2 倒地后摇
      diveT: 0, diveDur: 0.30, diveDir: 0,
      diveStartX: 0, diveStartY: 0, diveEndX: 0, diveEndY: 0,
      downT: 0, downDur: 0.62,
      kickT: 0, powerT: 0, gkSkill: 0.85,
      gkDecided: false,  // 本次射门门将是否已经做出「扑 / 站」判断（避免每帧重复猜）
      basicCd: 0,        // 此球员的疾跑与滑铲共用一个冷却（秒）
      dashT: 0, dashDirX: 1, dashDirY: 0, dashFx: 0,     // 持球加速计时 / 方向 / 尾迹生成节流
      slideT: 0, slideDirX: 1, slideDirY: 0, slideHit: false, slideFx: 0,  // 无球滑铲计时 / 方向 / 是否铲到 / 泥土节流
      stunT: 0,          // 被滑铲命中后的眩晕计时（不能行动）
      // —— 技能模式状态（普通模式全部保持关闭/为 0）——
      slowT: 0, slowMul: 1,        // 减速剩余时间与速度倍率
      frozenT: 0, freezeImmT: 0,   // 冰冻时间 / 冰冻后再次被冻的免疫时间
      chillT: 0, frostIn: false,   // 霜冻领域内的连续停留计时 / 本帧是否在霜冻领域内
      silenceT: 0,                 // 沉默：不能传球、射门、使用技能
      goldT: 0,                    // 金身护体剩余时间
      camoT: 0,                    // 迷彩隐身剩余时间
      powerBuffT: 0,               // 旧版重炮增益（保留字段，现重炮为直接踢出）
      cloneT: 0, cloneX: 0, cloneY: 0,      // 旧版单体分身残影（保留字段）
      cloneGotBall: false,         // 幻影是否已接过主控传球（每次召唤只触发一次重炮）
      // —— 增益球（buff orb）状态 ——
      bSpeedT: 0, bPowerT: 0, bAccT: 0, bPassT: 0, bShieldT: 0, bFrenzyT: 0, bIronT: 0,
      charmT: 0,                   // 魅惑：方向控制颠倒
      ramT: 0, ramDirX: 1, ramDirY: 0, ramFx: 0, ramHitMask: 0,   // 狂暴冲撞
      ramChain: 0, ramChainT: 0, ramMul: 1,                       // 冲撞连击：是否连击 / 连击衔接窗口剩余 / 本次距离倍率
      body: '#2563eb', ring: '#bfdbfe', text: '#ffffff',
      kit: {
        shirt: '#2563eb', shirt2: '#60a5fa', shorts: '#f8fafc', socks: '#1d4ed8',
        boots: '#0f172a', boots2: '#f8fafc', gloves: '#f8fafc', text: '#ffffff',
        skin: SKINS[(i * 3 + 1) % SKINS.length], hair: HAIRS[(i * 2 + 1) % HAIRS.length],
      },
    });
  }
  function activeCount() { return TOTAL_PLAYERS; }

  // ---- 球 ----
  const TRAIL_N = 24;
  const ball = {
    x: CX, y: CY, vx: 0, vy: 0,
    owner: null, lastTeam: 0, lastTouch: null,
    passTo: -1,                            // 仅提示 AI 迎球，不改变轨迹、拾取或操控权
    isShot: false, shotFresh: false, speed2: 0, rot: 0,
    power: 0, powerT: 0, parryT: 0, fxAcc: 0,
    mainPass: false,                       // 本次传球出脚时是否为主控，途中换人不影响判定
    powerHitMask: 0,                       // 记录本脚重炮击晕过的球员
    powerStrike: false,                    // 蓄力重炮：只能被门将防守（不被场地球员 / 冰墙阻挡）
    passSafe: false,                       // 稳健传球增益：本次传球飞行途中不会被对手拦截
    homingT: 0, homingX: 0, homingY: 0,   // 旧版制导球字段（保留清零，当前不再使用）
    trailX: new Float32Array(TRAIL_N), trailY: new Float32Array(TRAIL_N),
    trailHead: 0, trailLen: 0,
  };

  // AABB 盒子复用（门线触发区从门线一直延伸到网底之后，避免高速射门单步穿过漏判）
  const BALL_BOX = { x: 0, y: 0, w: BALL_R * 2, h: BALL_R * 2 };
  const GOAL_ZONE_L = { x: FIELD.x - 6 - GOAL_DEPTH - 14, y: GOAL_TOP + 8, w: GOAL_DEPTH + 14, h: GOAL_HALF * 2 - 16 };
  const GOAL_ZONE_R = { x: FR + 6, y: GOAL_TOP + 8, w: GOAL_DEPTH + 14, h: GOAL_HALF * 2 - 16 };

  // ---- 粒子池（草屑 / 火花 / 速度线 / 彩带）----
  const P_MAX = 200;
  const particles = [];
  for (let i = 0; i < P_MAX; i++) {
    particles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 3, color: '#ffffff', grav: 0, rot: 0, square: false, line: false });
  }
  let pCursor = 0;

  // ---- 冲击波环池（满力射门 / 扑救 / 进球）----
  const RING_MAX = 12;
  const rings = [];
  for (let i = 0; i < RING_MAX; i++) {
    rings.push({ active: false, x: 0, y: 0, t: 0, max: 0.3, r0: 8, r1: 80, color: '#fde047', width: 5 });
  }
  let ringCursor = 0;

  // ---- 技能模式场地对象池（一次性分配，循环内只改字段）----
  const WALL_MAX = 12;
  const skillWalls = [];
  for (let i = 0; i < WALL_MAX; i++) {
    skillWalls.push({ active: false, x: 0, y: 0, nx: 1, ny: 0, hw: WALL_HALF, life: 0, max: WALL_LIFE, team: 0, owner: -1, blocks: 1, mode: 'goal' });
  }
  const ZONE_MAX = 12;
  const frostZones = [];
  for (let i = 0; i < ZONE_MAX; i++) {
    frostZones.push({ active: false, x: 0, y: 0, r: FROST_R, life: 0, max: FROST_LIFE, team: 0, owner: -1, pulse: 0, follow: -1 });
  }
  // 制导导弹（追踪对方主控球员的独立飞行物，不占用足球）
  const MISSILE_MAX = 8;
  const missiles = [];
  for (let i = 0; i < MISSILE_MAX; i++) {
    missiles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, team: 0, owner: -1, target: -1, life: 0, max: MISSILE_LIFE, trailT: 0, seed: 0 });
  }
  // 引力黑洞
  const VORTEX_MAX = 4;
  const vortices = [];
  for (let i = 0; i < VORTEX_MAX; i++) {
    vortices.push({ active: false, x: 0, y: 0, r: VORTEX_R, life: 0, max: VORTEX_LIFE, team: 0, owner: -1, t: 0, fxT: 0, vx: 0, vy: 0, target: -1 });
  }
  // 天降陨石（warning 预警 → 落地爆炸）
  const METEOR_MAX = 4;
  const meteors = [];
  for (let i = 0; i < METEOR_MAX; i++) {
    meteors.push({ active: false, x: 0, y: 0, t: 0, delay: METEOR_DELAY, r: METEOR_R, team: 0, owner: -1 });
  }
  // 天降陨石落点留下的持续区域（每 1 秒眩晕一次区域内敌人）
  const meteorZones = [];
  for (let i = 0; i < METEOR_ZONE_MAX; i++) {
    meteorZones.push({ active: false, x: 0, y: 0, r: METEOR_R, t: 0, life: 0, max: METEOR_ZONE_LIFE, nextTick: METEOR_ZONE_TICK, pulsesLeft: 3, team: 0, owner: -1, fxT: 0 });
  }
  // 闪电链 / 冲撞等瞬态闪电弧
  const ZAP_MAX = 12;
  const zaps = [];
  for (let i = 0; i < ZAP_MAX; i++) {
    zaps.push({ active: false, x1: 0, y1: 0, x2: 0, y2: 0, t: 0, max: 0.22, seed: 1, width: 4 });
  }
  let zapCursor = 0;
  // 增益球（技能模式）：场上同时至多 ORB_MAX 个
  const orbs = [];
  for (let i = 0; i < ORB_MAX; i++) {
    orbs.push({ active: false, x: 0, y: 0, type: 0, life: 0, max: ORB_LIFE, bob: 0 });
  }

  // ---- 镜头与视口（渲染时只读）----
  const cam = { x: CX, y: CY, tx: CX, ty: CY, zoom: 1, shakeX: 0, shakeY: 0, snap: true };
  const view = { cssW: 1280, cssH: 720, dpr: 1, baseZoom: 1.333, ui: 1, viewW: 960, viewH: 540 };

  // ======================================================================
  // 三、输入（支持自定义键位映射；点球模式复用并增加空格扑救）
  //    三套玩家键位组：solo 单人 / p1 双人 P1 / p2 双人 P2，每组 8 个动作（基本技能 + 独特技能键）；
  //    另有一组全局快捷键 global（暂停 / 全屏），默认数字键 1 / 2，同样可自定义。
  // ======================================================================
  const KEY_ACTIONS = ['up', 'down', 'left', 'right', 'pass', 'shoot', 'skill', 'special'];
  const KEY_ACTION_NAMES = {
    up: '移动 · 上', down: '移动 · 下', left: '移动 · 左', right: '移动 · 右',
    pass: '传球 / 切人', shoot: '射门', skill: '疾跑 / 滑铲（基本技能）', special: '独特技能（技能模式）',
  };
  const GLOBAL_ACTIONS = ['pause', 'fullscreen'];
  const GLOBAL_ACTION_NAMES = { pause: '暂停 / 继续', fullscreen: '全屏切换' };
  const KEY_GROUPS = ['solo', 'p1', 'p2'];
  const KEY_GROUP_NAMES = { solo: '单人征程 / 单人点球守门', p1: '双人 · P1 蓝鲸 FC', p2: '双人 · P2 赤焰王朝', global: '全局快捷键' };
  // 全局快捷键默认：暂停 = 数字键 1，全屏 = 数字键 2（Esc 始终可以暂停；P / F 不再固定，可自由改绑）
  const GLOBAL_DEFAULT = { pause: 'Digit1', fullscreen: 'Digit2' };
  // 默认键位：单人 W/A/S/D + J 传 / K 射 / L 基本技能（疾跑/滑铲）/ U 独特技能；
  // 双人 P1 同左半区（G 传 / H 射 / J 基本 / U 独特）；P2 方向键 + , 传 / . 射 / / 基本 / ; 独特
  const KEY_DEFAULT = {
    solo: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', pass: 'KeyJ', shoot: 'KeyK', skill: 'KeyL', special: 'KeyU' },
    p1: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', pass: 'KeyG', shoot: 'KeyH', skill: 'KeyJ', special: 'KeyU' },
    p2: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', pass: 'Comma', shoot: 'Period', skill: 'Slash', special: 'Semicolon' },
  };
  // 未自定义时的额外兼容键（只在「该组从未改过键」时生效；一旦改过该组就只认面板显示的 8 个主键）
  const KEY_ALT = {
    solo: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], pass: ['KeyX', 'KeyN'], shoot: ['KeyC', 'KeyM'] },
    p1: { pass: ['KeyX', 'KeyN'], shoot: ['KeyK', 'KeyC', 'KeyM'] },
    p2: { pass: ['Mouse0', 'Numpad1'], shoot: ['Mouse2', 'Numpad2'] },
  };
  const KEY_LABELS = {
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`',
    Tab: 'Tab', Backspace: '退格', CapsLock: 'CapsLock',
    Numpad0: '小键盘 0', Numpad1: '小键盘 1', Numpad2: '小键盘 2', Numpad3: '小键盘 3', Numpad4: '小键盘 4',
    Numpad5: '小键盘 5', Numpad6: '小键盘 6', Numpad7: '小键盘 7', Numpad8: '小键盘 8', Numpad9: '小键盘 9',
    NumpadAdd: '小键盘 +', NumpadSubtract: '小键盘 -', NumpadMultiply: '小键盘 *', NumpadDivide: '小键盘 /', NumpadDecimal: '小键盘 .',
    Mouse0: '鼠标左键', Mouse1: '鼠标中键', Mouse2: '鼠标右键',
    Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    Space: '空格',
  };
  // 系统保留键（不能绑定为任何动作，包括全局快捷键）：Esc 取消/关闭面板、R 重开、回车/空格确认、修饰键。
  // P / F 已开放为可自定义（默认暂停 1、全屏 2），不再占用。
  const KEY_RESERVED = {
    Escape: 1, KeyR: 1, Enter: 1, NumpadEnter: 1, Space: 1,
    ShiftLeft: 1, ShiftRight: 1, ControlLeft: 1, ControlRight: 1, AltLeft: 1, AltRight: 1, MetaLeft: 1, MetaRight: 1,
  };
  const KEY_MSG_DEFAULT = '点一个键位格开始录制，再按键盘键或鼠标左/中/右键完成绑定；录制时按 Esc 取消。R / Esc / 回车 / 空格与修饰键是系统键，不能绑定；暂停与全屏在「全局快捷键」里改绑（默认 1 / 2）。';

  const down = Object.create(null);
  const keys = { up: false, down: false, left: false, right: false, pass: false, shoot: false, skill: false, special: false };
  const k1 = { up: false, down: false, left: false, right: false, pass: false, shoot: false, skill: false, special: false };
  const k2 = { up: false, down: false, left: false, right: false, pass: false, shoot: false, skill: false, special: false };
  const edge = {
    passPrev: false, shootTap: false, passPrev2: false, shootTap2: false, diveTap: false,
    passPrevSolo: false,
    skillPrev: false, skillPrev2: false, specialPrev: false, specialPrev2: false,
  };
  const keyCustom = { solo: null, p1: null, p2: null, global: null };
  let BINDS = { solo: {}, p1: {}, p2: {}, global: {} };
  let bindAll = Object.create(null);
  let capture = null;
  let manualMode = false;
  let lastTime = 0, acc = 0;

  function keyLabel(code) {
    if (KEY_LABELS[code]) return KEY_LABELS[code];
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    return String(code);
  }
  function actionName(a) { return KEY_ACTION_NAMES[a] || GLOBAL_ACTION_NAMES[a] || a; }
  function groupName(g) { return KEY_GROUP_NAMES[g] || g; }

  function keyCurrent(g, a) {
    const c = keyCustom[g];
    if (g === 'global') return c ? c[a] : GLOBAL_DEFAULT[a];
    return c ? c[a] : KEY_DEFAULT[g][a];
  }
  // 某个键位组包含的动作列表（global 只有 2 个全局动作）
  function actionsOf(g) { return g === 'global' ? GLOBAL_ACTIONS : KEY_ACTIONS; }
  // 这个 code 是否绑定为某个全局快捷键（暂停 / 全屏）
  function isGlobalKey(a, code) {
    const list = BINDS.global[a];
    return !!list && list.indexOf(code) >= 0;
  }

  function rebuildBinds() {
    BINDS = { solo: {}, p1: {}, p2: {}, global: {} };
    bindAll = Object.create(null);
    for (let gi = 0; gi < KEY_GROUPS.length; gi++) {
      const g = KEY_GROUPS[gi];
      const custom = keyCustom[g];
      for (let ai = 0; ai < KEY_ACTIONS.length; ai++) {
        const a = KEY_ACTIONS[ai];
        const list = [custom ? custom[a] : KEY_DEFAULT[g][a]];
        if (!custom && KEY_ALT[g] && KEY_ALT[g][a]) {
          const alt = KEY_ALT[g][a];
          for (let k = 0; k < alt.length; k++) list.push(alt[k]);
        }
        BINDS[g][a] = list;
        for (let k = 0; k < list.length; k++) bindAll[list[k]] = true;
      }
    }
    const gc = keyCustom.global;
    for (let k = 0; k < GLOBAL_ACTIONS.length; k++) {
      const a = GLOBAL_ACTIONS[k];
      BINDS.global[a] = [gc ? gc[a] : GLOBAL_DEFAULT[a]];
    }
  }

  // 按下这个 code 是否算「射门键按下」（返回掩码：1 = 单人 / P1 的射门，2 = P2 的射门）
  function shootTapBits(code) {
    if (state.mode === 'versus' || state.mode === 'penalty') {
      let m = 0;
      if (BINDS.p1.shoot.indexOf(code) >= 0) m |= 1;
      if (BINDS.p2.shoot.indexOf(code) >= 0) m |= 2;
      if (state.mode === 'penalty' && (state.penKind === 'solo' || state.penSoloHuman) && BINDS.solo.shoot.indexOf(code) >= 0) m |= 1;
      return m;
    }
    return BINDS.solo.shoot.indexOf(code) >= 0 ? 1 : 0;
  }

  function anyDown(list) {
    for (let i = 0; i < list.length; i++) if (down[list[i]]) return true;
    return false;
  }

  function twoPlayerInput() {
    return state.mode === 'versus' || (state.mode === 'penalty' && state.penKind === 'duel' && !state.penSoloHuman);
  }

  // 两个槽位沿用旧版的自动优先顺序，手动指定的设备按玩家独立保存。
  function padSlot(group) {
    if (group === 'solo') return padSys.soloSlot;
    const first = autoPads() ? padSys.cfg.player : 'p1';
    return group === first ? 0 : 1;
  }
  function padRole(slot) { return slot === padSlot('p1') ? 'p1' : 'p2'; }
  function autoPads() { return padSys.cfg.p1 === 'auto' && padSys.cfg.p2 === 'auto'; }

  function mergeInput(k, group) {
    const kb = BINDS[group], pad = padOut[padSlot(group)];
    const up = anyDown(kb.up), down = anyDown(kb.down), left = anyDown(kb.left), right = anyDown(kb.right);
    const digital = up || down || left || right;
    k.up = digital ? up : pad.up; k.down = digital ? down : pad.down;
    k.left = digital ? left : pad.left; k.right = digital ? right : pad.right;
    k.stick = digital ? null : pad.stick;
    k.mag = k.stick ? pad.mag : 1;
    k.pass = anyDown(kb.pass) || pad.pass; k.shoot = anyDown(kb.shoot) || pad.shoot;
    k.skill = anyDown(kb.skill) || pad.skill; k.special = anyDown(kb.special) || pad.special;
  }

  function refreshKeys() {
    mergeInput(keys, 'solo');
    mergeInput(k1, 'p1');
    mergeInput(k2, 'p2');
  }

  function inputX(k) { return k.stick ? k.stick.x : Number(!!k.right) - Number(!!k.left); }
  function inputY(k) { return k.stick ? k.stick.y : Number(!!k.down) - Number(!!k.up); }

  function clearInput() {
    for (const k in down) down[k] = false;
    for (let pk = 0; pk < 2; pk++) {
      resetPadOutput(pk);
      // 暂停、切换面板、下一脚点球时，按住的动作键必须先松开才能再次触发。
      blockHeldButtons(padSys.st[padSys.slots[pk]]);
    }
    refreshKeys();
    edge.passPrev = false; edge.shootTap = false;
    edge.passPrev2 = false; edge.shootTap2 = false;
    edge.diveTap = false;
    edge.passPrevSolo = false;
    edge.skillPrev = false; edge.skillPrev2 = false;
    edge.specialPrev = false; edge.specialPrev2 = false;
    state.charging = false; state.charge = 0;
    state.charging2 = false; state.charge2 = 0;
  }

  // ======================================================================
  // 三·B、手柄（Gamepad API）
  //   默认标准映射（W3C standard）：左摇杆 / 十字键 移动 · A 传/切（守门也可扑救）·
  //   X 射门（按住蓄力，松开射出；可切换为 B 射门）· B 疾跑/滑铲（与射门互换）· Y 独特技能 ·
  //   Start 暂停 / 面板确认 · B 面板返回。双人模式可交换手柄分工。
  //   死区 / 灵敏度 / 布局 / 震动可在「按键设置 · 手柄」调整并存入 localStorage；
  //   动作键并行合并，方向优先使用键盘、十字键，再使用摇杆。
  // ======================================================================
  const PAD_STORE = 'lvq2_gamepad_v1';
  const PAD_DEFAULT_CFG = { deadzone: 0.28, curve: 1.25, layout: 'x', player: 'p1', p1: 'auto', p2: 'auto', rumble: true };
  const PAD_DEAD_OPTIONS = [0.18, 0.28, 0.4];
  const PAD_CURVE_OPTIONS = [1.6, 1.25, 1.0];
  function makePadLabels(a, b, x, y, start, rt) {
    return {
      x: { pass: a, shoot: x, skill: b, special: y, pause: start, back: b, confirm: a, trigger: rt },
      b: { pass: a, shoot: b, skill: x, special: y, pause: start, back: b, confirm: a, trigger: rt },
    };
  }
  const PAD_LABELS = makePadLabels('A', 'B', 'X', 'Y', 'Start', 'RT');
  const PS_LABELS = makePadLabels('×', '○', '□', '△', 'Options', 'R2');
  const padSys = {
    cfg: Object.assign({}, PAD_DEFAULT_CFG),
    slots: [null, null],        // 手动分配优先，双人比赛中途拔出一只不改变另一只的分工
    devices: [],                // 含需手动确认的非标准设备
    connected: [],              // 已识别或手动选用的手柄
    sig: '',
    detached: new Set(),
    blurred: false, rearm: false, unavailable: false,
    mode: 'keyboard',           // 最近使用的输入设备（控制 DOM 按键提示切换）
    menuSlot: 0,
    soloSlot: 0,
    editing: null,              // 最近操作设置页的设备编号，取消比赛分配后仍可导航
    slotUse: ['keyboard', 'keyboard'], // 每个槽位最近一次输入来自键盘还是手柄（控制 HUD 提示切换）
    gps: {},                    // 本次轮询到的原始手柄对象（按 index）
    st: {},                     // 每个手柄的上一帧状态（边沿检测）
    nav: { focus: null, screen: '', dir: '', hold: 0 },
  };
  // 两个槽位的合并输出：refreshKeys 会把它们并进 keys / k1 / k2
  const padOut = [{}, {}];
  function resetPadOutput(slot) {
    const o = padOut[slot];
    o.up = o.down = o.left = o.right = false;
    o.pass = o.shoot = o.skill = o.special = false;
    o.stick = null; o.mag = 1;
  }

  function padLabelSet(slot) {
    // 菜单提示跟随实际操作设备；比赛 HUD 显式传入槽位，始终按球员分配显示。
    const menuIndex = state.screen === 'keys' && padSys.editing !== null ? padSys.editing : padSys.slots[padSys.menuSlot];
    const gp = padSys.gps[slot === undefined ? menuIndex : padSys.slots[slot]];
    return gp && /DualShock|DualSense|PlayStation|\b054c\b/i.test(gp.id) ? PS_LABELS : PAD_LABELS;
  }
  function padLabels(slot) { return padLabelSet(slot)[padSys.cfg.layout]; }
  function padShortName(id) {
    let s = String(id || '手柄');
    s = s.replace(/\(STANDARD GAMEPAD.*$/i, '').replace(/\(Vendor:.*$/i, '').trim();
    return s.slice(0, 28) || '手柄';
  }
  function padChoice(value) {
    if (value === 'none' || value === 'auto') return value;
    if (!value || typeof value.id !== 'string' || !Number.isInteger(value.index) || value.index < 0) return 'auto';
    return { id: value.id, index: value.index, duplicate: value.duplicate === true };
  }
  function loadPadCfg() {
    try {
      const raw = window.localStorage.getItem(PAD_STORE);
      if (!raw) return;
      const o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return;
      if (PAD_DEAD_OPTIONS.indexOf(o.deadzone) >= 0) padSys.cfg.deadzone = o.deadzone;
      if (PAD_CURVE_OPTIONS.indexOf(o.curve) >= 0) padSys.cfg.curve = o.curve;
      if (o.layout === 'x' || o.layout === 'b') padSys.cfg.layout = o.layout;
      if (o.player === 'p1' || o.player === 'p2') padSys.cfg.player = o.player;
      padSys.cfg.p1 = padChoice(o.p1);
      padSys.cfg.p2 = padChoice(o.p2);
      if (typeof o.rumble === 'boolean') padSys.cfg.rumble = o.rumble;
    } catch (err) { /* localStorage 不可用时沿用默认配置 */ }
  }
  function savePadCfg() {
    try { window.localStorage.setItem(PAD_STORE, JSON.stringify(padSys.cfg)); } catch (err) { /* 忽略 */ }
  }
  function setPadConfig(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (typeof obj.deadzone === 'number' && obj.deadzone >= 0.05 && obj.deadzone <= 0.7) padSys.cfg.deadzone = Math.round(obj.deadzone * 1000) / 1000;
    if (typeof obj.curve === 'number' && obj.curve >= 1 && obj.curve <= 2.5) padSys.cfg.curve = Math.round(obj.curve * 100) / 100;
    if (obj.layout === 'x' || obj.layout === 'b') padSys.cfg.layout = obj.layout;
    if (obj.player === 'p1' || obj.player === 'p2') padSys.cfg.player = obj.player;
    for (const role of ['p1', 'p2']) {
      if (role in obj) padSys.cfg[role] = padChoice(obj[role]);
    }
    if (typeof obj.rumble === 'boolean') padSys.cfg.rumble = obj.rumble;
    if ('p1' in obj || 'p2' in obj || 'player' in obj) syncPads(true);
    else refreshPadUI();
    savePadCfg();
    refreshKeys();
  }
  function resetPadConfig() {
    setPadConfig(PAD_DEFAULT_CFG);
  }
  function selectPadDevice(role, value) {
    const other = role === 'p1' ? 'p2' : 'p1';
    if (value === 'auto' || value === 'none') {
      setPadConfig({ [role]: value });
      return;
    }
    const device = padSys.devices.find(d => String(d.index) === value);
    if (!device) return;
    const change = { [role]: device };
    // 选中了另一人固定的手柄时交换设置，避免同一设备同时控制两队。
    if (padSys.cfg[other] !== 'auto' && padSys.slots[padSlot(other)] === device.index) {
      change[other] = padSys.cfg[role];
    }
    setPadConfig(change);
  }
  function padInfo() {
    return {
      connected: padSys.connected.map(function (c) { return { index: c.index, id: c.id, name: padShortName(c.id) }; }),
      slots: [padSys.slots[0], padSys.slots[1]],
      soloSlot: padSys.soloSlot,
      mode: padSys.mode,
      slotUse: [padSys.slotUse[0], padSys.slotUse[1]],
      cfg: Object.assign({}, padSys.cfg, { p1: padChoice(padSys.cfg.p1), p2: padChoice(padSys.cfg.p2) }),
      labels: padLabels(),
      usePad: { solo: padGroupUsesPad('solo'), p1: padGroupUsesPad('p1'), p2: padGroupUsesPad('p2') },
      navFocus: padFocusId(),
    };
  }
  function padGroupUsesPad(g) {
    const slot = padSlot(g);
    return padSys.slots[slot] !== null && padSys.slots[slot] !== undefined && padSys.slotUse[slot] === 'pad';
  }
  function setInputMode(mode) {
    if (padSys.mode === mode) return;
    padSys.mode = mode;
    if (document.body) document.body.classList.toggle('pad-mode', mode === 'pad');
  }
  function markPadUse(si, menu) {
    padSys.slotUse[si] = 'pad';
    const editorChanged = state.screen === 'keys' && padSys.editing !== padSys.slots[si];
    if (editorChanged) {
      if (padSys.editing !== null && !padSys.slots.includes(padSys.editing)) delete padSys.st[padSys.editing];
      padSys.editing = padSys.slots[si];
    }
    const chooseSolo = autoPads() && (state.screen === 'menu' || (state.screen === 'setup' && state.setupKind === 'solo'));
    if (menu && (editorChanged || padSys.menuSlot !== si || (chooseSolo && padSys.soloSlot !== si))) {
      padSys.menuSlot = si;
      if (chooseSolo) padSys.soloSlot = si;
      refreshPadUI();
    }
    setInputMode('pad');
  }
  // 键盘 / 鼠标输入时切回键盘提示；按具体键位判断影响哪个槽位（双人混用时互不干扰）
  function noteKeyboardUse(code) {
    setInputMode('keyboard');
    // 单人兼容方向键与 P2 的主键重合，只检查当前比赛使用的组。
    for (const g of twoPlayerInput() ? ['p1', 'p2'] : ['solo']) {
      if (KEY_ACTIONS.some(function (a) { return BINDS[g][a].indexOf(code) >= 0; })) {
        padSys.slotUse[padSlot(g)] = 'keyboard';
      }
    }
  }
  function padBtn(gp, idx) {
    const b = gp && gp.buttons ? gp.buttons[idx] : null;
    if (!b) return false;
    if (typeof b === 'number') return b > 0.5;
    return !!(b.pressed || b.value > 0.5);
  }
  function padAxes(gp, i) {
    const a = gp && gp.axes ? gp.axes[i] : 0;
    return typeof a === 'number' && isFinite(a) ? a : 0;
  }
  function padRumble(team, strong, weak, ms) {
    if (!padSys.cfg.rumble || (team === 1 && !twoPlayerInput())) return;
    const group = twoPlayerInput() ? (team === 1 ? 'p2' : 'p1') : 'solo';
    const gp = padSys.gps[padSys.slots[padSlot(group)]];
    if (!gp) return;
    try {
      const act = gp.vibrationActuator || (gp.hapticActuators && gp.hapticActuators[0]);
      if (!act) return;
      let effect;
      if (act.playEffect) effect = act.playEffect('dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: strong, weakMagnitude: weak });
      else if (act.pulse) effect = act.pulse(strong, ms);
      if (effect && effect.catch) effect.catch(function () {}); // 系统也可能异步拒绝震动
    } catch (err) { /* 不支持震动的手柄忽略 */ }
  }

  // 0 排除，1 仅供手动选择，2 可识别的非标准手柄，3 浏览器标准映射。
  function padPriority(gp) {
    if (!gp || gp.connected === false || !Number.isInteger(gp.index) || gp.index < 0) return 0;
    const axes = gp.axes ? gp.axes.length : 0, buttons = gp.buttons ? gp.buttons.length : 0;
    if (!buttons || (axes < 2 && buttons < 16)) return 0;
    // 浏览器可能给音频设备也添加 STANDARD GAMEPAD 后缀，先排除媒体控制接口。
    const id = gp.id || '';
    if (/\b352f(?:[-:]|\s+Product:\s*)0105\b|VID_352F&PID_0105|\bDGM20\b/i.test(id)) return 0;
    const name = id.replace(/\((?:standard gamepad|vendor:).*$/i, '').replace(/_/g, ' ');
    if (/microphone|\bmic\b|headset|headphone|speaker|\baudio\b|consumer control|media keys|麦克风|话筒|耳[麦机]|音频|扬声器|多媒体键/i.test(name)) return 0;
    if (buttons < 4) return 1;
    if (gp.mapping === 'standard') return 3;
    return /game\s*pad|joystick|xbox|xinput|dualshock|dualsense|playstation|joy-con|8bitdo|wireless controller|pro controller|手柄/i.test(name) ? 2 : 1;
  }

  function onPadConnected(e) {
    if (state.screen === 'playing' && padPriority(e.gamepad) >= 2) showEvent('手柄已连接 · ' + padShortName(e.gamepad.id), true);
  }
  function onPadDisconnected(e) {
    // 同一轮轮询间隔内拔出再接入时，浏览器可能复用 index 和型号。
    if (e.gamepad) padSys.detached.add(e.gamepad.index);
  }

  function releasePad(slot) {
    const idx = padSys.slots[slot];
    const group = twoPlayerInput() ? padRole(slot) : 'solo';
    if (state.screen === 'playing' && (twoPlayerInput() || slot === padSlot('solo'))) {
      showEvent('手柄已断开 · ' + padShortName(padSys.gps[idx].id), false);
      // 拔掉正在蓄力的手柄不算松键射门，键盘仍按住时允许继续蓄力。
      if (padOut[slot].shoot && !anyDown(BINDS[group].shoot)) {
        if (group === 'p2') { state.charging2 = false; state.charge2 = 0; edge.shootTap2 = false; }
        else { state.charging = false; state.charge = 0; edge.shootTap = false; }
      }
    }
    delete padSys.st[idx];
    resetPadOutput(slot);
    padSys.slots[slot] = null;
    padSys.slotUse[slot] = 'keyboard';
  }

  // 只按完整设备名恢复绑定。遇到同名手柄后保留编号，不能把另一只当成重连。
  function assignedPads(devices, force) {
    const slots = [null, null];
    const cfg = padSys.cfg;
    const sameModel = typeof cfg.p1 === 'object' && typeof cfg.p2 === 'object' && cfg.p1.id === cfg.p2.id;
    let changed = false;
    for (const role of ['p1', 'p2']) {
      const pref = cfg[role];
      if (typeof pref !== 'object') continue;
      const matches = devices.filter(d => d.id === pref.id);
      if (!pref.duplicate && (sameModel || !pref.id || matches.length > 1)) { pref.duplicate = true; changed = true; }
      const device = pref.duplicate ? matches.find(d => d.index === pref.index) : matches[0];
      if (!device || slots.includes(device.index)) continue;
      slots[padSlot(role)] = device.index;
      if (device.index !== pref.index) { pref.index = device.index; changed = true; }
    }
    if (changed && !force) savePadCfg();
    const candidates = devices.filter(d => d.priority >= 2);
    // 双人比赛期间仅补空位，保留另一人的控制与蓄力。手动指定、离线和仅键鼠都不参与补位。
    const canRank = autoPads() && state.screen === 'menu' && !padSys.slotUse.includes('pad') &&
      candidates.some((device, i) => i < 2 && padSys.slots[i] !== null && device.priority > padPriority(padSys.gps[padSys.slots[i]]));
    if (!force && !canRank) {
      for (let si = 0; si < 2; si++) {
        const idx = padSys.slots[si];
        if (cfg[padRole(si)] === 'auto' && candidates.some(d => d.index === idx) && !slots.includes(idx)) slots[si] = idx;
      }
    }
    if (autoPads() && !twoPlayerInput() && slots[0] === null) {
      slots[0] = slots[1]; slots[1] = null;
    }
    for (let si = 0; si < 2; si++) {
      if (cfg[padRole(si)] !== 'auto' || slots[si] !== null) continue;
      const device = candidates.find(d => !slots.includes(d.index));
      if (device) slots[si] = device.index;
    }
    return slots;
  }

  function syncPads(force = false) {
    let gps = [], unavailable = false;
    try {
      if (typeof navigator.getGamepads === 'function') gps = navigator.getGamepads() || [];
      else unavailable = true;
    } catch (err) { unavailable = true; }
    const map = {};
    let sig = '';
    for (const gp of gps) {
      const priority = padPriority(gp);
      if (!priority) continue;
      map[gp.index] = gp;
      sig += gp.index + ':' + priority + ':' + gp.id + '|';
    }
    const slots = padSys.slots;
    const canPromote = autoPads() && !twoPlayerInput() && slots[0] === null && slots[1] !== null;
    if (!force && sig === padSys.sig && !padSys.detached.size && !canPromote && unavailable === padSys.unavailable) {
      padSys.gps = map;
      return;
    }
    function removed(idx) {
      return idx !== null && (!map[idx] || padSys.detached.has(idx) || map[idx].id !== padSys.gps[idx].id);
    }
    const editing = padSys.editing;
    if (removed(editing)) {
      delete padSys.st[editing];
      padSys.editing = null;
    }
    for (let si = 0; si < 2; si++) {
      const idx = slots[si];
      if (removed(idx)) releasePad(si);
    }
    const devices = Object.values(map).map(gp => ({ index: gp.index, id: gp.id || '', priority: padPriority(gp) }));
    devices.sort((a, b) => b.priority - a.priority || a.index - b.index);
    const next = assignedPads(devices, force);
    const solo = slots[padSys.soloSlot], menu = slots[padSys.menuSlot];
    // 仅在全自动时保留上次选择的第二只手柄，其余情况以首柄（手动时为 P1）为准。
    padSys.soloSlot = autoPads() && !force && padSys.soloSlot === 1 && solo !== null && next[1] === solo ? 1 : 0;
    const keepMenu = menu !== null && next.includes(menu) && padSys.slotUse[padSys.menuSlot] === 'pad';
    padSys.menuSlot = keepMenu ? next.indexOf(menu) : (next[0] === null && next[1] !== null ? 1 : 0);
    if (!twoPlayerInput() && solo !== next[padSys.soloSlot]) blockHeldButtons(padSys.st[next[padSys.soloSlot]]);
    for (let si = 0; si < 2; si++) {
      if (slots[si] !== next[si]) resetPadOutput(si);
      if (slots[si] !== null && slots[si] !== padSys.editing && !next.includes(slots[si])) delete padSys.st[slots[si]];
    }
    padSys.slotUse = next.map(idx => idx !== null && slots.includes(idx) ? padSys.slotUse[slots.indexOf(idx)] : 'keyboard');
    padSys.slots = next;
    if (force && state.screen === 'keys') padSys.rearm = true;
    padSys.sig = sig;
    padSys.detached.clear();
    padSys.devices = devices;
    dom.padIdentify.textContent = devices.length ? '拨动摇杆辨认设备编号' : '';
    padSys.connected = devices.filter(d => d.priority >= 2 || next.includes(d.index));
    padSys.unavailable = unavailable;
    padSys.gps = map;
    if (padSys.editing === null) {
      if (!padSys.connected.length) padResetNav();
      if (!padSys.slotUse.includes('pad')) setInputMode('keyboard');
    }
    refreshPadUI();
  }

  function blockHeldButtons(st) {
    if (!st) return;
    st.blocked = st.held;
    st.waitCenter = !!st.navDir;
    st.shoot = false;
  }

  function padMenuDir(dx, dy, previous) {
    const x = Math.abs(dx), y = Math.abs(dy);
    if (Math.max(x, y) < (previous ? 0.38 : 0.55)) return '';
    const horizontal = dx < 0 ? 'left' : 'right';
    const vertical = dy < 0 ? 'up' : 'down';
    // 在对角线附近保留上一次方向，防止轻微抖动绕过连发间隔。
    if (Math.abs(x - y) < 0.1 && (previous === horizontal || previous === vertical)) return previous;
    return x >= y ? horizontal : vertical;
  }

  // 实体键按标准按钮编号记位，同一键在菜单、比赛或下一脚点球之间不会重复触发。
  const PAD_A = 1 << 0, PAD_B = 1 << 1, PAD_X = 1 << 2, PAD_Y = 1 << 3;
  const PAD_RT = 1 << 7, PAD_START = 1 << 9;
  function readPad(si, gp) {
    const cfg = padSys.cfg, o = padOut[si] || {};
    const playing = state.screen === 'playing';
    const firstRead = !padSys.st[gp.index];
    const st = padSys.st[gp.index] || (padSys.st[gp.index] = {
      held: 0, blocked: 0, navDir: '', waitCenter: false, x: 0, y: 0,
    });
    const ax = padAxes(gp, 0), ay = padAxes(gp, 1);
    const raw = Math.hypot(ax, ay);
    const mag = clamp((raw - cfg.deadzone) / (1 - cfg.deadzone), 0, 1);
    st.x = mag ? ax / raw : 0;
    st.y = mag ? ay / raw : 0;
    const up = padBtn(gp, 12), down = padBtn(gp, 13), left = padBtn(gp, 14), right = padBtn(gp, 15);
    const dpad = up || down || left || right;
    if (dpad) {
      o.up = up; o.down = down; o.left = left; o.right = right;
    } else if (mag) {
      // 保留连续方向供移动、传球、射门与技能使用。点球上/中/下分区单独加迟滞。
      o.stick = st;
      o.mag = 0.55 + 0.45 * Math.pow(mag, cfg.curve);
      o.up = st.y < (st.up ? -0.3 : -0.48);
      o.down = st.y > (st.down ? 0.3 : 0.48);
      o.left = st.x < -0.48; o.right = st.x > 0.48;
    }
    st.up = o.up; st.down = o.down;
    // 菜单取主轴，回中阈值低于触发阈值，避免临界位置的抖动绕过连发间隔。
    const dx = dpad ? Number(right) - Number(left) : ax;
    const dy = dpad ? Number(down) - Number(up) : ay;
    st.navDir = padMenuDir(dx, dy, st.navDir);
    if (!st.navDir) st.waitCenter = false;

    let held = 0;
    for (const i of [0, 1, 2, 3, 7, 9]) if (padBtn(gp, i)) held |= 1 << i;
    const prev = st.held;
    st.held = held;
    // 比赛中接入手柄时，首帧已按住的动作键须先松开。摇杆和十字键立即生效。
    if (padSys.rearm || (playing && firstRead)) blockHeldButtons(st);
    st.blocked &= held;
    const active = held & ~st.blocked;
    st.pressed = active & ~prev;
    o.pass = !!(active & PAD_A);
    o.shoot = !!(active & ((cfg.layout === 'b' ? PAD_B : PAD_X) | PAD_RT));
    o.skill = !!(active & (cfg.layout === 'b' ? PAD_X : PAD_B));
    o.special = !!(active & PAD_Y);
    const single = !twoPlayerInput() && (playing || state.screen === 'pause');
    if (single && si !== padSlot('solo')) {
      st.pressed = 0;
      return;
    }
    if (playing && o.shoot && !st.shoot && (state.phase === 'play' || state.phase === 'penReady' || state.phase === 'penFlight')) {
      if (si === padSlot('p2') && !single) edge.shootTap2 = true;
      else edge.shootTap = true;
    }
    st.shoot = o.shoot;
    if (playing && (st.pressed || dpad || mag)) markPadUse(si, !!(st.pressed & PAD_START));
  }

  // 设置页也可辨认待用设备，只显示最近产生新输入的编号，不把它分给球员。
  function identifyPadInput() {
    for (const device of padSys.devices) {
      const gp = padSys.gps[device.index];
      let active = Math.hypot(padAxes(gp, 0), padAxes(gp, 1)) > 0.55;
      for (let i = 0; i < gp.buttons.length && !active; i++) active = padBtn(gp, i);
      if (active && !device.active) dom.padIdentify.textContent = '最近操作 · 设备 #' + (device.index + 1);
      device.active = active;
    }
  }

  function pollGamepads(dt) {
    if (padSys.blurred || document.hidden) return;
    syncPads();
    if (state.screen === 'keys') identifyPadInput();
    let pause = false;
    for (let si = 0; si < 2; si++) {
      resetPadOutput(si);
      const idx = padSys.slots[si];
      if (idx === null) continue;
      readPad(si, padSys.gps[idx]);
      if (padSys.st[idx].pressed & PAD_START) pause = true;
    }
    const editing = state.screen === 'keys' && padSys.editing !== null && !padSys.slots.includes(padSys.editing);
    if (editing) readPad(-1, padSys.gps[padSys.editing]);
    padSys.rearm = false;
    refreshKeys();
    if (!padSys.connected.length && !editing) return;
    if (state.screen === 'playing') {
      // 暂停优先，不能让同帧的 A / B 或方向再次操作刚打开的暂停菜单。
      if (pause) { togglePause(); padNavSync(); }
    } else if (isMenuScreen()) {
      padPollMenu(dt, editing);
      padNavSync();
    }
  }

  function padPollMenu(dt, editing) {
    const nav = padSys.nav;
    let dir = '', action = 0, source = -1;
    const indices = editing ? padSys.slots.concat(padSys.editing) : padSys.slots;
    for (let si = 0; si < indices.length; si++) {
      const st = padSys.st[indices[si]];
      if (!st || (si !== padSlot('solo') && state.screen === 'pause' && !twoPlayerInput())) continue;
      if (source < 0 && st.pressed) source = si;
      if (!dir && !st.waitCenter && st.navDir) { dir = st.navDir; source = si; }
      action = st.pressed & (PAD_A | PAD_B | PAD_START);
      if (action) { source = si; break; }
    }
    if (source === 2) setInputMode('pad');
    else if (source >= 0) markPadUse(source, true);
    if (dir) {
      if (dir !== nav.dir) { nav.dir = dir; nav.hold = 0.34; padNavMove(dir); }
      else {
        nav.hold -= dt;
        if (nav.hold <= 0) { nav.hold = 0.12; padNavMove(dir); }
      }
    } else { nav.dir = ''; nav.hold = 0; }
    if (action & PAD_B) padNavBack();
    else if (action & PAD_A) padNavConfirm();
    else if (action & PAD_START) padNavStart();
  }

  // ---- 键位存储 ----
  function saveKeys() {
    try {
      const out = {};
      let any = false;
      for (let i = 0; i < KEY_GROUPS.length; i++) {
        const g = KEY_GROUPS[i];
        if (!keyCustom[g]) continue;
        const c = {};
        for (let k = 0; k < KEY_ACTIONS.length; k++) c[KEY_ACTIONS[k]] = keyCustom[g][KEY_ACTIONS[k]];
        out[g] = c;
        any = true;
      }
      if (keyCustom.global) {
        const c = {};
        for (let k = 0; k < GLOBAL_ACTIONS.length; k++) c[GLOBAL_ACTIONS[k]] = keyCustom.global[GLOBAL_ACTIONS[k]];
        out.global = c;
        any = true;
      }
      if (any) window.localStorage.setItem(KEY_STORE, JSON.stringify(out));
      else window.localStorage.removeItem(KEY_STORE);
    } catch (err) { /* localStorage 不可用时忽略 */ }
  }

  function duoKeysOverlap() {
    for (let i = 0; i < KEY_ACTIONS.length; i++) {
      const l1 = BINDS.p1[KEY_ACTIONS[i]];
      for (let j = 0; j < KEY_ACTIONS.length; j++) {
        const l2 = BINDS.p2[KEY_ACTIONS[j]];
        for (let x = 0; x < l1.length; x++) if (l2.indexOf(l1[x]) >= 0) return true;
      }
    }
    return false;
  }

  function loadKeys() {
    try {
      const raw = window.localStorage.getItem(KEY_STORE);
      if (raw) {
        const obj = JSON.parse(raw);
        for (let i = 0; i < KEY_GROUPS.length; i++) {
          const g = KEY_GROUPS[i];
          const c = obj && obj[g];
          if (!c || typeof c !== 'object') continue;
          const map = {};
          let ok = true;
          for (let k = 0; k < KEY_ACTIONS.length; k++) {
            const a = KEY_ACTIONS[k];
            let code = c[a];
            if (typeof code !== 'string' || !code) {
              // 旧版存档没有「独特技能」键：迁移为默认键；若与已改过的键冲突则顺延找一个空闲键
              let synth = false;
              if (a === 'special') { code = KEY_DEFAULT[g][a]; synth = true; }
              else if (a === 'skill') code = KEY_DEFAULT[g][a];
              else { ok = false; break; }
              if (synth) {
                const used = Object.create(null);
                for (let q = 0; q < KEY_ACTIONS.length; q++) if (map[KEY_ACTIONS[q]]) used[map[KEY_ACTIONS[q]]] = true;
                if (used[code]) {
                  const cands = g === 'p2' ? ['Quote', 'BracketRight', 'Backslash', 'Numpad0'] : ['KeyU', 'KeyI', 'KeyO', 'KeyP'];
                  for (let q = 0; q < cands.length; q++) if (!used[cands[q]] && !KEY_RESERVED[cands[q]]) { code = cands[q]; break; }
                }
              }
            }
            if (KEY_RESERVED[code]) { ok = false; break; }
            map[a] = code;
          }
          if (ok) {
            const seen = Object.create(null);
            for (let k = 0; k < KEY_ACTIONS.length; k++) {
              const code = map[KEY_ACTIONS[k]];
              if (seen[code]) { ok = false; break; }
              seen[code] = true;
            }
          }
          if (ok) keyCustom[g] = map;
        }
        // 全局快捷键（暂停 / 全屏）：旧存档没有这一段时保持默认 1 / 2
        const gc = obj && obj.global;
        if (gc && typeof gc === 'object') {
          const gmap = {};
          let gok = true;
          for (let k = 0; k < GLOBAL_ACTIONS.length; k++) {
            const a = GLOBAL_ACTIONS[k];
            const code = gc[a];
            if (typeof code !== 'string' || !code || KEY_RESERVED[code]) { gok = false; break; }
            gmap[a] = code;
          }
          if (gok && gmap.pause !== gmap.fullscreen) keyCustom.global = gmap;
        }
      }
    } catch (err) {
      keyCustom.solo = null; keyCustom.p1 = null; keyCustom.p2 = null; keyCustom.global = null;
    }
    rebuildBinds();
    resolveGlobalConflicts();
    if (duoKeysOverlap()) {
      keyCustom.p2 = null; rebuildBinds();
      if (duoKeysOverlap()) { keyCustom.p1 = null; rebuildBinds(); }
      saveKeys();
    }
  }

  // 旧存档兼容：玩家之前可能把某个操作键绑成了 1 / 2（当时暂停 / 全屏还是 P / F），
  // 或把全局键改成了某个未改键组的默认兼容键。这里把冲突消掉：
  //   动作主键撞全局键 → 该动作回退默认（同组回退后仍冲突则整组回默认）；
  //   兼容键撞全局键 → 把该组锁定为默认 7 键（关闭兼容键）。
  function resolveGlobalConflicts() {
    const gPause = keyCurrent('global', 'pause'), gFull = keyCurrent('global', 'fullscreen');
    const hit = function (code) { return code === gPause || code === gFull; };
    for (let gi = 0; gi < KEY_GROUPS.length; gi++) {
      const g = KEY_GROUPS[gi];
      if (keyCustom[g]) {
        let changed = false;
        for (let k = 0; k < KEY_ACTIONS.length; k++) {
          const a = KEY_ACTIONS[k];
          if (hit(keyCustom[g][a])) {
            const def = KEY_DEFAULT[g][a];
            keyCustom[g][a] = hit(def) ? '' : def;
            changed = true;
          }
        }
        if (changed) {
          const seen = Object.create(null);
          let ok = true;
          for (let k = 0; k < KEY_ACTIONS.length; k++) {
            const code = keyCustom[g][KEY_ACTIONS[k]];
            if (!code || seen[code]) { ok = false; break; }
            seen[code] = true;
          }
          if (!ok) keyCustom[g] = null;
        }
      } else {
        for (let k = 0; k < KEY_ACTIONS.length; k++) {
          const alt = KEY_ALT[g] && KEY_ALT[g][KEY_ACTIONS[k]];
          if (!alt) continue;
          let bad = false;
          for (let x = 0; x < alt.length; x++) if (hit(alt[x])) { bad = true; break; }
          if (bad) { lockDefaults(g); break; }
        }
      }
    }
    rebuildBinds();
  }

  function resetKeys() {
    keyCustom.solo = null; keyCustom.p1 = null; keyCustom.p2 = null; keyCustom.global = null;
    capture = null;
    saveKeys(); rebuildBinds(); clearInput(); refreshKeysUI();
    setKeysMsg('已恢复全部默认键位（暂停 1 / 全屏 2）', false);
  }

  // 同组冲突：改键后该组只认 7 个主键（默认兼容键会关闭），所以只跟同组其他动作的「当前主键」比较，
  // 不再拿 KEY_ALT 里的隐藏兼容键当占用，避免「界面没显示被占用却提示已占用」
  function findOccupied(g, code, exceptAction) {
    const acts = actionsOf(g);
    for (let i = 0; i < acts.length; i++) {
      const a = acts[i];
      if (a === exceptAction) continue;
      if (keyCurrent(g, a) === code) return a;
    }
    return null;
  }

  // 跨组冲突（P1 / P2 同时在场）：先看对方主键，再看对方未改键时仍生效的默认兼容键
  function findOtherOccupied(g, code) {
    for (let i = 0; i < KEY_ACTIONS.length; i++) {
      const a = KEY_ACTIONS[i];
      if (keyCurrent(g, a) === code) return { action: a, alt: false };
    }
    for (let i = 0; i < KEY_ACTIONS.length; i++) {
      const a = KEY_ACTIONS[i];
      const list = BINDS[g][a];
      if (list && list.indexOf(code) >= 0) return { action: a, alt: true };
    }
    return null;
  }

  // 全局键录制时用：这个键是否被任一玩家操作组的主键或未改键兼容键占用
  function findPlayerOccupied(code) {
    for (let gi = 0; gi < KEY_GROUPS.length; gi++) {
      const g = KEY_GROUPS[gi];
      const used = findOtherOccupied(g, code);
      if (used) return { group: g, action: used.action, alt: used.alt };
    }
    return null;
  }

  // 玩家操作键录制时用：这个键是否被某个全局快捷键（暂停 / 全屏）占用
  function findGlobalOccupied(code) {
    for (let i = 0; i < GLOBAL_ACTIONS.length; i++) {
      const a = GLOBAL_ACTIONS[i];
      if (keyCurrent('global', a) === code) return a;
    }
    return null;
  }

  // 把一组锁定为「默认的主键」：关闭该组的默认兼容键，只保留面板显示的 7 个键
  function lockDefaults(g) {
    if (keyCustom[g]) return false;
    const copy = {};
    for (let i = 0; i < KEY_ACTIONS.length; i++) copy[KEY_ACTIONS[i]] = KEY_DEFAULT[g][KEY_ACTIONS[i]];
    keyCustom[g] = copy;
    return true;
  }

  function startCapture(group, action) {
    if (state.screen !== 'keys') return;
    if (group === 'global') {
      if (GLOBAL_ACTIONS.indexOf(action) < 0) return;
    } else if (KEY_GROUPS.indexOf(group) < 0 || KEY_ACTIONS.indexOf(action) < 0) return;
    capture = { group: group, action: action };
    blurFocus(); clearInput(); refreshKeysUI();
    setKeysMsg('正在录制「' + groupName(group) + ' · ' + actionName(action) + '」：请按下键盘键或鼠标左/中/右键；Esc 取消', false);
  }

  function cancelCapture(msg) {
    if (!capture) return;
    capture = null; refreshKeysUI();
    setKeysMsg(msg || KEY_MSG_DEFAULT, false);
  }

  function applyCapture(code) {
    if (!capture) return;
    const g = capture.group, a = capture.action;
    const same = findOccupied(g, code, a);
    if (same) {
      setKeysMsg('绑定失败：「' + keyLabel(code) + '」已被' + (g === 'global' ? '全局的' : '本组的') + '「' + actionName(same) + '」使用，请先改掉它', true);
      return;
    }
    let lockNote = '';
    if (g === 'global') {
      // 全局快捷键不能与任何玩家操作键（主键或未改键时的兼容键）冲突
      const used = findPlayerOccupied(code);
      if (used) {
        if (!used.alt) {
          setKeysMsg('绑定失败：「' + keyLabel(code) + '」正被「' + groupName(used.group) + '」的「' + actionName(used.action) + '」使用，请先改掉它', true);
          return;
        }
        // 命中的只是对方未改键时的默认兼容键：把该组锁定为默认 7 键、关闭兼容键后本次绑定照常完成
        if (lockDefaults(used.group)) {
          rebuildBinds();
          lockNote = '（已将「' + groupName(used.group) + '」固定为默认 ' + KEY_ACTIONS.length + ' 键，其兼容键不再生效）';
        }
      }
    } else {
      // 玩家操作键不能与全局快捷键（暂停 / 全屏）冲突
      const gUsed = findGlobalOccupied(code);
      if (gUsed) {
        setKeysMsg('绑定失败：「' + keyLabel(code) + '」正被全局快捷键「' + actionName(gUsed) + '」使用，请先到「全局快捷键」里改掉它', true);
        return;
      }
      if (g === 'p1' || g === 'p2') {
        const other = g === 'p1' ? 'p2' : 'p1';
        const used = findOtherOccupied(other, code);
        if (used) {
          if (!used.alt) {
            setKeysMsg('绑定失败：「' + keyLabel(code) + '」正被「' + groupName(other) + '」的「' + actionName(used.action) + '」使用，双人按键不能重叠', true);
            return;
          }
          // 命中的只是对方未改键时的「默认兼容键」（面板上并不显示）：把对方锁定为默认 7 键、关闭兼容键后本次绑定照常完成，
          // 既不误报「已占用」，也不会在双人模式里出现一个键同时触发两组动作
          if (lockDefaults(other)) {
            rebuildBinds();
            lockNote = '（已将「' + groupName(other) + '」固定为默认 ' + KEY_ACTIONS.length + ' 键，其兼容键不再生效）';
          }
        }
      }
    }
    const next = {};
    const acts = actionsOf(g);
    for (let i = 0; i < acts.length; i++) {
      const act = acts[i];
      next[act] = act === a ? code : keyCurrent(g, act);
    }
    keyCustom[g] = next; capture = null;
    saveKeys(); rebuildBinds(); clearInput(); refreshKeysUI();
    setKeysMsg('已把「' + groupName(g) + ' · ' + actionName(a) + '」绑定为 ' + keyLabel(code) + lockNote, false);
  }

  function handleCaptureKey(code) {
    if (!capture) return;
    if (code === 'Escape') { cancelCapture('已取消，按键未改动'); return; }
    if (KEY_RESERVED[code]) {
      setKeysMsg(keyLabel(code) + ' 是系统键（重开 / 确认 / 取消 / 修饰键），不能绑定，请换一个键', true);
      return;
    }
    applyCapture(code);
  }

  function handleCaptureMouse(button) {
    if (!capture) return;
    if (button < 0 || button > 2) return;
    applyCapture('Mouse' + button);
  }

  // keydown 只记录按键状态与触发菜单类动作，绝不直接改坐标
  function onKeyDown(e) {
    const code = e.code;
    noteKeyboardUse(code);
    if (state.screen === 'sound') {
      if (!e.repeat && code === 'Escape') { e.preventDefault(); closeSound(); }
      return;
    }
    if (e.target && e.target.matches && e.target.matches('#btn-sound, #btn-pause-sound') &&
        (code === 'Space' || code === 'Enter' || code === 'NumpadEnter')) return;
    if (capture) {
      e.preventDefault();
      if (!e.repeat) handleCaptureKey(code);
      return;
    }
    if (state.screen === 'keys') {
      if (e.target.tagName === 'SELECT' && code !== 'Escape') return;
      if (!e.repeat && (code === 'Escape' || code === 'Enter' || code === 'NumpadEnter')) {
        e.preventDefault(); closeKeyPanel();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // 输入时长时数字键不触发全屏。Tab 聚焦规则按钮后可用空格或回车选择。
    if (state.screen === 'setup') {
      if (e.target === dom.formatValue && !['Escape', 'Enter', 'NumpadEnter'].includes(code)) return;
      if (e.target.tagName === 'BUTTON' && e.target.closest('#format-row') && ['Space', 'Enter', 'NumpadEnter'].includes(code)) return;
    }
    // 全局快捷键（默认 1 暂停 / 2 全屏，可自定义）：优先于球员操作键处理；Esc 始终可以暂停
    if (isGlobalKey('fullscreen', code)) { e.preventDefault(); if (!e.repeat) toggleFullscreen(); return; }
    // 赛前设置面板：Esc 返回主菜单，Enter / 空格开始比赛，其余操作键不生效
    if (state.screen === 'setup') {
      if (!e.repeat && code === 'Escape') { e.preventDefault(); closeSetup(); }
      else if (!e.repeat && (code === 'Enter' || code === 'NumpadEnter' || code === 'Space')) { e.preventDefault(); confirmSetupStart(); }
      return;
    }
    if (isGlobalKey('pause', code) || code === 'Escape') { e.preventDefault(); if (!e.repeat) togglePause(); return; }
    if (code === 'KeyR') { if (!e.repeat) restartMatch(); return; }
    // 点球进行中：空格 = 守门员扑救（不作为菜单确认键）
    if (code === 'Space' && state.screen === 'playing' && state.mode === 'penalty') {
      e.preventDefault();
      if (!e.repeat) { down.Space = true; edge.diveTap = true; refreshKeys(); }
      return;
    }
    if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') {
      e.preventDefault();
      if (!e.repeat) primaryAction();
      return;
    }
    if (bindAll[code]) {
      e.preventDefault();
      down[code] = true;
      const m = shootTapBits(code);
      if (m & 1) edge.shootTap = true;
      if (m & 2) edge.shootTap2 = true;
      refreshKeys();
    }
  }

  function onKeyUp(e) {
    if (down[e.code]) { down[e.code] = false; refreshKeys(); }
  }

  function onMouseDown(e) {
    noteKeyboardUse('Mouse' + e.button);
    if (capture) { e.preventDefault(); handleCaptureMouse(e.button); return; }
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    const code = 'Mouse' + e.button;
    // 全局快捷键也可以绑鼠标键：只在比赛进行 / 暂停时生效（菜单与按键面板里点击照常走 DOM 按钮）
    if (state.screen === 'playing' || state.screen === 'pause') {
      if (isGlobalKey('fullscreen', code)) { e.preventDefault(); toggleFullscreen(); return; }
      if (isGlobalKey('pause', code)) { e.preventDefault(); togglePause(); return; }
    }
    if (state.screen !== 'playing') return;
    if (!bindAll[code]) return;
    e.preventDefault();
    down[code] = true;
    const m = shootTapBits(code);
    if (m & 1) edge.shootTap = true;
    if (m & 2) edge.shootTap2 = true;
    refreshKeys();
  }

  function onMouseUp(e) {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    const code = 'Mouse' + e.button;
    if (down[code]) { down[code] = false; refreshKeys(); }
  }

  function usesMouseRight() {
    if (state.mode === 'versus' || state.mode === 'penalty') return true;
    for (let i = 0; i < GLOBAL_ACTIONS.length; i++) {
      const gl = BINDS.global[GLOBAL_ACTIONS[i]];
      if (gl && gl.length && gl[0].indexOf('Mouse') === 0) return true;   // 全局键绑了鼠标键时同样屏蔽右键菜单
    }
    const lists = BINDS.solo;
    for (let i = 0; i < KEY_ACTIONS.length; i++) if (lists[KEY_ACTIONS[i]].indexOf('Mouse2') >= 0) return true;
    return false;
  }

  function onContextMenu(e) {
    if ((state.screen === 'playing' || state.screen === 'pause') && usesMouseRight()) e.preventDefault();
  }

  function onWindowBlur() {
    padSys.blurred = true;
    padSys.rearm = true;
    if (state.screen === 'playing') togglePause();
    clearInput();
  }

  function onVisibility() {
    if (document.hidden) {
      padSys.rearm = true;
      if (state.screen === 'playing') togglePause();
      clearInput(); acc = 0; lastTime = 0;
    } else { lastTime = 0; acc = 0; }
  }

  // ---- 事件提示与冲击波 ----
  function showEvent(text, good) {
    state.eventText = text;
    state.eventT = 1.15;
    state.eventGood = !!good;
  }

  function spawnRing(x, y, r0, r1, max, color, width) {
    for (let n = 0; n < RING_MAX; n++) {
      const idx = (ringCursor + n) % RING_MAX;
      const r = rings[idx];
      if (r.active) continue;
      ringCursor = (idx + 1) % RING_MAX;
      r.active = true; r.x = x; r.y = y; r.t = 0; r.max = max; r.r0 = r0; r.r1 = r1; r.color = color; r.width = width;
      return;
    }
  }

  function updateRings(dt) {
    for (let i = 0; i < RING_MAX; i++) {
      const r = rings[i];
      if (!r.active) continue;
      r.t += dt;
      if (r.t >= r.max) r.active = false;
    }
  }
  // ======================================================================
  // 四、开球、拿球、动作与射门特效
  // ======================================================================
  function clampPlayer(p) {
    p.x = clamp(p.x, FIELD.x + PLAYER_R, FR - PLAYER_R);
    p.y = clamp(p.y, FIELD.y + PLAYER_R, FB - PLAYER_R);
  }

  function clampGk(p) {
    // 门将不再被限制在门框内：可以离开门线最多 GK_OUT_MAX 像素出击拦截
    if (p.team === 0) p.x = clamp(p.x, FIELD.x + 10, FIELD.x + GK_OUT_MAX);
    else p.x = clamp(p.x, FR - GK_OUT_MAX, FR - 10);
    p.y = clamp(p.y, FIELD.y + 24, FB - 24);
  }

  function applyTeamColors() {
    state.camoColors = false;
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      const k = p.kit;
      if (p.team === 0) {
        if (p.isGK) {
          k.shirt = '#f59e0b'; k.shirt2 = '#fde68a'; k.shorts = '#111827'; k.socks = '#f59e0b';
          k.boots = '#0f172a'; k.boots2 = '#fde68a'; k.gloves = '#f8fafc'; k.text = '#1f2937';
          p.body = '#f59e0b'; p.ring = '#fef3c7'; p.text = '#1f2937';
        } else {
          k.shirt = '#2563eb'; k.shirt2 = '#93c5fd'; k.shorts = '#f8fafc'; k.socks = '#1d4ed8';
          k.boots = '#0f172a'; k.boots2 = '#93c5fd'; k.gloves = '#bfdbfe'; k.text = '#ffffff';
          p.body = '#2563eb'; p.ring = '#bfdbfe'; p.text = '#ffffff';
        }
      } else {
        if (p.isGK) {
          k.shirt = '#0f766e'; k.shirt2 = '#5eead4'; k.shorts = '#111827'; k.socks = '#0f766e';
          k.boots = '#0f172a'; k.boots2 = '#5eead4'; k.gloves = '#fef08a'; k.text = '#f0fdfa';
          p.body = '#0f766e'; p.ring = '#99f6e4'; p.text = '#f0fdfa';
        } else {
          k.shirt = state.cfg.body; k.shirt2 = state.cfg.ring; k.shorts = '#f8fafc'; k.socks = state.cfg.body;
          k.boots = '#0f172a'; k.boots2 = state.cfg.ring; k.gloves = '#fecaca'; k.text = state.cfg.text;
          p.body = state.cfg.body; p.ring = state.cfg.ring; p.text = state.cfg.text;
        }
      }
      rebuildPlayerSprites(p);
    }
  }

  // 迷彩球衣生效期间：把双方（含门将与幻影）球衣统一换成同一种迷彩绿，让真人对手难以分辨；
  // 迷彩结束（或所有 camoT 归零）后自动恢复各队原色。只在状态切换时重建精灵，不逐帧重建。
  function refreshCamoColors() {
    let any = false;
    if (state.skillMode) {
      for (let i = 0; i < TOTAL_PLAYERS; i++) {
        const p = players[i];
        if (p.active && p.camoT > 0) { any = true; break; }
      }
    }
    if (any === !!state.camoColors) return;
    if (!any) { applyTeamColors(); return; }
    state.camoColors = true;
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      const k = p.kit;
      k.shirt = '#4ade80'; k.shirt2 = '#bbf7d0'; k.shorts = '#166534'; k.socks = '#22c55e';
      k.boots = '#0f172a'; k.boots2 = '#bbf7d0'; k.gloves = '#f0fdf4'; k.text = '#052e16';
      p.body = '#22c55e'; p.ring = '#86efac'; p.text = '#052e16';
      rebuildPlayerSprites(p);
    }
  }

  function setupKickoff(team, front) {
    state.kickoffTeam = team;
    state.phase = 'kickoff';
    state.phaseT = 1.25;
    clearFieldSkills();
    clearCooldowns();
    state.lastGoalOwn = false;
    ball.owner = null;
    ball.vx = 0; ball.vy = 0; ball.x = CX; ball.y = CY;
    ball.mainPass = false;
    ball.isShot = false; ball.shotFresh = false; ball.lastTeam = team; ball.lastTouch = null;
    ball.speed2 = 0; ball.trailHead = 0; ball.trailLen = 0;
    ball.power = 0; ball.powerT = 0; ball.parryT = 0; ball.fxAcc = 0; ball.powerStrike = false; ball.passSafe = false;
    for (let i = 0; i < TEAM_SIZE; i++) {
      const p = players[i];
      p.x = KICKOFF[i].x; p.y = KICKOFF[i].y;
      if (p.role === 'FW' && p.team === team) p.x = CX - attackDir(team) * 36;
      p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0;
      p.dirX = attackDir(p.team); p.dirY = 0; p.face = attackDir(p.team);
      p.pickupCd = 0; p.tackleCd = 0; p.shieldT = 0; p.holdT = 0; p.decideT = 0; p.reactT = 0; p.passCd = 0; p.flash = 0;
      p.aiT = 0; p.markIdx = -1; p.kickT = 0; p.powerT = 0;
      p.diveState = 0; p.diveT = 0; p.downT = 0; p.diveDir = 0;
      p.gkDecided = false;
      p.basicCd = 0; p.dashT = 0; p.dashFx = 0; p.slideT = 0; p.slideHit = false; p.slideFx = 0; p.stunT = 0;
      p.dashDirX = p.dirX; p.dashDirY = p.dirY; p.slideDirX = p.dirX; p.slideDirY = p.dirY;
      p.ramT = 0; p.ramFx = 0; p.ramHitMask = 0; p.ramDirX = p.dirX; p.ramDirY = p.dirY;
      resetPlayerStatus(p);
    }
    state.controlIdx = 0;
    state.controlIdx2 = TEAM_N;
    // 得分后的开球准备：主控直接落在当前站位最靠前的前锋
    if (front) focusFrontForHumans(true);
    state.gkReleaseT = 0;
    state.tick = 0;
    state.charging = false; state.charge = 0;
    state.charging2 = false; state.charge2 = 0;
    state.pendingPenalty = -1; state.aiFoulPlan = -1; state.aiFoulCd = 0; state.penSoloHuman = false;
    foul.active = false;
    clearInput();
  }

  function beginPlay() {
    playFx('whistle');
    state.phase = 'play';
    state.phaseT = 0;
    const taker = players[state.kickoffTeam * TEAM_N + 3];
    takeBall(taker, true);
    if (state.mode === 'solo' && taker.team === 1) taker.decideT = 0.8;
  }

  function takeBall(p, silent) {
    const safePass = ball.passSafe;
    // 按实际触球判断，幻影在传球途中先于预定接应人拿到球也算接传。
    const volley = p.isClone && !p.cloneGotBall && ball.mainPass && ball.owner === null &&
      !ball.isShot && ball.lastTeam === p.team && ball.lastTouch && ball.lastTouch !== p &&
      ball.lastTouch.team === p.team && ball.speed2 >= CLONE_VOLLEY_MIN_SPEED * CLONE_VOLLEY_MIN_SPEED;
    ball.mainPass = false;
    ball.owner = p;
    ball.vx = 0; ball.vy = 0; ball.isShot = false; ball.shotFresh = false; ball.speed2 = 0;
    ball.powerT = 0; ball.parryT = 0; ball.powerStrike = false; ball.passSafe = false;
    ball.lastTeam = p.team; ball.lastTouch = p;
    ball.trailLen = 0; ball.trailHead = 0;
    p.pickupCd = 0;
    if (p.isClone) p.decideT = Math.min(p.decideT, 0.12);   // 幻影接球后更快做出传 / 射 / 带决定
    // 刚拿到球有 0.28 秒护球时间，避免中场「一碰就丢」的乒乓；稳健传球接球后护球更久
    p.shieldT = safePass ? 1.0 : 0.28;
    ball.passTo = -1;
    state.gkReleaseT = 0;
    if (p.isGK) {
      p.holdT = 0.85;
      p.diveState = 0; p.downT = 0; p.reactT = 0; p.gkDecided = false; p.vx = 0; p.vy = 0;
      return;
    }
    if (p.team === 0) {
      // 幻影分身拿球不改变真人主控（否则主控切到幻影，幻影消失后会失控）
      if (!p.isClone && state.controlIdx !== p.i) {
        transferCharmMain(0, state.controlIdx, p.i);
        state.controlIdx = p.i;
        state.charging = false; state.charge = 0;
        if (!silent) p.flash = 0.4;
      }
    } else {
      p.decideT = 0.50 + 0.35 * (1 - state.cfg.aiShoot);
      if (state.mode === 'versus' && !p.isClone && state.controlIdx2 !== p.i) {
        transferCharmMain(1, state.controlIdx2, p.i);
        state.controlIdx2 = p.i;
        state.charging2 = false; state.charge2 = 0;
        if (!silent) p.flash = 0.4;
      }
    }
    if (volley) {
      p.cloneGotBall = true;
      if (p.silenceT <= 0) aiShoot(p, true);
    }
  }

  function gkHolder() {
    return ball.owner !== null && ball.owner.isGK ? ball.owner : null;
  }

  // 射门目标点：蓄力时按上/下选角度（打满球门宽度），不按则跟随面朝方向
  function humanShotTargetY(p, k) {
    const dirYin = inputY(k);
    const aim = k.stick || dirYin !== 0 ? dirYin : clamp(p.dirY * 1.25, -1, 1);
    return clamp(CY + aim * (GOAL_HALF - 16), GOAL_TOP + 14, GOAL_BOT - 14);
  }

  function spawnPowerShot(x, y, vx, vy, team) {
    const sp = Math.sqrt(vx * vx + vy * vy) || 1;
    const nx = vx / sp, ny = vy / sp;
    const px = -ny, py = nx;
    spawnRing(x, y, 12, 118, 0.34, '#fde047', 6);
    spawnRing(x, y, 6, 76, 0.26, '#fb923c', 4);
    for (let i = 0; i < 18; i++) {
      const a = (vrng() - 0.5) * 2.0;
      const s = 160 + vrng() * 360;
      const vx2 = (nx * Math.cos(a) - ny * Math.sin(a)) * s + px * (vrng() - 0.5) * 120;
      const vy2 = (nx * Math.sin(a) + ny * Math.cos(a)) * s + py * (vrng() - 0.5) * 120;
      emitParticle(x + px * (vrng() - 0.5) * 14, y + py * (vrng() - 0.5) * 14, vx2, vy2,
        0.26 + vrng() * 0.24, 2.5 + vrng() * 2.5, i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#fde047' : '#fb923c', 0, true, false);
    }
    for (let i = 0; i < 10; i++) {
      const side = (i & 1) ? 1 : -1;
      const off = 10 + vrng() * 20;
      const s = 90 + vrng() * 120;
      emitParticle(x - nx * off + px * side * (8 + vrng() * 12), y - ny * off + py * side * (8 + vrng() * 12),
        -nx * s + px * side * 30, -ny * s + py * side * 30, 0.20 + vrng() * 0.14, 2 + vrng() * 2,
        i % 2 === 0 ? '#fef08a' : '#fdba74', 0, false, true);
    }
  }

  function spawnSaveSparks(x, y) {
    for (let i = 0; i < 12; i++) {
      const a = vrng() * TAU, s = 70 + vrng() * 220;
      emitParticle(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.22 + vrng() * 0.22, 2 + vrng() * 2.5,
        i % 2 === 0 ? '#ffffff' : '#67e8f9', 40, true, false);
    }
  }

  // ---- 技能特效：加速（速度线 / 残影）与滑铲（泥土飞溅） ----
  function spawnDashBurst(x, y, dx, dy) {
    spawnRing(x, y, 8, 58, 0.30, '#67e8f9', 5);
    for (let i = 0; i < 12; i++) {
      const side = (i & 1) ? 1 : -1;
      const sp = 120 + vrng() * 220;
      emitParticle(x - dx * 8 + (-dy) * side * (6 + vrng() * 8), y - 12 - dy * 6 + dx * side * (6 + vrng() * 8),
        -dx * sp - dy * side * 60 * vrng(), -dy * sp + dx * side * 60 * vrng(),
        0.18 + vrng() * 0.16, 2 + vrng() * 1.8, i % 2 ? '#a5f3fc' : '#ffffff', 0, false, true);
    }
  }

  function spawnDashTrail(p) {
    const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    let dx = p.dashDirX, dy = p.dashDirY;
    if (sp > 40) { dx = p.vx / sp; dy = p.vy / sp; }
    for (let i = 0; i < 2; i++) {
      const off = (vrng() - 0.5) * 22;
      const life = 0.16 + vrng() * 0.14;
      emitParticle(p.x - dx * (10 + vrng() * 10) + (-dy) * off, p.y - 12 - dy * 8 + dx * off,
        -dx * (110 + vrng() * 130), -dy * (110 + vrng() * 130), life, 2 + vrng() * 2,
        i === 0 ? '#a5f3fc' : '#e0f2fe', 0, false, true);
    }
  }

  // 滑铲带起的泥土：像素泥块（方块、带重力、向后上方飞溅）+ 少量尘雾
  function spawnSlideDirt(p, n) {
    const dx = p.slideDirX, dy = p.slideDirY;
    for (let i = 0; i < n; i++) {
      const backX = -dx * (40 + vrng() * 120) + (-dy) * (vrng() - 0.5) * 90;
      const backY = -dy * (30 + vrng() * 70) + (vrng() - 0.5) * 60 - 60;
      emitParticle(p.x - dx * 6 + (vrng() - 0.5) * 14, p.y + 5 + (vrng() - 0.5) * 6,
        backX, backY, 0.30 + vrng() * 0.28, 2 + vrng() * 2.6,
        i % 3 === 0 ? '#92400e' : i % 3 === 1 ? '#b45309' : '#d97706', 420, true, false);
    }
    if (vrng() < 0.55) {
      emitParticle(p.x - dx * 4, p.y + 4, -dx * 30 + (vrng() - 0.5) * 30, -30 - vrng() * 30,
        0.24 + vrng() * 0.16, 3.5 + vrng() * 3, 'rgba(214, 180, 130, 0.55)', -20, false, false);
    }
  }

  function spawnDirtBurst(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = vrng() * TAU, s = 60 + vrng() * 190;
      emitParticle(x, y + 6, Math.cos(a) * s, -Math.abs(Math.sin(a)) * (90 + vrng() * 150) - 20,
        0.34 + vrng() * 0.3, 2.2 + vrng() * 2.6,
        i % 3 === 0 ? '#92400e' : i % 3 === 1 ? '#b45309' : '#d97706', 430, true, false);
    }
  }

  function spawnDust(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = vrng() * TAU, s = 30 + vrng() * 70;
      emitParticle(x + (vrng() - 0.5) * 14, y + 6, Math.cos(a) * s, Math.sin(a) * s * 0.5 - 20,
        0.24 + vrng() * 0.2, 3 + vrng() * 3, 'rgba(214, 180, 130, 0.5)', -10, false, false);
    }
  }

  // ======================================================================
  // 技能模式：状态效果、施放与场地对象
  // ======================================================================
  function applySlow(p, mul, time) {
    if (p.goldT > 0) return false;
    if (p.slowT <= 0) p.slowMul = mul;
    else if (mul < p.slowMul) p.slowMul = mul;
    p.slowT = Math.max(p.slowT, time);
    return true;
  }

  function spawnIceBurst(x, y) {
    spawnRing(x, y, 8, 56, 0.32, '#a5f3fc', 4);
    for (let i = 0; i < 10; i++) {
      const a = vrng() * TAU, s = 50 + vrng() * 130;
      emitParticle(x, y - 10, Math.cos(a) * s, Math.sin(a) * s - 30, 0.28 + vrng() * 0.22, 2 + vrng() * 2,
        i % 2 ? '#bae6fd' : '#ffffff', 120, i % 2 === 0, false);
    }
  }

  function applyFreeze(p, time) {
    if (p.goldT > 0 || p.frozenT > 0 || p.freezeImmT > 0) return false;
    if (p.bIronT > 0) time *= 0.5;   // 钢铁意志：冰冻时长减半
    p.frozenT = time;
    p.freezeImmT = FROST_IMMUNE;
    p.chillT = 0;
    p.dashT = 0;
    if (p.slideT > 0) { p.slideT = 0; p.slideHit = true; }
    p.vx = 0; p.vy = 0;
    spawnIceBurst(p.x, p.y);
    if (isHumanCtrlPlayer(p)) showEvent('你被冰冻了！', false);
    else showEvent('冰冻命中！', true);
    return true;
  }

  function applySilence(p, time, slowMul) {
    if (p.goldT > 0) return false;
    p.silenceT = Math.max(p.silenceT, time);
    if (slowMul) applySlow(p, slowMul, time);
    return true;
  }

  function pointInAnyWall(x, y, r) {
    for (let i = 0; i < WALL_MAX; i++) {
      const w = skillWalls[i];
      if (!w.active) continue;
      const dx = x - w.x, dy = y - w.y;
      const n = dx * w.nx + dy * w.ny;
      const t = dx * (-w.ny) + dy * w.nx;
      const cn = clamp(n, -WALL_HALF_T, WALL_HALF_T), ct = clamp(t, -w.hw, w.hw);
      const dn = n - cn, dt2 = t - ct;
      if (dn * dn + dt2 * dt2 < r * r) return true;
    }
    return false;
  }

  // 冰晶壁垒：无球时竖在本方球门前；持球时改为竖在当前主控球员前方（沿施放方向）
  // 我方球员可穿过，敌方球员被阻挡；普通射门挡一次并震碎，大力射门（重炮）直接击碎冰墙
  function castWall(p, dx, dy) {
    for (let i = 0; i < WALL_MAX; i++) {
      if (skillWalls[i].active && skillWalls[i].team === p.team) skillWalls[i].active = false;
    }
    let slot = -1;
    for (let i = 0; i < WALL_MAX; i++) if (!skillWalls[i].active) { slot = i; break; }
    if (slot < 0) return false;
    let wx, wy, nx, ny, mode;
    if (ball.owner === p) {
      // 主控持球：在身前（施放方向，缺省为当前朝向）生成
      let l = Math.sqrt(dx * dx + dy * dy);
      if (!(l > 0.01)) { dx = p.dirX; dy = p.dirY; l = Math.sqrt(dx * dx + dy * dy) || 1; }
      nx = dx / l; ny = dy / l;
      wx = clamp(p.x + nx * WALL_FRONT_DIST, FIELD.x + WALL_HALF_T, FR - WALL_HALF_T);
      wy = clamp(p.y + ny * WALL_FRONT_DIST, FIELD.y + WALL_HALF_T, FB - WALL_HALF_T);
      mode = 'front';
    } else {
      const dir = attackDir(p.team);
      wx = ownGoalX(p.team) + dir * WALL_GOAL_DIST;
      wy = CY; nx = dir; ny = 0;
      mode = 'goal';
    }
    const w = skillWalls[slot];
    w.active = true; w.x = wx; w.y = wy; w.nx = nx; w.ny = ny; w.hw = WALL_HALF;
    w.life = WALL_LIFE; w.max = WALL_LIFE; w.team = p.team; w.owner = p.i; w.blocks = 1; w.mode = mode;
    if (mode === 'goal') {
      for (let k = 0; k < 5; k++) {
        const yy = wy + (k - 2) * (WALL_HALF * 0.46);
        spawnRing(wx, yy, 6, 46, 0.28 + k * 0.02, k % 2 ? '#7dd3fc' : '#e0f2fe', 4);
      }
      for (let k = 0; k < 16; k++) {
        const yy = wy + (vrng() - 0.5) * WALL_HALF * 2;
        const s = 30 + vrng() * 110;
        emitParticle(wx, yy, -nx * s + (vrng() - 0.5) * 40, (vrng() - 0.5) * 80,
          0.24 + vrng() * 0.22, 2 + vrng() * 2, k % 2 ? '#bae6fd' : '#ffffff', 60, k % 3 === 0, false);
      }
    } else {
      const tx = -ny, ty = nx;
      for (let k = 0; k < 4; k++) {
        const off = (k - 1.5) * (WALL_HALF * 0.5);
        spawnRing(wx + tx * off, wy + ty * off, 5, 40, 0.26 + k * 0.02, k % 2 ? '#7dd3fc' : '#e0f2fe', 4);
      }
      for (let k = 0; k < 14; k++) {
        const off = (vrng() - 0.5) * WALL_HALF * 2;
        const s = 30 + vrng() * 100;
        emitParticle(wx + tx * off, wy + ty * off, -nx * s + (vrng() - 0.5) * 40 + tx * (vrng() - 0.5) * 60,
          -ny * s + (vrng() - 0.5) * 40 + ty * (vrng() - 0.5) * 60,
          0.24 + vrng() * 0.22, 2 + vrng() * 2, k % 2 ? '#bae6fd' : '#ffffff', 50, k % 3 === 0, false);
      }
    }
    state.shake = Math.max(state.shake, 4);
    showEvent(mode === 'front' ? '冰晶壁垒 · 身前落成（我方可通过）！' : '冰晶壁垒 · 门前落成！', true);
    return true;
  }

  function primeGkReaction(p) {
    const gk = players[(1 - p.team) * TEAM_N + 4];
    if (gk.diveState === 0) {
      gk.gkDecided = false;
      if (state.mode === 'versus') gk.reactT = VERSUS_CFG.gkReact;
      else if (p.team === 0) gk.reactT = state.cfg.gkReact;
      else gk.reactT = Math.max(0.08, 0.20 - 0.03 * state.upgrades[5]);
    }
  }

  // 制导导弹：发射追踪对方主控球员的飞行弹；命中后范围爆炸击退并眩晕
  function castMissile(p) {
    let slot = -1;
    for (let i = 0; i < MISSILE_MAX; i++) if (!missiles[i].active) { slot = i; break; }
    if (slot < 0) slot = 0;   // 极端情况下复用最早的一枚
    const tgt = enemyMainFor(p.team);
    const tx = tgt ? tgt.x : attackGoalX(p.team);
    const ty = tgt ? tgt.y : CY;
    let dx = tx - p.x, dy = ty - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= d; dy /= d;
    const m = missiles[slot];
    m.active = true;
    m.x = p.x + dx * 22; m.y = p.y - 18 + dy * 16;
    m.vx = dx * MISSILE_SPEED; m.vy = dy * MISSILE_SPEED;
    m.team = p.team; m.owner = p.i;
    m.target = tgt ? tgt.i : -1;
    m.life = MISSILE_LIFE; m.max = MISSILE_LIFE; m.trailT = 0; m.seed = (slot * 73 + 11) & 255;
    state.shake = Math.max(state.shake, 5);
    state.zoomPunch = Math.max(state.zoomPunch, 0.024);
    spawnRing(p.x, p.y - 14, 8, 62, 0.28, '#fb923c', 4);
    for (let i = 0; i < 12; i++) {
      const a = vrng() * TAU, s = 60 + vrng() * 150;
      emitParticle(m.x, m.y, Math.cos(a) * s, Math.sin(a) * s, 0.20 + vrng() * 0.2, 2 + vrng() * 2,
        i % 2 ? '#fdba74' : '#fde047', 0, true, false);
    }
    showEvent(tgt ? '制导导弹 · 锁定 ' + (state.mode === 'versus' ? '对方主控' : '对方前锋') + '！' : '制导导弹发射！', true);
  }

  // 命中判定：范围爆炸——直接命中者掉球并眩晕；范围内其他敌方球员被向外击退并短暂眩晕
  function hitMissileTarget(m) {
    const q = players[m.target];
    const hx = q && q.active ? q.x : m.x;
    const hy = q && q.active ? q.y : m.y;
    // 目标金身：弹开导弹，不触发爆炸
    if (q && q.active && !q.isGK && q.goldT > 0) {
      m.active = false;
      spawnRing(hx, hy - 10, 10, 72, 0.30, '#fde047', 5);
      showEvent('金身弹开导弹！', false);
      return;
    }
    m.active = false;
    spawnRing(hx, hy - 10, 12, MISSILE_BLAST_R * 0.92, 0.42, '#fb923c', 7);
    spawnRing(hx, hy - 10, 8, MISSILE_BLAST_R * 0.58, 0.30, '#fde047', 5);
    spawnRing(hx, hy - 10, 6, 48, 0.22, '#ffffff', 3);
    for (let i = 0; i < 30; i++) {
      const a = vrng() * TAU, s = 80 + vrng() * 260;
      emitParticle(hx, hy - 12, Math.cos(a) * s, Math.sin(a) * s - 50, 0.24 + vrng() * 0.28, 2 + vrng() * 2.6,
        i % 4 === 0 ? '#ffffff' : i % 4 === 1 ? '#fde047' : i % 4 === 2 ? '#fdba74' : '#f87171', 140, i % 2 === 0, false);
    }
    state.shake = Math.max(state.shake, 11);
    state.flash = Math.max(state.flash, 0.24);
    state.zoomPunch = Math.max(state.zoomPunch, 0.035);
    let hit = 0;
    for (let n = 0; n < TOTAL_PLAYERS; n++) {
      const p = players[n];
      if (!p.active || p.team === m.team || p.isGK) continue;
      const dx = p.x - hx, dy = p.y - hy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > MISSILE_BLAST_R) continue;
      if (p.goldT > 0) continue;
      const direct = (p === q);
      hit++;
      let bx, by;
      if (d > 4) { bx = dx / d; by = dy / d; }
      else { bx = p.dirX || 1; by = p.dirY || 0; const bl = Math.sqrt(bx * bx + by * by) || 1; bx /= bl; by /= bl; }
      const hadBall = ball.owner === p;
      if (hadBall) forceDropBall(p, bx, by, 260);
      const st = stunDur(p, direct ? MISSILE_STUN : MISSILE_BLAST_STUN);
      p.stunT = Math.max(p.stunT, st);
      p.dashT = 0;
      if (p.slideT > 0) { p.slideT = 0; p.slideHit = true; }
      p.pickupCd = Math.max(p.pickupCd, st + 0.1);
      p.tackleCd = Math.max(p.tackleCd, 0.6);
      // 击退：沿爆炸中心向外的速度冲量（眩晕期间减速滑出）
      p.vx = bx * MISSILE_KNOCK; p.vy = by * MISSILE_KNOCK;
      p.flash = 0.35;
      spawnRing(p.x, p.y, 8, 52, 0.28, direct ? '#fde047' : '#fdba74', 4);
    }
    if (hit > 0) state.stats.missilesHit++;
    if (hit > 0) showEvent('制导导弹命中爆炸 · 击退眩晕 ' + hit + ' 人！', true);
    else showEvent('制导导弹命中 · 被金身挡下！', false);
  }

  function castFlash(p, ix, iy) {
    const sx = p.x, sy = p.y;
    let d = FLASH_DIST, nx = sx, ny = sy, ok = false;
    for (let t = 0; t < 6; t++) {
      nx = clamp(sx + ix * d, FIELD.x + PLAYER_R, FR - PLAYER_R);
      ny = clamp(sy + iy * d, FIELD.y + PLAYER_R, FB - PLAYER_R);
      if (!pointInAnyWall(nx, ny, PLAYER_R + 2)) { ok = true; break; }
      d -= FLASH_DIST / 6;
    }
    if (!ok) return false;
    const moved = Math.abs(nx - sx) + Math.abs(ny - sy);
    if (moved < 4) return false;
    spawnRing(sx, sy, 8, 52, 0.26, '#a5f3fc', 4);
    for (let i = 0; i < 8; i++) {
      emitParticle(sx + (vrng() - 0.5) * 14, sy - 10 + (vrng() - 0.5) * 10, -ix * (60 + vrng() * 120) + (vrng() - 0.5) * 40,
        -iy * (60 + vrng() * 120) + (vrng() - 0.5) * 40, 0.2 + vrng() * 0.16, 2 + vrng() * 2, i % 2 ? '#a5f3fc' : '#ffffff', 0, false, true);
    }
    p.x = nx; p.y = ny;
    p.vx = ix * HUMAN_SPEED; p.vy = iy * HUMAN_SPEED;
    p.dirX = ix; p.dirY = iy;
    if (Math.abs(ix) > 0.15) p.face = ix > 0 ? 1 : -1;
    if (ball.owner === p) {
      ball.x = clamp(p.x + ix * 22, FIELD.x + 4, FR - 4);
      ball.y = clamp(p.y + iy * 22, FIELD.y + 4, FB - 4);
      ball.trailLen = 0; ball.trailHead = 0;
    }
    p.flash = 0.32;
    spawnRing(nx, ny, 8, 56, 0.30, '#67e8f9', 4);
    showEvent('空间闪现！', true);
    return true;
  }

  // 时光停滞：时间凝固 4 秒——画面变暗，只有双方主控球员与门将可以移动，其余球员全部冻结，期间禁止切换主控
  function castTimeStop(p) {
    state.stopT = STOP_TIME;
    state.stopTeam = p.team;
    p.flash = 0.36;
    state.shake = Math.max(state.shake, 9);
    state.flash = Math.max(state.flash, 0.42);
    state.zoomPunch = Math.max(state.zoomPunch, 0.045);
    spawnRing(p.x, p.y, 24, 460, 0.75, '#c4b5fd', 8);
    spawnRing(p.x, p.y, 12, 300, 0.55, '#e0e7ff', 5);
    spawnRing(p.x, p.y, 6, 160, 0.40, '#ffffff', 3);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU, rr = 40 + (i % 4) * 34;
      emitParticle(p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr * 0.6, -Math.cos(a) * 36, -Math.sin(a) * 20 - 18,
        0.5 + (i % 3) * 0.25, 2.2 + (i % 3), i % 2 ? '#e0e7ff' : '#c4b5fd', -12, false, true);
    }
    showEvent('时光停滞 · 只有主控与门将能动！', true);
    return true;
  }

  // 增益球：在场地空位随机放置一颗（类型未指定时随机抽一种增益）
  function spawnOrb(x, y, typeIdx) {
    let slot = -1;
    for (let i = 0; i < ORB_MAX; i++) if (!orbs[i].active) { slot = i; break; }
    if (slot < 0) return false;
    let ox, oy;
    if (typeof x === 'number' && typeof y === 'number') {
      ox = clamp(x, FIELD.x + 44, FR - 44);
      oy = clamp(y, FIELD.y + 44, FB - 44);
    } else {
      ox = CX; oy = CY;
      for (let t = 0; t < 20; t++) {
        const cx = FIELD.x + 80 + rng() * (FIELD.w - 160);
        const cy = FIELD.y + 80 + rng() * (FIELD.h - 160);
        let ok = true;
        for (let i = 0; i < TOTAL_PLAYERS && ok; i++) {
          const p = players[i];
          if (!p.active) continue;
          const dx = p.x - cx, dy = p.y - cy;
          if (dx * dx + dy * dy < 130 * 130) ok = false;
        }
        if (ok) {
          const bx = ball.x - cx, by = ball.y - cy;
          if (bx * bx + by * by < 150 * 150) ok = false;
        }
        if (ok && !pointInAnyWall(cx, cy, 44)) { ox = cx; oy = cy; break; }
        if (t === 19) { ox = cx; oy = cy; }
      }
    }
    const o = orbs[slot];
    o.active = true; o.x = ox; o.y = oy;
    o.type = (typeof typeIdx === 'number' && typeIdx >= 0 && typeIdx < BUFF_COUNT) ? (typeIdx | 0) : Math.floor(rng() * BUFF_COUNT) % BUFF_COUNT;
    o.life = ORB_LIFE; o.max = ORB_LIFE; o.bob = 0;
    const def = BUFFS[o.type];
    spawnRing(ox, oy, 20, 6, 0.34, def.color, 3);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, s = 30 + (i % 3) * 16;
      emitParticle(ox + Math.cos(a) * 12, oy + Math.sin(a) * 8, Math.cos(a) * s, Math.sin(a) * s - 24,
        0.30 + (i % 3) * 0.1, 2 + (i % 2), i % 2 ? def.color : '#ffffff', 0, false, true);
    }
    showEvent('增益球出现 · ' + def.name, true);
    return true;
  }

  // 拾取增益球：把随机增益施加到拾取者（冷却加速为阵营级），并给出提示与特效
  function grantBuff(p, typeIdx) {
    if (!p || !p.active) return false;
    const k = clamp(typeIdx | 0, 0, BUFF_COUNT - 1);
    const def = BUFFS[k];
    const dur = BUFF_DUR;
    if (def.team) {
      // 冷却加速：立刻削减现有冷却 40%，并在持续时间内让冷却流逝速度 ×2
      state.buffCdT[p.team] = Math.max(state.buffCdT[p.team], dur);
      for (const mate of players) if (mate.team === p.team) mate.basicCd *= 0.6;
      state.cd.special[p.team] *= 0.6;
    } else {
      p[def.field] = Math.max(p[def.field], dur);
    }
    p.flash = Math.max(p.flash, 0.34);
    spawnRing(p.x, p.y - 6, 10, 66, 0.34, def.color, 5);
    spawnRing(p.x, p.y - 6, 6, 40, 0.26, '#ffffff', 3);
    for (let i = 0; i < 14; i++) {
      const a = vrng() * TAU, s = 44 + vrng() * 120;
      emitParticle(p.x, p.y - 16, Math.cos(a) * s, Math.sin(a) * s - 40, 0.30 + vrng() * 0.25, 2 + vrng() * 2.2,
        i % 2 ? def.color : '#ffffff', 30, i % 3 === 0, i % 4 === 0);
    }
    state.shake = Math.max(state.shake, 3);
    state.stats.orbsTaken++;
    showEvent('增益：' + def.name + ' · ' + def.short + '（' + dur.toFixed(0) + ' 秒）', true);
    return true;
  }

  // 增益球逐帧推进：随机间隔刷新（至多 2 颗）→ 存活计时 → 球员靠近自动拾取
  function updateOrbs(dt) {
    if (!state.skillMode || state.mode === 'penalty' || state.phase !== 'play') return;
    state.orbT -= dt;
    let activeN = 0;
    for (let i = 0; i < ORB_MAX; i++) if (orbs[i].active) activeN++;
    if (state.orbT <= 0) {
      if (activeN < ORB_MAX) spawnOrb();
      state.orbT = ORB_MIN_GAP + rng() * (ORB_MAX_GAP - ORB_MIN_GAP);
    }
    for (let i = 0; i < ORB_MAX; i++) {
      const o = orbs[i];
      if (!o.active) continue;
      o.life -= dt; o.bob += dt;
      if (o.life <= 0) {
        o.active = false;
        spawnRing(o.x, o.y, 18, 6, 0.26, '#94a3b8', 2);
        continue;
      }
      // 任何活跃球员（含 AI 与幻影）靠近即自动拾取，取最近的一个
      let best = -1, bestD = GM;
      for (let n = 0; n < TOTAL_PLAYERS; n++) {
        const p = players[n];
        if (!p.active) continue;
        if (p.stunT > 0 || p.downT > 0 || p.frozenT > 0) continue;
        const dx = p.x - o.x, dy = p.y - o.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= ORB_PICK_R * ORB_PICK_R && d2 < bestD) { bestD = d2; best = n; }
      }
      if (best >= 0) {
        grantBuff(players[best], o.type);
        o.active = false;
      }
    }
  }

  // 霜冻陷阱（已增强）：以主控球员为中心展开并跟随其移动的冰霜领域
  function castFrost(p, ix, iy) {
    for (let i = 0; i < ZONE_MAX; i++) if (frostZones[i].active && frostZones[i].owner === p.i) frostZones[i].active = false;
    let slot = -1;
    for (let i = 0; i < ZONE_MAX; i++) if (!frostZones[i].active) { slot = i; break; }
    if (slot < 0) return false;
    const zx = clamp(p.x, FIELD.x + 28, FR - 28);
    const zy = clamp(p.y, FIELD.y + 28, FB - 28);
    const z = frostZones[slot];
    z.active = true; z.x = zx; z.y = zy; z.r = FROST_R; z.life = FROST_LIFE; z.max = FROST_LIFE;
    z.team = p.team; z.owner = p.i; z.pulse = 0; z.follow = p.i;
    spawnRing(zx, zy, 16, FROST_R, 0.42, '#7dd3fc', 4);
    spawnRing(zx, zy, 10, FROST_R * 0.6, 0.3, '#e0f2fe', 3);
    for (let i = 0; i < 14; i++) {
      const a = vrng() * TAU, s = 30 + vrng() * 90;
      emitParticle(zx + Math.cos(a) * 24, zy + Math.sin(a) * 16, Math.cos(a) * s, Math.sin(a) * s - 26,
        0.3 + vrng() * 0.24, 2 + vrng() * 2, i % 2 ? '#bae6fd' : '#ffffff', 60, false, false);
    }
    showEvent('霜冻陷阱 · 领域跟随！', true);
    return true;
  }

  function castSilence(p) {
    spawnRing(p.x, p.y, 14, SILENCE_R, 0.42, '#c084fc', 6);
    spawnRing(p.x, p.y, 8, SILENCE_R * 0.62, 0.30, '#e9d5ff', 3);
    let hit = 0;
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const q = players[i];
      if (!q.active || q.team === p.team || q.isGK) continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      if (dx * dx + dy * dy > SILENCE_R * SILENCE_R) continue;
      if (!applySilence(q, SILENCE_TIME, SILENCE_SLOW)) continue;
      hit++;
      for (let k = 0; k < 5; k++) {
        const a = vrng() * TAU, s = 40 + vrng() * 90;
        emitParticle(q.x, q.y - 16, Math.cos(a) * s, Math.sin(a) * s - 30, 0.22 + vrng() * 0.18, 2 + vrng() * 1.8,
          k % 2 ? '#d8b4fe' : '#f5d0fe', 0, false, false);
      }
    }
    showEvent(hit > 0 ? '静默领域 · 命中 ' + hit + ' 人（减速 45%）' : '静默领域', true);
    return true;
  }

  // 幻影分身：为己方激活两名持续 5 秒的 AI 队友（与普通球员共用同一套 AI / 拿球 / 技能判定）
  function activateClone(p) {
    for (let c = 0; c < CLONE_COUNT; c++) deactivateClone(players[CLONE_BASE + p.team * 2 + c], false);
    const dir = attackDir(p.team);
    for (let c = 0; c < CLONE_COUNT; c++) {
      const q = players[CLONE_BASE + p.team * 2 + c];
      const offX = c === 0 ? -dir * 34 : -dir * 58;
      const offY = c === 0 ? -40 : 44;
      q.active = true; q.cloneLife = CLONE_LIFE;
      q.x = clamp(p.x + offX, FIELD.x + PLAYER_R, FR - PLAYER_R);
      q.y = clamp(p.y + offY, FIELD.y + PLAYER_R, FB - PLAYER_R);
      q.tx = q.x; q.ty = q.y; q.homeX = q.x; q.homeY = q.y;
      q.vx = 0; q.vy = 0; q.dvx = 0; q.dvy = 0;
      q.dirX = dir; q.dirY = 0; q.face = dir;
      q.pickupCd = 0.18; q.tackleCd = 0; q.shieldT = 0; q.decideT = 0.2; q.passCd = 0; q.flash = 0.35;
      q.aiT = 0; q.markIdx = -1; q.kickT = 0; q.powerT = 0; q.downT = 0;
      q.diveState = 0; q.diveT = 0; q.dashT = 0; q.slideT = 0; q.slideHit = false; q.stunT = 0;
      resetPlayerStatus(q);
      spawnRing(q.x, q.y, 8, 48, 0.30, c === 0 ? '#67e8f9' : '#a78bfa', 4);
      for (let i = 0; i < 8; i++) {
        const a = vrng() * TAU, s = 40 + vrng() * 100;
        emitParticle(q.x, q.y - 12, Math.cos(a) * s, Math.sin(a) * s - 20, 0.2 + vrng() * 0.18, 2 + vrng() * 2,
          i % 2 ? '#a5f3fc' : '#e0f2fe', 0, false, true);
      }
    }
    state.stats.clonesSpawned += CLONE_COUNT;
    state.shake = Math.max(state.shake, 4);
    showEvent('幻影分身 ×2 · 持续 5 秒！', true);
    return true;
  }

  // 魅惑：颠倒对方主控球员的方向控制
  function castCharm(p) {
    const q = enemyMainFor(p.team);
    if (!q) return false;
    if (q.goldT > 0) { showEvent('金身免疫魅惑！', false); return false; }
    q.charmT = Math.max(q.charmT, CHARM_TIME);
    q.flash = 0.3;
    spawnRing(q.x, q.y, 8, 58, 0.34, '#f472b6', 5);
    for (let i = 0; i < 12; i++) {
      const a = vrng() * TAU, s = 30 + vrng() * 80;
      emitParticle(q.x, q.y - 24, Math.cos(a) * s, Math.sin(a) * s - 46, 0.42 + vrng() * 0.3, 2.6 + vrng() * 2,
        i % 2 ? '#f9a8d4' : '#fbcfe8', -30, false, false);
    }
    state.shake = Math.max(state.shake, 3);
    showEvent(isHumanCtrlPlayer(q) ? '你被魅惑了 · 方向颠倒！' : '魅惑命中 · 对方方向颠倒！', !isHumanCtrlPlayer(q));
    return true;
  }

  // 雷霆链锁：瞬间连锁劈中范围内至多 3 名敌人，眩晕并打掉球
  function castThunder(p) {
    let count = 0, hitAny = 0, chosen = 0;
    // 每轮选最近的未命中敌人（最多 3 个），链式锚点从施法者开始
    let ax = p.x, ay = p.y, range = THUNDER_R;
    for (let step = 0; step < THUNDER_CHAIN; step++) {
      let best = -1, bestD = range * range;
      for (let i = 0; i < TOTAL_PLAYERS; i++) {
        if (chosen & (1 << i)) continue;
        const q = players[i];
        if (!q.active || q.team === p.team || q.isGK) continue;
        const dx = q.x - ax, dy = q.y - ay;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD) { bestD = d2; best = i; }
      }
      if (best < 0) break;
      chosen |= (1 << best);
      const q = players[best];
      count++;
      spawnZap(ax, ay - 18, q.x, q.y - 18, 0.24, 4.5, step + 1);
      if (q.goldT > 0) continue;
      hitAny++;
      const hadBall = ball.owner === q;
      if (hadBall) forceDropBall(q, q.x - ax || q.dirX, q.y - ay || -1, 260);
      const tst = stunDur(q, THUNDER_STUN);
      q.stunT = Math.max(q.stunT, tst);
      q.dashT = 0;
      if (q.slideT > 0) { q.slideT = 0; q.slideHit = true; }
      q.pickupCd = Math.max(q.pickupCd, tst + 0.1);
      q.tackleCd = Math.max(q.tackleCd, 0.55);
      q.flash = 0.32;
      spawnRing(q.x, q.y, 6, 44, 0.26, '#fde047', 4);
      for (let k = 0; k < 8; k++) {
        const a = vrng() * TAU, s = 40 + vrng() * 120;
        emitParticle(q.x, q.y - 16, Math.cos(a) * s, Math.sin(a) * s - 40, 0.18 + vrng() * 0.18, 2 + vrng() * 1.6,
          k % 2 ? '#fef08a' : '#a5f3fc', 0, false, true);
      }
      ax = q.x; ay = q.y; range = 230;
    }
    if (count === 0) { showEvent('雷霆链锁 · 范围内没有目标', false); return false; }
    state.shake = Math.max(state.shake, 9);
    state.flash = Math.max(state.flash, 0.34);
    state.zoomPunch = Math.max(state.zoomPunch, 0.03);
    showEvent(hitAny > 0 ? '雷霆链锁 · 连锁命中 ' + hitAny + ' 人！' : '被金身挡下！', hitAny > 0);
    return true;
  }

  function spawnZap(x1, y1, x2, y2, max, width, seed) {
    for (let n = 0; n < ZAP_MAX; n++) {
      const idx = (zapCursor + n) % ZAP_MAX;
      const z = zaps[idx];
      if (z.active) continue;
      zapCursor = (idx + 1) % ZAP_MAX;
      z.active = true; z.x1 = x1; z.y1 = y1; z.x2 = x2; z.y2 = y2;
      z.t = 0; z.max = max; z.seed = seed * 37 + 5; z.width = width;
      return;
    }
  }

  // 引力黑洞：放置吸附点，持续拉扯敌人并在坍缩时眩晕 / 掉球
  function castVortex(p, ix, iy) {
    let slot = -1;
    for (let i = 0; i < VORTEX_MAX; i++) if (!vortices[i].active && slot < 0) slot = i;
    if (slot < 0) slot = 0;
    // 始终生成在当前主控球员前方（按当前朝向；朝向为零时退回进攻方向）
    let fx = p.dirX, fy = p.dirY;
    let fl = Math.sqrt(fx * fx + fy * fy);
    if (fl < 0.001) { fx = p.dirX = attackDir(p.team); fy = p.dirY = 0; fl = 1; }
    const vx = p.x + (fx / fl) * VORTEX_DIST, vy = p.y + (fy / fl) * VORTEX_DIST;
    const v = vortices[slot];
    v.active = true; v.x = clamp(vx, FIELD.x + 30, FR - 30); v.y = clamp(vy, FIELD.y + 30, FB - 30);
    v.r = VORTEX_R; v.life = VORTEX_LIFE; v.max = VORTEX_LIFE; v.team = p.team; v.owner = p.i; v.t = 0; v.fxT = 0;
    // 生成瞬间即锁定最近的敌方场上球员，并给出朝向速度（快照/首帧即有效）
    let nt = null, nb = GM;
    for (let n = 0; n < TOTAL_PLAYERS; n++) {
      const q = players[n];
      if (!q.active || q.team === v.team || q.isGK) continue;
      const dx = q.x - v.x, dy = q.y - v.y, d2 = dx * dx + dy * dy;
      if (d2 < nb) { nb = d2; nt = q; }
    }
    v.target = nt ? nt.i : -1;
    if (nt && nb > VORTEX_STOP_R * VORTEX_STOP_R) {
      const nd = Math.sqrt(nb) || 1;
      v.vx = (nt.x - v.x) / nd * VORTEX_SPEED; v.vy = (nt.y - v.y) / nd * VORTEX_SPEED;
    } else { v.vx = 0; v.vy = 0; }
    spawnRing(v.x, v.y, 10, VORTEX_R, 0.42, '#818cf8', 6);
    spawnRing(v.x, v.y, 6, VORTEX_R * 1.5, 0.55, '#c4b5fd', 3);
    for (let i = 0; i < 16; i++) {
      const a = vrng() * TAU, rr = VORTEX_R * (0.5 + vrng() * 0.7);
      emitParticle(v.x + Math.cos(a) * rr, v.y + Math.sin(a) * rr, -Math.cos(a) * (80 + vrng() * 120), -Math.sin(a) * (80 + vrng() * 120),
        0.28 + vrng() * 0.25, 2 + vrng() * 2, i % 2 ? '#c4b5fd' : '#ffffff', 0, false, true);
    }
    state.shake = Math.max(state.shake, 5);
    showEvent('引力黑洞！', true);
    return true;
  }

  // 天降陨石：1 秒后砸向对方主控球员当前脚下
  function castMeteor(p) {
    const tgt = enemyMainFor(p.team);
    let slot = -1;
    for (let i = 0; i < METEOR_MAX; i++) if (!meteors[i].active && slot < 0) slot = i;
    if (slot < 0) slot = 0;
    const mx = tgt ? tgt.x : attackGoalX(p.team) - attackDir(p.team) * 140;
    const my = tgt ? tgt.y : CY;
    const m = meteors[slot];
    m.active = true; m.x = clamp(mx, FIELD.x + 20, FR - 20); m.y = clamp(my, FIELD.y + 20, FB - 20);
    m.t = 0; m.delay = METEOR_DELAY; m.r = METEOR_R; m.team = p.team; m.owner = p.i;
    spawnRing(m.x, m.y, m.r, 8, 0.42, '#fb7185', 5);
    showEvent('天降陨石 · 锁定！', true);
    return true;
  }

  // 乾坤换位：与对方主控球员瞬间交换位置（球随各自持有者移动）
  function castSwap(p) {
    const q = enemyMainFor(p.team);
    if (!q || q === p) return false;
    if (q.goldT > 0) { showEvent('金身免疫换位！', false); return false; }
    const px = p.x, py = p.y, qx = q.x, qy = q.y;
    spawnRing(px, py, 10, 56, 0.32, '#38bdf8', 5);
    spawnRing(qx, qy, 10, 56, 0.32, '#38bdf8', 5);
    p.x = qx; p.y = qy; p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0;
    q.x = px; q.y = py; q.vx = 0; q.vy = 0; q.dvx = 0; q.dvy = 0;
    clampPlayer(p); clampPlayer(q);
    p.dashT = 0; p.slideT = 0; p.dirX = attackDir(p.team); p.dirY = 0; p.face = attackDir(p.team);
    q.dirX = attackDir(q.team); q.dirY = 0; q.face = attackDir(q.team);
    if (ball.owner === p || ball.owner === q) snapBallToOwner();
    p.flash = 0.38; q.flash = 0.38;
    // 换位后对对方主控施加持续 3 秒、降低 45% 移动速度的减速
    const slowed = applySlow(q, SWAP_SLOW_MUL, SWAP_SLOW_TIME);
    if (slowed) {
      spawnRing(q.x, q.y, 8, 54, 0.32, '#93c5fd', 4);
      for (let i = 0; i < 8; i++) {
        const a = vrng() * TAU, s = 30 + vrng() * 70;
        emitParticle(q.x, q.y - 12, Math.cos(a) * s, Math.sin(a) * s - 24, 0.24 + vrng() * 0.2, 2 + vrng() * 1.6,
          i % 2 ? '#bfdbfe' : '#ffffff', 0, false, false);
      }
    }
    for (let i = 0; i < 10; i++) {
      const a = vrng() * TAU, s = 60 + vrng() * 130;
      emitParticle(px, py - 12, Math.cos(a) * s, Math.sin(a) * s - 30, 0.22 + vrng() * 0.2, 2 + vrng() * 2, i % 2 ? '#7dd3fc' : '#ffffff', 0, false, true);
      emitParticle(qx, qy - 12, Math.cos(a) * s, Math.sin(a) * s - 30, 0.22 + vrng() * 0.2, 2 + vrng() * 2, i % 2 ? '#7dd3fc' : '#ffffff', 0, false, true);
    }
    state.shake = Math.max(state.shake, 7);
    state.flash = Math.max(state.flash, 0.16);
    showEvent(slowed ? '乾坤换位！对方主控减速 45% · 3 秒' : '乾坤换位！', true);
    return true;
  }

  function castRam(p, ix, iy) {
    // 连续释放判定：仍在冲撞中再次按键，或在上一次冲撞结束后的衔接窗口内再次按键
    const chaining = p.ramT > 0 || (p.ramChain === 1 && p.ramChainT > 0);
    const mul = chaining ? RAM_CHAIN_MUL : 1;
    // 冲撞中直接接续：保留当前位移并立刻切到新的冲撞，不产生停顿或按键丢失
    const midDash = p.ramT > 0;
    p.ramChain = 1;          // 本次冲撞结束后的一段窗口内再次释放视为连续释放
    p.ramChainT = 0;
    p.ramMul = mul;
    p.ramT = RAM_TIME * mul;
    p.ramDirX = ix; p.ramDirY = iy;
    p.dashDirX = ix; p.dashDirY = iy;
    p.ramFx = 0; p.ramHitMask = 0;
    p.dashT = 0;
    if (p.slideT > 0) { p.slideT = 0; p.slideHit = true; }
    p.flash = 0.3;
    state.shake = Math.max(state.shake, midDash ? 4 : 5);
    spawnRing(p.x, p.y, chaining ? 6 : 8, chaining ? 44 : 54, 0.26, chaining ? '#fb7185' : '#f43f5e', chaining ? 3 : 4);
    for (let i = 0; i < (chaining ? 7 : 10); i++) {
      const a = vrng() * TAU, s = 50 + vrng() * 120;
      emitParticle(p.x - ix * 10, p.y - 12 - iy * 8, -ix * s + Math.cos(a) * 40, -iy * s + Math.sin(a) * 40 - 30,
        0.22 + vrng() * 0.18, 2 + vrng() * 2, i % 2 ? '#fda4af' : '#fde047', 0, false, true);
    }
    showEvent(chaining ? '狂暴冲撞 · 二连（距离 80%）！' : '狂暴冲撞！', true);
    return true;
  }

  // 场内球员被冰墙推挤（圆形 vs 有向矩形）：门将不受阻挡；我方球员可自由穿过，敌方球员会被挡住
  function collidePlayerWalls(p) {
    if (p.isGK) return;
    for (let i = 0; i < WALL_MAX; i++) {
      const w = skillWalls[i];
      if (!w.active) continue;
      if (p.team === w.team) continue;   // 我方（含幻影）可穿过冰墙
      const dx = p.x - w.x, dy = p.y - w.y;
      const nx = w.nx, ny = w.ny, tx = -ny, ty = nx;
      const n = dx * nx + dy * ny;
      const t = dx * tx + dy * ty;
      const cn = clamp(n, -WALL_HALF_T, WALL_HALF_T);
      const ct = clamp(t, -w.hw, w.hw);
      const dn = n - cn, dtv = t - ct;
      const d2 = dn * dn + dtv * dtv;
      const R = PLAYER_R;
      if (d2 >= R * R) continue;
      let pushN, pushT;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2), pen = R - d;
        pushN = dn / d * pen; pushT = dtv / d * pen;
      } else {
        const pn = WALL_HALF_T - Math.abs(n), pt = w.hw - Math.abs(t);
        if (pn <= pt) { pushN = (pn + R) * (n >= 0 ? 1 : -1); pushT = 0; }
        else { pushN = 0; pushT = (pt + R) * (t >= 0 ? 1 : -1); }
      }
      p.x += pushN * nx + pushT * tx;
      p.y += pushN * ny + pushT * ty;
      clampPlayer(p);
    }
  }

  // 自由球 / 射门撞冰墙：普通球沿法线反弹；普通射门被冰墙挡下一次并震碎冰墙；
  // 大力射门（蓄力重炮 / 幻影重炮）直接击碎冰墙，球继续飞行
  function shatterWall(w) {
    w.active = false; w.blocks = 0;
    const dir = w.nx;
    spawnRing(w.x, w.y, 16, 120, 0.42, '#7dd3fc', 6);
    spawnRing(w.x, w.y, 8, 72, 0.30, '#e0f2fe', 4);
    for (let i = 0; i < 26; i++) {
      const yy = w.y + (vrng() - 0.5) * w.hw * 2;
      const s = 60 + vrng() * 190;
      emitParticle(w.x, yy, dir * s * (vrng() < 0.5 ? -1 : 1) * 0.6 + (vrng() - 0.5) * 60, (vrng() - 0.5) * 220 - 30,
        0.3 + vrng() * 0.3, 2 + vrng() * 3, i % 2 ? '#bae6fd' : '#ffffff', 150, true, false);
    }
  }
  function collideBallWalls() {
    if (ball.owner !== null) return;
    for (let i = 0; i < WALL_MAX; i++) {
      const w = skillWalls[i];
      if (!w.active) continue;
      const dx = ball.x - w.x, dy = ball.y - w.y;
      const nx = w.nx, ny = w.ny, tx = -ny, ty = nx;
      const n = dx * nx + dy * ny;
      const t = dx * tx + dy * ty;
      const cn = clamp(n, -WALL_HALF_T, WALL_HALF_T);
      const ct = clamp(t, -w.hw, w.hw);
      const dn = n - cn, dtv = t - ct;
      const d2 = dn * dn + dtv * dtv;
      const R = BALL_R;
      if (d2 >= R * R) continue;
      if (ball.powerStrike) {
        // 大力射门：不反弹、不消耗，直接击碎冰墙
        state.stats.wallBreaks++;
        shatterWall(w);
        state.shake = Math.max(state.shake, 10);
        state.flash = Math.max(state.flash, 0.18);
        showEvent('重炮击碎冰墙！', true);
        continue;
      }
      let ln, lt, pen;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        ln = dn / d; lt = dtv / d; pen = R - d;
      } else {
        const pn = WALL_HALF_T - Math.abs(n), pt = w.hw - Math.abs(t);
        if (pn <= pt) { ln = n >= 0 ? 1 : -1; lt = 0; pen = pn + R; }
        else { ln = 0; lt = t >= 0 ? 1 : -1; pen = pt + R; }
      }
      const wnx = ln * nx + lt * tx;
      const wny = ln * ny + lt * ty;
      ball.x += wnx * pen; ball.y += wny * pen;
      const vn = ball.vx * wnx + ball.vy * wny;
      if (vn < 0) {
        ball.mainPass = false;
        const wasShot = ball.isShot;
        ball.vx -= (1 + WALL_BOUNCE_E) * vn * wnx;
        ball.vy -= (1 + WALL_BOUNCE_E) * vn * wny;
        ball.speed2 = ball.vx * ball.vx + ball.vy * ball.vy;
        ball.passTo = -1;
        if (wasShot) {
          // 射门被挡：取消射门判定（门将不再扑救），冰墙只挡这一次
          ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.powerStrike = false; ball.power = 0;
          state.stats.wallBlocks++;
          shatterWall(w);
          state.shake = Math.max(state.shake, 9);
          state.flash = Math.max(state.flash, 0.16);
          showEvent('冰晶壁垒挡下射门！', true);
          break;
        }
        ball.powerT = 0; ball.powerStrike = false;
        spawnIceBurst(ball.x, ball.y);
      }
    }
  }

  function updateSkillWorld(dt) {
    // 闪电弧计时
    for (let i = 0; i < ZAP_MAX; i++) {
      const z = zaps[i];
      if (!z.active) continue;
      z.t += dt;
      if (z.t >= z.max) z.active = false;
    }
    // 冰墙寿命；场上所有活跃球员（含幻影）始终被冰墙挡住
    for (let i = 0; i < WALL_MAX; i++) {
      const w = skillWalls[i];
      if (!w.active) continue;
      w.life -= dt;
      if (w.life <= 0) { w.active = false; spawnRing(w.x, w.y, 6, 48, 0.24, '#bae6fd', 3); }
    }
    for (let i = 0; i < TOTAL_PLAYERS; i++) if (players[i].active) collidePlayerWalls(players[i]);

    // 幻影分身寿命
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (!p.isClone || !p.active) continue;
      p.cloneLife -= dt;
      if (p.cloneLife <= 0) deactivateClone(p, true);
    }

    // 霜冻领域：跟随施法者移动；敌人减速 50%，连续停留 0.7 秒冰冻 1.3 秒（包含幻影）
    for (let i = 0; i < TOTAL_PLAYERS; i++) if (players[i].active) players[i].frostIn = false;
    for (let i = 0; i < ZONE_MAX; i++) {
      const z = frostZones[i];
      if (!z.active) continue;
      z.life -= dt;
      z.pulse += dt;
      if (z.life <= 0) { z.active = false; continue; }
      if (z.follow >= 0) {
        const c = players[z.follow];
        if (c && c.active) {
          const fx = clamp(c.x, FIELD.x + 28, FR - 28), fy = clamp(c.y, FIELD.y + 28, FB - 28);
          const kf = Math.min(1, 16 * dt);
          z.x += (fx - z.x) * kf; z.y += (fy - z.y) * kf;
        }
      }
      for (let n = 0; n < TOTAL_PLAYERS; n++) {
        const p = players[n];
        if (!p.active || p.team === z.team || p.isGK) continue;
        const dx = p.x - z.x, dy = p.y - z.y;
        if (dx * dx + dy * dy > z.r * z.r) continue;
        p.frostIn = true;
        if (p.goldT > 0) continue;
        applySlow(p, FROST_SLOW, 0.16);
        if (p.freezeImmT > 0 || p.frozenT > 0) { p.chillT = 0; continue; }
        p.chillT += dt;
        if (p.chillT >= FROST_CHILL) {
          p.chillT = 0;
          applyFreeze(p, FROST_FREEZE);
        }
      }
    }
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (!p.frostIn && p.chillT > 0) p.chillT = 0;
    }

    // 制导导弹：追踪对方主控球员，命中使其掉球并眩晕
    for (let i = 0; i < MISSILE_MAX; i++) {
      const m = missiles[i];
      if (!m.active) continue;
      m.life -= dt;
      if (m.life <= 0) {
        m.active = false;
        spawnRing(m.x, m.y, 4, 26, 0.2, '#fdba74', 2);
        continue;
      }
      let tgt = null;
      if (state.mode === 'versus') {
        const cand = players[enemyMainIdxFor(m.team)];
        if (cand && cand.active) tgt = cand;
      } else if (m.target >= 0 && players[m.target] && players[m.target].active) {
        tgt = players[m.target];
      }
      if (tgt) {
        m.target = tgt.i;
        const tx = tgt.x + tgt.vx * 0.06, ty = tgt.y - 12 + tgt.vy * 0.06;
        const dx = tx - m.x, dy = ty - m.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const curA = Math.atan2(m.vy, m.vx);
        let da = Math.atan2(dy, dx) - curA;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        const maxTurn = (MISSILE_TURN + 2.4 * (1 - m.life / m.max)) * dt;
        if (da > maxTurn) da = maxTurn; else if (da < -maxTurn) da = -maxTurn;
        const na = curA + da;
        m.vx = Math.cos(na) * MISSILE_SPEED; m.vy = Math.sin(na) * MISSILE_SPEED;
        m.x += m.vx * dt; m.y += m.vy * dt;
        if (dist <= MISSILE_HIT_R) { hitMissileTarget(m); continue; }
      } else {
        m.x += m.vx * dt; m.y += m.vy * dt;
      }
      m.trailT += dt;
      if (m.trailT >= 0.022) {
        m.trailT = 0;
        const sx = m.x - m.vx * 0.02, sy = m.y - m.vy * 0.02;
        emitParticle(sx + (vrng() - 0.5) * 8, sy + (vrng() - 0.5) * 8, -m.vx * 0.08 + (vrng() - 0.5) * 50, -m.vy * 0.08 + (vrng() - 0.5) * 50,
          0.18 + vrng() * 0.16, 2 + vrng() * 2, vrng() < 0.35 ? '#fde047' : vrng() < 0.6 ? '#fb923c' : '#f87171', 0, vrng() < 0.5, false);
      }
    }

    // 引力黑洞：以中速朝距离最近的敌方球员移动，持续拉扯敌人，坍缩时眩晕并掉球
    for (let i = 0; i < VORTEX_MAX; i++) {
      const v = vortices[i];
      if (!v.active) continue;
      v.life -= dt; v.t += dt; v.fxT += dt;
      // 追踪最近的敌方场上球员（不含门将），以 VORTEX_SPEED 中速靠近
      let vt = null, vbest = GM;
      for (let n = 0; n < TOTAL_PLAYERS; n++) {
        const p = players[n];
        if (!p.active || p.team === v.team || p.isGK) continue;
        const dx = p.x - v.x, dy = p.y - v.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < vbest) { vbest = d2; vt = p; }
      }
      v.target = vt ? vt.i : -1;
      if (vt) {
        const vd = Math.sqrt(vbest) || 1;
        if (vd > VORTEX_STOP_R) {
          const step = Math.min(VORTEX_SPEED * dt, vd - VORTEX_STOP_R);
          const nx = (vt.x - v.x) / vd, ny = (vt.y - v.y) / vd;
          v.x = clamp(v.x + nx * step, FIELD.x + 30, FR - 30);
          v.y = clamp(v.y + ny * step, FIELD.y + 30, FB - 30);
          v.vx = nx * VORTEX_SPEED; v.vy = ny * VORTEX_SPEED;
        } else { v.vx = 0; v.vy = 0; }
      } else { v.vx = 0; v.vy = 0; }
      if (v.fxT >= 0.06) {
        v.fxT = 0;
        const a = vrng() * TAU, rr = v.r * (0.75 + vrng() * 0.45);
        emitParticle(v.x + Math.cos(a) * rr, v.y + Math.sin(a) * rr, -Math.cos(a) * (140 + vrng() * 90), -Math.sin(a) * (140 + vrng() * 90),
          0.22 + vrng() * 0.18, 2 + vrng() * 1.8, vrng() < 0.5 ? '#c4b5fd' : '#818cf8', 0, false, true);
      }
      for (let n = 0; n < TOTAL_PLAYERS; n++) {
        const p = players[n];
        if (!p.active || p.team === v.team || p.isGK || p.goldT > 0) continue;
        if (frozenByStop(p)) continue;
        const dx = v.x - p.x, dy = v.y - p.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > v.r * 1.15 || d < 3) continue;
        const pull = VORTEX_PULL * (0.35 + 0.65 * (1 - d / (v.r * 1.15))) * dt;
        const step = Math.min(pull, d);
        p.x += dx / d * step; p.y += dy / d * step;
        clampPlayer(p);
        applySlow(p, 0.82, 0.12);
      }
      if (v.life <= 0) {
        v.active = false;
        spawnRing(v.x, v.y, v.r * 1.2, 10, 0.42, '#a78bfa', 7);
        spawnRing(v.x, v.y, v.r * 0.6, 6, 0.30, '#ede9fe', 4);
        let hit = 0;
        for (let n = 0; n < TOTAL_PLAYERS; n++) {
          const p = players[n];
          if (!p.active || p.team === v.team || p.isGK) continue;
          const dx = p.x - v.x, dy = p.y - v.y;
          if (dx * dx + dy * dy > v.r * v.r * 1.08) continue;
          if (p.goldT > 0) continue;
          hit++;
          if (ball.owner === p) forceDropBall(p, dx || p.dirX, dy || -1, 250);
          const vst = stunDur(p, VORTEX_STUN);
          p.stunT = Math.max(p.stunT, vst);
          p.dashT = 0; p.pickupCd = Math.max(p.pickupCd, vst + 0.1);
          p.flash = 0.3;
          spawnRing(p.x, p.y, 6, 44, 0.24, '#c4b5fd', 4);
        }
        for (let k = 0; k < 22; k++) {
          const a = vrng() * TAU, s = 80 + vrng() * 230;
          emitParticle(v.x, v.y - 10, Math.cos(a) * s, Math.sin(a) * s, 0.26 + vrng() * 0.24, 2 + vrng() * 2.4,
            k % 2 ? '#c4b5fd' : '#ffffff', 0, false, true);
        }
        state.shake = Math.max(state.shake, hit > 0 ? 10 : 5);
        state.flash = Math.max(state.flash, hit > 0 ? 0.2 : 0.08);
        showEvent(hit > 0 ? '引力黑洞坍缩 · 命中 ' + hit + ' 人！' : '引力黑洞消散', hit > 0);
      }
    }

    // 天降陨石：预警结束后落地爆炸，并在原地留下持续 3 秒的陨石区域
    for (let i = 0; i < METEOR_MAX; i++) {
      const m = meteors[i];
      if (!m.active) continue;
      m.t += dt;
      if (m.t < m.delay) continue;
      m.active = false;
      spawnRing(m.x, m.y, 12, m.r * 1.15, 0.45, '#fb7185', 8);
      spawnRing(m.x, m.y, 8, m.r * 0.7, 0.30, '#fde047', 5);
      for (let k = 0; k < 34; k++) {
        const a = vrng() * TAU, s = 80 + vrng() * 320;
        emitParticle(m.x + Math.cos(a) * 10, m.y + Math.sin(a) * 8, Math.cos(a) * s, Math.sin(a) * s - 70,
          0.3 + vrng() * 0.35, 2 + vrng() * 3.2, k % 3 === 0 ? '#fde047' : k % 3 === 1 ? '#fb923c' : '#f87171', 220, k % 2 === 0, false);
      }
      let hit = 0;
      for (let n = 0; n < TOTAL_PLAYERS; n++) {
        const p = players[n];
        if (!p.active || p.team === m.team || p.isGK) continue;
        const dx = p.x - m.x, dy = p.y - m.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > m.r) continue;
        if (p.goldT > 0) continue;
        hit++;
        if (ball.owner === p) forceDropBall(p, dx || p.dirX, dy || -1, 300);
        const mtst = stunDur(p, METEOR_STUN);
        p.stunT = Math.max(p.stunT, mtst);
        p.dashT = 0;
        if (p.slideT > 0) { p.slideT = 0; p.slideHit = true; }
        p.pickupCd = Math.max(p.pickupCd, mtst + 0.1);
        p.vx += (dx / (d || 1)) * 180; p.vy += (dy / (d || 1)) * 180;
        p.flash = 0.36;
        spawnRing(p.x, p.y, 8, 52, 0.28, '#fde047', 4);
      }
      // 生成陨石区域（持续 3 秒，每秒眩晕一次）
      let zslot = -1;
      for (let z = 0; z < METEOR_ZONE_MAX; z++) if (!meteorZones[z].active) { zslot = z; break; }
      if (zslot < 0) zslot = 0;
      const zn = meteorZones[zslot];
      zn.active = true; zn.x = m.x; zn.y = m.y; zn.r = m.r; zn.team = m.team; zn.owner = m.owner;
      zn.t = 0; zn.life = METEOR_ZONE_LIFE; zn.max = METEOR_ZONE_LIFE;
      zn.nextTick = METEOR_ZONE_TICK; zn.pulsesLeft = Math.round(METEOR_ZONE_LIFE / METEOR_ZONE_TICK); zn.fxT = 0;
      spawnRing(m.x, m.y, m.r * 0.9, 10, 0.36, '#fb923c', 5);
      state.shake = Math.max(state.shake, 14);
      state.flash = Math.max(state.flash, 0.38);
      state.zoomPunch = Math.max(state.zoomPunch, 0.06);
      showEvent(hit > 0 ? '天降陨石 · 命中 ' + hit + ' 人！区域持续 3 秒' : '天降陨石 · 落空（陨石区域仍在）', hit > 0);
    }
    // 陨石区域：持续 3 秒，每隔 1 秒对范围内敌人触发一次眩晕
    for (let i = 0; i < METEOR_ZONE_MAX; i++) {
      const z = meteorZones[i];
      if (!z.active) continue;
      z.t += dt;
      while (z.pulsesLeft > 0 && z.t >= z.nextTick) {
        z.pulsesLeft--;
        z.nextTick += METEOR_ZONE_TICK;
        spawnRing(z.x, z.y, z.r * 0.35, 8, 0.30, '#fde047', 4);
        spawnRing(z.x, z.y, z.r * 0.95, 10, 0.42, '#fb7185', 6);
        let hit = 0;
        for (let n = 0; n < TOTAL_PLAYERS; n++) {
          const p = players[n];
          if (!p.active || p.team === z.team || p.isGK) continue;
          const dx = p.x - z.x, dy = p.y - z.y;
          if (dx * dx + dy * dy > z.r * z.r) continue;
          if (p.goldT > 0) continue;
          const tst = stunDur(p, METEOR_ZONE_STUN);
          p.stunT = Math.max(p.stunT, tst);
          p.dashT = 0;
          if (p.slideT > 0) { p.slideT = 0; p.slideHit = true; }
          p.pickupCd = Math.max(p.pickupCd, tst + 0.05);
          p.flash = 0.32;
          spawnRing(p.x, p.y, 6, 42, 0.24, '#fdba74', 3);
          for (let k = 0; k < 5; k++) {
            const a = vrng() * TAU, s = 50 + vrng() * 100;
            emitParticle(p.x, p.y - 14, Math.cos(a) * s, Math.sin(a) * s - 40, 0.22 + vrng() * 0.2, 2 + vrng() * 1.6,
              k % 2 ? '#fdba74' : '#fde047', 60, false, false);
          }
          hit++;
        }
        if (hit > 0) showEvent('陨石区域 · 眩晕 ' + hit + ' 人！', true);
        state.shake = Math.max(state.shake, hit > 0 ? 7 : 2);
      }
      z.life = Math.max(0, z.max - z.t);
      if (z.life <= 0) {
        z.active = false;
        spawnRing(z.x, z.y, z.r * 0.8, 10, 0.32, '#fb923c', 4);
        continue;
      }
      z.fxT += dt;
      if (z.fxT >= 0.07) {
        z.fxT = 0;
        const a = vrng() * TAU, rr = Math.sqrt(vrng()) * z.r * 0.92;
        emitParticle(z.x + Math.cos(a) * rr, z.y + Math.sin(a) * rr * 0.8 + 6,
          (vrng() - 0.5) * 24, -40 - vrng() * 70, 0.32 + vrng() * 0.28, 2 + vrng() * 2,
          vrng() < 0.4 ? '#fde047' : vrng() < 0.75 ? '#fb923c' : '#f87171', 0, false, true);
      }
    }
    // 增益球：随机刷新、存活与拾取（只在技能模式的主比赛阶段运行）
    updateOrbs(dt);
  }

  // 玩家触发技能：
  //  · kind === 'basic'：基本技能（持球疾跑 / 无球滑铲），任何模式都可用，冷却记在 controlledPlayer(team).basicCd
  //  · kind === 'special'：独特技能，仅技能模式且仅主控球员可释放，冷却记在 state.cd.special[team]
  //  切换主控球员不会刷新冷却；魅惑期间方向输入颠倒
  function trySkill(p, k, kind) {
    if (state.mode === 'penalty' || state.phase !== 'play') return false;
    const basic = kind === 'basic';
    const preDef = basic ? null : skillDefForTeam(p.team);
    // 狂暴冲撞允许在冲撞过程中继续释放（消耗第 2 次储存，衔接下一次冲撞）
    const ramChainable = !basic && state.skillMode && !!preDef && preDef.id === 'ram' && isHumanCtrlPlayer(p);
    if (!p.active || p.isGK || p.downT > 0 || p.stunT > 0 || p.slideT > 0 || p.frozenT > 0 || p.dashT > 0 || (!ramChainable && p.ramT > 0)) return false;
    if (!basic) {
      if (!state.skillMode || !isHumanCtrlPlayer(p)) return false;
    }
    if (p.silenceT > 0) {
      if (isHumanCtrlPlayer(p)) showEvent('被沉默：无法使用技能', false);
      return false;
    }

    // 方向输入（魅惑期间上下左右颠倒）
    let ix = inputX(k), iy = inputY(k);
    if (p.charmT > 0) { ix = -ix; iy = -iy; }
    const hasDir = ix !== 0 || iy !== 0;
    if (hasDir) {
      const l = Math.sqrt(ix * ix + iy * iy) || 1;
      ix /= l; iy /= l;
    }

    if (basic) {
      if (p.basicCd > 0) return false;
      if (!hasDir) { ix = p.dirX; iy = p.dirY; }
      if (ball.owner === p) {
        // 持球：疾跑
        p.dashT = DASH_TIME;
        p.dashDirX = ix; p.dashDirY = iy; p.dashFx = 0;
        p.dirX = ix; p.dirY = iy;
        if (Math.abs(ix) > 0.15) p.face = ix > 0 ? 1 : -1;
        p.flash = 0.30;
        p.basicCd = BASIC_CD;
        state.stats.dashes++; state.stats.skillCasts++;
        spawnDashBurst(p.x, p.y, ix, iy);
        playFx('dash');
        state.shake = Math.max(state.shake, 3);
        return true;
      }
      // 无球：滑铲（沿输入方向，没按方向则沿当前朝向）
      p.slideT = SLIDE_TIME;
      p.slideDirX = ix; p.slideDirY = iy; p.slideHit = false; p.slideFx = 0;
      p.vx = ix * SLIDE_SPEED; p.vy = iy * SLIDE_SPEED;
      p.tackleCd = Math.max(p.tackleCd, SLIDE_TIME + 0.12);
      p.flash = 0.25;
      p.basicCd = BASIC_CD;
      state.stats.slides++; state.stats.skillCasts++;
      playFx('slide');
      spawnSlideDirt(p, 10);
      spawnRing(p.x, p.y, 6, 40, 0.22, 'rgba(217, 119, 6, 0.85)', 3);
      return true;
    }

    const def = skillDefForTeam(p.team);
    if (!def) return false;
    const id = def.id;
    // 储存次数用尽则不可释放；空间闪现两次释放之间至少间隔 1 秒
    if (specialChargesOf(p.team) <= 0) return false;
    if (id === 'flash' && state.specialGap[p.team] > 0) return false;

    // 没按方向时的默认朝向：多数技能沿当前朝向，黑洞 / 陨石 / 导弹 / 魅惑 / 换位自带默认目标
    let dx = ix, dy = iy;
    if (!hasDir) { dx = p.dirX; dy = p.dirY; }

    let ok = false;
    if (id === 'wall') ok = castWall(p, dx, dy);
    else if (id === 'gold') {
      // 金身作用于我方所有球员（含门将与幻影），并附带加速
      let n = 0;
      for (let i = 0; i < TOTAL_PLAYERS; i++) {
        const q = players[i];
        if (!q.active || q.team !== p.team) continue;
        q.goldT = Math.max(q.goldT, GOLD_TIME);
        q.slowT = 0; q.slowMul = 1; q.silenceT = 0; q.chillT = 0; q.charmT = 0;
        n++;
        if (q !== p) {
          q.flash = Math.max(q.flash, 0.25);
          spawnRing(q.x, q.y, 8, 44, 0.30, '#fde047', 3);
        }
      }
      spawnRing(p.x, p.y, 10, 62, 0.34, '#fde047', 5);
      spawnRing(p.x, p.y, 6, 96, 0.42, '#fef9c3', 3);
      for (let i = 0; i < 14; i++) {
        const a = vrng() * TAU, s = 50 + vrng() * 130;
        emitParticle(p.x, p.y - 14, Math.cos(a) * s, Math.sin(a) * s - 30, 0.24 + vrng() * 0.2, 2 + vrng() * 2,
          i % 2 ? '#fef08a' : '#ffffff', 0, false, true);
      }
      showEvent('金身护体 · 全队 ' + n + ' 人免疫 + 加速！', true);
      ok = true;
    } else if (id === 'missile') { castMissile(p); ok = true; }
    else if (id === 'clone') { activateClone(p); ok = true; }
    else if (id === 'flash') ok = castFlash(p, dx, dy);
    else if (id === 'stop') ok = castTimeStop(p);
    else if (id === 'frost') ok = castFrost(p, dx, dy);
    else if (id === 'power') {
      if (ball.owner !== p) { showEvent('蓄力重炮需要持球', false); return false; }
      shootBall(p, 1, humanShotTargetY(p, k), 0.015, true);
      useSpecialCharge(p.team, def);
      state.stats.skillCasts++;
      p.flash = 0.32;
      padRumble(p.team === 0 ? 0 : 1, 0.35, 0.25, 120);
      return true;
    } else if (id === 'silence') ok = castSilence(p);
    else if (id === 'camo') {
      p.camoT = CAMO_TIME;
      p.flash = 0.25;
      spawnRing(p.x, p.y, 8, 42, 0.26, '#86efac', 3);
      showEvent('迷彩球衣 · 全员球衣同色！', true);
      ok = true;
    } else if (id === 'charm') ok = castCharm(p);
    else if (id === 'thunder') ok = castThunder(p);
    else if (id === 'vortex') ok = castVortex(p, ix, iy);
    else if (id === 'meteor') ok = castMeteor(p);
    else if (id === 'swap') ok = castSwap(p);
    else if (id === 'ram') ok = castRam(p, dx, dy);

    if (!ok) return false;
    useSpecialCharge(p.team, def);
    if (id === 'flash') state.specialGap[p.team] = FLASH_MIN_GAP;
    state.stats.skillCasts++;
    p.flash = Math.max(p.flash, 0.28);
    if (hasDir && Math.abs(dx) > 0.15) p.face = dx > 0 ? 1 : -1;
    padRumble(p.team === 0 ? 0 : 1, 0.35, 0.25, 120);
    return true;
  }

  // 滑铲命中持球对手：
  //  · 在防守方自己的禁区内放铲 = 犯规，判给被铲倒一方点球（进入点球射门流程）；
  //  · 禁区外是干净抢断：对手眩晕，滑铲者直接获得球权（滑铲只判定持球者，未持球球员不会被铲中）
  function slideHitPlayer(p, q) {
    p.slideHit = true;
    p.slideT = Math.min(p.slideT, 0.10);   // 铲到人马上收腿，不进入倒地后摇
    if (state.mode !== 'penalty' && state.phase === 'play' && inAttackingBox(q)) {
      // —— 禁区内犯规：被铲倒的持球者倒地，裁判判罚点球 ——
      q.stunT = stunDur(q, STUN_TIME);
      q.flash = 0.35;
      q.pickupCd = Math.max(q.pickupCd, q.stunT + 0.15);
      q.tackleCd = Math.max(q.tackleCd, 0.5);
      q.dashT = 0;
      q.downT = 0.8; q.downDur = 0.8;   // 被铲倒在禁区内
      spawnDirtBurst(q.x, q.y, 18);
      spawnRing(p.x, p.y, 8, 64, 0.32, '#facc15', 5);
      spawnRing(q.x, q.y, 10, 96, 0.34, '#fde047', 5);
      state.shake = Math.max(state.shake, 10);
      state.flash = Math.max(state.flash, 0.16);
      state.stats.penalties++;
      state.pendingPenalty = q.team;
      // 不直接跳到点球：先进入判罚衔接，裁判从中场跑向犯规地点、鸣哨指向点球点并展示「犯规，点球」
      state.phase = 'foul';
      state.phaseT = FOUL_REVIEW_TIME;
      state.charging = false; state.charge = 0;
      state.charging2 = false; state.charge2 = 0;
      foul.active = true;
      foul.t = 0; foul.whistleT = 0; foul.stage = 0;
      foul.x = q.x; foul.y = q.y;
      foul.spotX = penSpotX(q.team); foul.spotY = CY;
      foul.shooterTeam = q.team; foul.offender = p.i; foul.victim = q.i;
      foul.refTx = clamp(q.x + (q.x > CX ? 26 : -26), FIELD.x + 40, FR - 40);
      foul.refTy = clamp(q.y - 14, FIELD.y + 50, FB - 50);
      foul.refX = clamp(q.x + (q.x > CX ? -FOUL_REF_OFFSET : FOUL_REF_OFFSET), FIELD.x + 40, FR - 40);
      foul.refY = clamp(q.y + (q.y > CY ? -70 : 70), FIELD.y + 50, FB - 50);
      foul.face = foul.refTx >= foul.refX ? 1 : -1;
      ball.vx = 0; ball.vy = 0; ball.speed2 = 0;
      ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.parryT = 0; ball.powerStrike = false;
      showEvent('犯规！', true);
      return;
    }
    q.stunT = stunDur(q, STUN_TIME);
    q.flash = 0.35;
    q.camoT = 0;                 // 被铲中显形
    q.pickupCd = Math.max(q.pickupCd, q.stunT + 0.15);
    q.tackleCd = Math.max(q.tackleCd, 0.5);
    q.dashT = 0;   // 被铲断后冲刺状态结束
    spawnDirtBurst(q.x, q.y, 18);
    spawnRing(p.x, p.y, 8, 64, 0.32, '#facc15', 5);
    state.shake = Math.max(state.shake, 9);
    takeBall(p, false);
    state.stats.slideSteals++;
    spawnRing(q.x, q.y, 10, 88, 0.30, '#fde047', 4);
    if (p.team === 0 && state.mode !== 'versus') state.flash = Math.max(state.flash, 0.12);
    showEvent('滑铲抢断！', true);
  }

  // 技能相关逐帧推进：疾跑尾迹、滑铲位移与命中、狂暴冲撞位移与撞飞
  function updateSkills(dt) {
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (!p.active) continue;
      if (frozenByStop(p)) {
        // 时光停滞：被冻结的球员不再推进疾跑 / 滑铲 / 冲撞，原地定住
        p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0;
        if (p.dashT > 0) p.dashT = 0;
        if (p.ramT > 0) { p.ramT = 0; p.ramFx = 0; p.ramChain = 0; p.ramChainT = 0; p.ramMul = 1; }
        if (p.slideT > 0) { p.slideT = 0; p.slideHit = true; p.vx = 0; p.vy = 0; }
        continue;
      }
      // 冲撞连击衔接窗口计时：窗口结束即恢复下一次冲撞为完整距离
      if (p.ramT <= 0 && p.ramChainT > 0) {
        p.ramChainT -= dt;
        if (p.ramChainT <= 0) { p.ramChainT = 0; p.ramChain = 0; p.ramMul = 1; }
      }
      if (p.dashT > 0) {
        p.dashFx += dt;
        if (p.dashFx >= 0.022) { p.dashFx = 0; spawnDashTrail(p); }
      }
      if (p.ramT > 0) {
        p.ramT -= dt;
        p.ramFx += dt;
        if (p.ramFx >= 0.028) { p.ramFx = 0; spawnDashTrail(p); }
        p.vx = p.ramDirX * RAM_SPEED; p.vy = p.ramDirY * RAM_SPEED;
        const ox = p.x, oy = p.y;
        p.x += p.vx * dt; p.y += p.vy * dt;
        clampPlayer(p);
        collidePlayerWalls(p);
        if (Math.abs(p.x - ox) + Math.abs(p.y - oy) < RAM_SPEED * dt * 0.4) {
          // 撞上冰墙：冲撞提前结束
          p.ramT = 0;
          state.shake = Math.max(state.shake, 5);
          spawnRing(p.x, p.y, 6, 34, 0.2, '#f43f5e', 3);
        }
        for (let j = 0; j < TOTAL_PLAYERS; j++) {
          if (p.ramHitMask & (1 << j)) continue;
          const q = players[j];
          if (!q.active || q.team === p.team || q.isGK) continue;
          const dx = q.x - p.x, dy = q.y - p.y;
          const rr = RAM_R + PLAYER_R;
          if (dx * dx + dy * dy > rr * rr) continue;
          p.ramHitMask |= (1 << j);
          if (q.goldT > 0) continue;
          const hadBall = ball.owner === q;
          if (hadBall) forceDropBall(q, p.ramDirX, p.ramDirY, 300);
          const rst = stunDur(q, RAM_STUN);
          q.stunT = Math.max(q.stunT, rst);
          q.dashT = 0;
          if (q.slideT > 0) { q.slideT = 0; q.slideHit = true; }
          q.pickupCd = Math.max(q.pickupCd, rst + 0.1);
          q.vx = p.ramDirX * RAM_KNOCK; q.vy = p.ramDirY * RAM_KNOCK;
          q.flash = 0.36;
          spawnRing(q.x, q.y, 8, 56, 0.28, '#f43f5e', 5);
          state.shake = Math.max(state.shake, 8);
          showEvent(hadBall ? '狂暴冲撞 · 撞飞掉球！' : '狂暴冲撞 · 撞飞！', true);
        }
        if (p.ramT <= 0) {
          p.ramT = 0; p.vx = 0; p.vy = 0;
          // 冲撞结束后的短暂衔接窗口内再次释放视为「连续释放的第二次」
          if (p.ramChainT <= 0) p.ramChainT = RAM_CHAIN_WINDOW;
        }
        continue;   // 冲撞期间不处理滑铲
      }
      if (p.slideT > 0) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const dmp = Math.exp(-2.4 * dt);
        p.vx *= dmp; p.vy *= dmp;
        clampPlayer(p);
        collidePlayerWalls(p);
        p.slideT -= dt;
        p.slideFx += dt;
        if (p.slideFx >= 0.02) { p.slideFx = 0; spawnSlideDirt(p, 2); }
        if (!p.slideHit) {
          for (let k = 0; k < TOTAL_PLAYERS; k++) {
            const q = players[k];
            if (!q.active || q.team === p.team || q.isGK) continue;
            // 滑铲命中只判定持球者：未持球的球员即使站在滑铲路线上也不会被铲中 / 放倒
            if (ball.owner !== q) continue;
            if (q.stunT > 0 || q.downT > 0 || q.frozenT > 0) continue;
            if (q.goldT > 0) continue;                              // 金身：滑铲无效，滑过不命中
            if (q.camoT > 0 && !isHumanCtrlPlayer(p)) continue;     // 迷彩：AI 看不到，真人滑铲仍可命中
            const dx = q.x - p.x, dy = q.y - p.y;
            const rr = SLIDE_R + PLAYER_R;
            if (dx * dx + dy * dy > rr * rr) continue;
            slideHitPlayer(p, q);
            break;
          }
        }
        if (p.slideT <= 0 || p.slideHit) {
          if (p.slideT <= 0) p.slideT = 0;
          p.vx = 0; p.vy = 0;
          // 没铲到人：自己倒地进入短暂后摇（先检查是否因命中而提前收腿）
          if (!p.slideHit) {
            p.slideT = 0;
            p.downT = SLIDE_DOWN_TIME;
            p.downDur = SLIDE_DOWN_TIME;
            p.flash = 0.25;
            spawnDust(p.x, p.y, 8);
            state.shake = Math.max(state.shake, 2.5);
          }
        }
      }
    }
  }

  // 射门：powerStrike=true 为「蓄力重炮」——必定满蓄力、球速更高，场上球员与冰墙都无法阻挡，只有门将能扑救
  function shootBall(p, charge, targetY, errRad, powerStrike) {
    if (p.camoT > 0) p.camoT = 0;                 // 射门立刻现形
    const heavy = !!powerStrike;
    const ch = heavy ? 1 : charge;
    if (heavy) {
      p.ramT = 0;                                 // 重炮出脚会打断冲撞
      if (ball.owner === p) { /* 由本函数解除球权 */ }
    }
    const err = (heavy ? errRad * 0.3 : errRad) * (p.bAccT > 0 ? 0.3 : 1);   // 精准瞄射：散布 ×0.3
    const goalX = attackGoalX(p.team);
    const dx = goalX - ball.x, dy = targetY - ball.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const ang = (rng() - 0.5) * err;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const nx = dx / d, ny = dy / d;
    let sp = 600 + 420 * ch;
    if (state.mode === 'solo') {
      if (p.team === 0) sp *= (1 + 0.07 * state.upgrades[1]) * state.cfg.power0;
      else sp *= (0.9 + 0.04 * state.round) * state.cfg.power1;
    }
    const powerShot = heavy || ch >= POWER_CHARGE;
    if (heavy) sp = Math.max(sp, 1060) * 1.12;
    else if (powerShot) sp *= 1.08;
    if (p.bPowerT > 0) sp *= 1.22;   // 重炮强化：射门力量 +22%
    ball.owner = null;
    ball.passSafe = false;
    ball.vx = (nx * cos - ny * sin) * sp;
    ball.vy = (nx * sin + ny * cos) * sp;
    ball.lastTeam = p.team; ball.lastTouch = p; ball.isShot = true; ball.shotFresh = true;
    ball.power = ch; ball.powerT = powerShot ? 0.85 : 0; ball.parryT = 0; ball.fxAcc = 0;
    ball.mainPass = false;
    ball.powerHitMask = 0;
    ball.powerStrike = heavy;
    ball.homingT = 0;
    ball.trailHead = 0; ball.trailLen = 0;
    p.pickupCd = 0.36; p.flash = 0.25; p.kickT = 0.26;
    p.dashT = 0;   // 出脚后加速状态结束
    // 门将反应延迟：只有站立准备状态才会被这脚射门重新计时；已经倒地/飞身时不能立刻再扑
    // 注意：这里只记录「阅读球路所需的反应时间」，真正起跳要等球接近球门 / 进入有效扑救范围（见 gkConsiderDive）
    primeGkReaction(p);
    state.shake = Math.max(state.shake, powerShot ? 11 : ((state.mode === 'versus' || p.team === 0) ? 3 + 5 * ch : 2 + 2 * ch));
    state.zoomPunch = Math.max(state.zoomPunch, powerShot ? 0.055 : 0.012 + 0.018 * ch);
    spawnKick(ball.x, ball.y, powerShot ? 9 : 5);
    playFx(powerShot ? 'power' : 'shot');
    if (powerShot) {
      state.stats.powerShots++;
      state.flash = Math.max(state.flash, 0.26);
      spawnPowerShot(ball.x, ball.y, ball.vx, ball.vy, p.team);
      if (heavy) showEvent('蓄力重炮轰门！', true);
      else if (p.team === 0) showEvent('重炮轰门！', true);
    }
  }

  function passBall(p, tx, ty, errRad, receiver = -1) {
    ball.passTo = receiver;
    // 迷彩球衣：传球不会解除迷彩（只有射门 / 被抢断才现形），否则全队同色迷彩会因一次传球而失效
    const dx = tx - ball.x, dy = ty - ball.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const ang = (rng() - 0.5) * errRad;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const nx = dx / d, ny = dy / d;
    let sp = clamp((d + 70) * 1.5, 480, 980);
    if (state.mode === 'solo' && p.team === 0) sp *= 1 + 0.05 * state.upgrades[2];
    ball.owner = null;
    ball.vx = (nx * cos - ny * sin) * sp;
    ball.vy = (nx * sin + ny * cos) * sp;
    ball.lastTeam = p.team; ball.lastTouch = p; ball.isShot = false; ball.shotFresh = false;
    ball.powerT = 0; ball.parryT = 0; ball.homingT = 0; ball.powerStrike = false; ball.trailLen = 0; ball.trailHead = 0;
    ball.mainPass = isMainPlayer(p);
    ball.passSafe = p.bPassT > 0;   // 稳健传球：飞行途中对手无法拦截
    p.pickupCd = 0.30; p.flash = 0.2; p.kickT = 0.18;
    p.dashT = 0;
    spawnKick(ball.x, ball.y, 3);
    playFx('pass');
  }

  function canReceive(p) {
    return p.active && !frozenByStop(p) && p.stunT <= 0 && p.downT <= 0 &&
      p.frozenT <= 0 && p.slideT <= 0 && p.ramT <= 0 && (!p.isGK || p.diveState === 0);
  }

  // 防守球员到传球线段（含接球点）的距离越短，截断风险越高。稳健传球仍按原增益免拦截。
  function passRisk(p, tx, ty) {
    if (p.bPassT > 0) return 0;
    const dx = tx - ball.x, dy = ty - ball.y;
    const len2 = dx * dx + dy * dy || 1;
    let gap = 72;
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const o = players[i];
      if (o.team === p.team || !canReceive(o)) continue;
      const x = o.x - ball.x, y = o.y - ball.y;
      const t = clamp((x * dx + y * dy) / len2, 0, 1);
      gap = Math.min(gap, Math.hypot(x - dx * t, y - dy * t));
    }
    return 1 - gap / 72;
  }

  function doPass(p, aimX, aimY, aimed) {
    if (ball.owner !== p) return false;
    const lv = state.mode === 'solo' && p.team === 0 ? state.upgrades[2] : 0;
    const dir = attackDir(p.team);
    let best = -1, bestScore = -GM, tx = 0, ty = 0;
    for (let k = 0; k < TOTAL_PLAYERS; k++) {
      const q = players[k];
      if (q.team !== p.team || q === p || !canReceive(q)) continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 48) continue;
      const dot = (dx * aimX + dy * aimY) / d;
      if (q.isGK && dot < 0.45) continue;
      // 短传少给提前量，长传瞄向队友跑动前方。明确输入方向时优先按指向选人。
      const lead = Math.min(d / 650, 0.32 + 0.035 * lv);
      const x = clamp(q.x + q.vx * lead, FIELD.x + 26, FR - 26);
      const y = clamp(q.y + q.vy * lead, FIELD.y + 26, FB - 26);
      const score = dot * (aimed ? 3.6 : 2.1) - d / 620 + dx * dir / 1700 -
        passRisk(p, x, y) * (aimed ? 0.65 : 1.25) - (q.isGK ? 0.55 : 0);
      if (score > bestScore) { bestScore = score; best = q.i; tx = x; ty = y; }
    }
    if (best < 0) return false;
    passBall(p, tx, ty, 0.035 - 0.005 * lv, best);
    return true;
  }

  // 无球时按传球键：切换到离球最近的队友（4 名场上球员里轮换）；时光停滞期间禁止切换
  function switchPlayer(team) {
    if (state.stopT > 0) return;
    const start = team * TEAM_N;
    const cp = team === 0 ? state.controlIdx : state.controlIdx2;
    let first = -1, firstD = GM, second = -1, secondD = GM;
    for (let k = 0; k < 4; k++) {
      const q = players[start + k];
      const dx = ball.x - q.x, dy = ball.y - q.y;
      const d = dx * dx + dy * dy;
      if (d < firstD) { second = first; secondD = firstD; first = q.i; firstD = d; }
      else if (d < secondD) { second = q.i; secondD = d; }
    }
    let next = first;
    if (first === cp) next = second;
    if (next < 0 || next === cp) return;
    transferCharmMain(team, cp, next);
    if (team === 0) {
      state.controlIdx = next;
      state.charging = false; state.charge = 0;
    } else {
      state.controlIdx2 = next;
      state.charging2 = false; state.charge2 = 0;
    }
    players[next].flash = 0.45;
  }

  function updateHumanControl(dt, team, k, isP2) {
    const ctrl = team === 0 ? state.controlIdx : state.controlIdx2;
    const p = players[ctrl];
    let charging = isP2 ? state.charging2 : state.charging;
    let charge = isP2 ? state.charge2 : state.charge;
    const tap = isP2 ? edge.shootTap2 : edge.shootTap;
    const passPrev = isP2 ? edge.passPrev2 : edge.passPrev;
    const skillPrev = isP2 ? edge.skillPrev2 : edge.skillPrev;
    const specialPrev = isP2 ? edge.specialPrev2 : edge.specialPrev;
    const charmed = p.charmT > 0;   // 魅惑：方向输入全部颠倒

    // 对方门将持球期间：进攻方交给 AI 自动退防，按键不生效
    const gkH = gkHolder();
    if (gkH && gkH.team !== team) {
      if (isP2) {
        state.charging2 = false; state.charge2 = 0;
        edge.passPrev2 = k.pass; edge.shootTap2 = false; edge.skillPrev2 = k.skill; edge.specialPrev2 = k.special;
      } else {
        state.charging = false; state.charge = 0;
        edge.passPrev = k.pass; edge.shootTap = false; edge.skillPrev = k.skill; edge.specialPrev = k.special;
      }
      return;
    }

    // 眩晕（被滑铲铲中）/ 倒地后摇（滑铲没铲到）/ 冰冻 / 滑铲或冲撞进行中：完全无法操作
    // 冲撞中：只放行独特技能键（狂暴冲撞可再次按下直接衔接下一次，不吞键），其余输入照常屏蔽
    if (p.ramT > 0 && !(p.stunT > 0 || p.downT > 0 || p.frozenT > 0 || p.slideT > 0)) {
      if (state.skillMode && k.special && !specialPrev) trySkill(p, k, 'special');
      charging = false; charge = 0;
      if (isP2) {
        state.charging2 = false; state.charge2 = 0;
        edge.passPrev2 = k.pass; edge.shootTap2 = false; edge.skillPrev2 = k.skill; edge.specialPrev2 = k.special;
      } else {
        state.charging = false; state.charge = 0;
        edge.passPrev = k.pass; edge.shootTap = false; edge.skillPrev = k.skill; edge.specialPrev = k.special;
      }
      return;
    }
    if (p.stunT > 0 || p.downT > 0 || p.frozenT > 0 || p.slideT > 0 || p.ramT > 0) {
      charging = false; charge = 0;
      if (p.stunT > 0 || p.downT > 0) {
        const kd = Math.min(1, 12 * dt);
        p.vx -= p.vx * kd; p.vy -= p.vy * kd;
        p.x += p.vx * dt; p.y += p.vy * dt;
        clampPlayer(p);
      } else if (p.frozenT > 0) {
        const kd = Math.min(1, 16 * dt);
        p.vx -= p.vx * kd; p.vy -= p.vy * kd;
      }
      if (isP2) {
        state.charging2 = false; state.charge2 = 0;
        edge.passPrev2 = k.pass; edge.shootTap2 = false; edge.skillPrev2 = k.skill; edge.specialPrev2 = k.special;
      } else {
        state.charging = false; state.charge = 0;
        edge.passPrev = k.pass; edge.shootTap = false; edge.skillPrev = k.skill; edge.specialPrev = k.special;
      }
      return;
    }

    // —— 基本技能键：持球疾跑 / 无球滑铲（普通模式与技能模式都可用）——
    if (k.skill && !skillPrev) {
      trySkill(p, k, 'basic');
      if (p.slideT > 0 || p.ramT > 0) {
        charging = false; charge = 0;
        if (isP2) {
          state.charging2 = false; state.charge2 = 0;
          edge.passPrev2 = k.pass; edge.shootTap2 = false; edge.skillPrev2 = k.skill; edge.specialPrev2 = k.special;
        } else {
          state.charging = false; state.charge = 0;
          edge.passPrev = k.pass; edge.shootTap = false; edge.skillPrev = k.skill; edge.specialPrev = k.special;
        }
        return;
      }
    }
    // —— 独特技能键：技能模式下只有主控球员可以释放 ——
    if (state.skillMode && k.special && !specialPrev) {
      trySkill(p, k, 'special');
      if (p.slideT > 0 || p.ramT > 0) {
        charging = false; charge = 0;
        if (isP2) {
          state.charging2 = false; state.charge2 = 0;
          edge.passPrev2 = k.pass; edge.shootTap2 = false; edge.skillPrev2 = k.skill; edge.specialPrev2 = k.special;
        } else {
          state.charging = false; state.charge = 0;
          edge.passPrev = k.pass; edge.shootTap = false; edge.skillPrev = k.skill; edge.specialPrev = k.special;
        }
        return;
      }
    }

    // —— 蓄力射门 / 传球（被沉默时都不能用）——
    const solo0 = state.mode === 'solo' && team === 0;
    const muted = p.silenceT > 0;
    if (muted) {
      charging = false; charge = 0;
    } else if (ball.owner === p) {
      if (k.shoot) {
        charging = true;
        const chargeBoost = p.bFrenzyT > 0 ? 1.8 : 1;   // 狂攻节奏：蓄力速度 +80%
        charge = Math.min(1, charge + dt * chargeBoost / (solo0 ? CHARGE_TIME * (1 - 0.08 * state.upgrades[3]) : CHARGE_TIME));
      } else if (charging || tap) {
        const c = charging ? charge : 0;
        charging = false; charge = 0;
        const err = solo0 ? (0.085 - 0.012 * state.upgrades[1]) * (1 - 0.22 * state.upgrades[3]) : 0.085;
        shootBall(p, Math.max(0.28, c), humanShotTargetY(p, k), err);
      }
    } else {
      charging = false; charge = 0;
    }

    // —— 传球 / 切换 ——
    if (!muted && k.pass && !passPrev) {
      if (ball.owner === p) {
        let ax = inputX(k), ay = inputY(k);
        if (charmed) { ax = -ax; ay = -ay; }
        const aimed = ax !== 0 || ay !== 0;
        if (!aimed) { ax = p.dirX; ay = p.dirY; }
        const len = Math.sqrt(ax * ax + ay * ay) || 1;
        charging = false; charge = 0;
        doPass(p, ax / len, ay / len, aimed);
      } else if (state.stopT > 0) {
        showEvent('时光停滞中无法切换主控球员', false);
      } else {
        switchPlayer(team);
      }
    }

    // —— 移动（持球加速冲刺时速度 ×DASH_MUL；减速 / 金身会乘上对应倍率）——
    const dashing = p.dashT > 0;
    const base = HUMAN_SPEED * (solo0 ? 1 + 0.05 * state.upgrades[0] : 1) * (dashing ? DASH_MUL : 1) * speedMulOf(p);
    const sp = ball.owner === p ? base * 0.94 : base;
    let ix = inputX(k), iy = inputY(k);
    if (charmed) { ix = -ix; iy = -iy; }   // 魅惑：方向颠倒
    if (ix === 0 && iy === 0 && dashing) { ix = p.dashDirX; iy = p.dashDirY; }   // 加速时即使不按方向也沿冲刺方向冲出去
    if (ix !== 0 || iy !== 0) {
      // 摇杆模拟量：只有摇杆推杆不足满幅时按 55%~100% 缩放速度（键盘、十字键、疾跑均为满速）
      const ana = dashing ? 1 : k.mag;
      const inv = (sp * ana) / Math.sqrt(ix * ix + iy * iy);
      p.dvx = ix * inv; p.dvy = iy * inv;
      const l2 = Math.sqrt(p.dvx * p.dvx + p.dvy * p.dvy) || 1;
      p.dirX = p.dvx / l2; p.dirY = p.dvy / l2;
      if (Math.abs(p.dirX) > 0.15) p.face = p.dirX > 0 ? 1 : -1;
    } else {
      p.dvx = 0; p.dvy = 0;
    }
    const kk = Math.min(1, 13 * dt);
    p.vx += (p.dvx - p.vx) * kk;
    p.vy += (p.dvy - p.vy) * kk;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    clampPlayer(p);

    if (isP2) {
      state.charging2 = charging; state.charge2 = charge;
      edge.passPrev2 = k.pass; edge.shootTap2 = false; edge.skillPrev2 = k.skill; edge.specialPrev2 = k.special;
    } else {
      state.charging = charging; state.charge = charge;
      edge.passPrev = k.pass; edge.shootTap = false; edge.skillPrev = k.skill; edge.specialPrev = k.special;
    }
  }

  // ======================================================================
  // 五、AI（分角色：后卫盯人防守、中场串联、前锋跑位；两队共用同一套函数）
  // ======================================================================
  function steerTo(p, tx, ty, maxSpeed, dt, accel) {
    let dx = tx - p.x, dy = ty - p.y;
    if (p.charmT > 0) { dx = -dx; dy = -dy; }   // 魅惑：AI 方向同样颠倒（目标点反着跑）
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 3) {
      const inv = maxSpeed / d;
      const k = Math.min(1, (accel || 9) * dt);
      p.vx += (dx * inv - p.vx) * k;
      p.vy += (dy * inv - p.vy) * k;
      p.dirX = dx / d; p.dirY = dy / d;
      if (Math.abs(p.dirX) > 0.15) p.face = p.dirX > 0 ? 1 : -1;
    } else {
      const k = Math.min(1, 10 * dt);
      p.vx -= p.vx * k;
      p.vy -= p.vy * k;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    clampPlayer(p);
  }

  function aiFieldSpeed(p) {
    const roleMul = p.role === 'FW' ? 1.03 : p.role === 'MF' ? 1.0 : 0.96;
    const slow = speedMulOf(p);
    const cloneMul = p.isClone ? CLONE_SPEED_MUL : 1;   // 幻影分身：移动速度提高
    if (state.mode === 'versus' || state.mode === 'penalty') return MATE_SPEED * roleMul * slow * cloneMul;
    if (p.team === 0) return MATE_SPEED * roleMul * (1 + 0.03 * state.upgrades[0]) * slow * cloneMul;
    return HUMAN_SPEED * 0.975 * roleMul * state.cfg.aiSpeed * slow * cloneMul;
  }

  // 队友刚把球传出（飞行中的传球）：幻影分身会主动提前接应，对传球响应更灵敏
  function isTeammatePassInFlight(p) {
    return ball.owner === null && !ball.isShot && ball.lastTeam === p.team &&
      (ball.passTo < 0 || ball.passTo === p.i) &&
      !!ball.lastTouch && ball.lastTouch.team === p.team && ball.lastTouch !== p;
  }

  // 选择离球最近、且适合当前区域的 AI 球员去抢球（真人操控的球员由真人自己决定）
  function chaserOf(team, camouflagedOpponent) {
    const humanIdx = team === 0 ? state.controlIdx : (state.mode === 'versus' ? state.controlIdx2 : -1);
    const ownX = ownGoalX(team), dir = attackDir(team);
    const ballDepth = (ball.x - ownX) * dir;
    let best = -1, bestScore = GM;
    for (let k = 0; k < TOTAL_PLAYERS; k++) {
      const q = players[k];
      if (!q.active || q.team !== team || q.isGK) continue;
      if (q.i === humanIdx || (camouflagedOpponent && !isMainPlayer(q))) continue;
      if (q.stunT > 0 || q.downT > 0 || q.slideT > 0 || q.frozenT > 0) continue;   // 眩晕 / 倒地 / 冰冻的队友不参与抢球
      let sc = Math.sqrt((ball.x - q.x) * (ball.x - q.x) + (ball.y - q.y) * (ball.y - q.y));
      if (q.role === 'DF') sc += ballDepth < 300 ? -70 : 85;
      else if (q.role === 'FW') sc += ballDepth > 340 ? -60 : 55;
      else sc -= 8;
      if (q.isClone && isTeammatePassInFlight(q)) sc -= 45;   // 幻影对队友传球的接应优先级更高
      if (sc < bestScore) { bestScore = sc; best = q.i; }
    }
    return best;
  }

  // 防守盯人分配：两名后卫优先盯对方前锋/中场，中场盯剩下的危险人物
  function assignMarks(team) {
    const ownStart = team * TEAM_N, oppStart = (1 - team) * TEAM_N, ownX = ownGoalX(team);
    let taken = 0;
    for (let slot = 0; slot < 3; slot++) {
      const p = players[ownStart + slot];
      let best = -1, bestScore = GM;
      for (let k = 0; k < 4; k++) {
        if (taken & (1 << k)) continue;
        const o = players[oppStart + k];
        if (o.camoT > 0) continue;   // 迷彩隐身：不盯防
        const distPO = Math.sqrt((o.x - p.x) * (o.x - p.x) + (o.y - p.y) * (o.y - p.y));
        const distGoal = Math.abs(o.x - ownX);
        let sc = distPO * 0.55 + distGoal * 0.45;
        if (o.role === 'FW') sc -= 70; else if (o.role === 'MF') sc -= 25;
        if (p.role === 'MF' && o.role === 'MF') sc -= 60;
        if (sc < bestScore) { bestScore = sc; best = k; }
      }
      if (best >= 0) { p.markIdx = oppStart + best; taken |= (1 << best); }
      else p.markIdx = -1;
    }
  }

  function chaseBall(p, dt) {
    // 幻影分身接应队友传球：更早预判落点、启动更快（响应更灵敏）
    const recv = p.isClone && isTeammatePassInFlight(p);
    let lead = recv ? CLONE_PASS_LEAD : (p.isClone ? 0.12 : 0.10);
    if (ball.passTo === p.i) {
      // 向跑动前方的传球线靠拢，再沿线迎球，避免追向球的旧位置而错过横传。
      const projection = (p.x - ball.x) * ball.vx + (p.y - ball.y) * ball.vy;
      lead = clamp(projection / (ball.vx * ball.vx + ball.vy * ball.vy || 1) - 0.12, 0, 0.75);
    }
    let tx = ball.x + ball.vx * lead;
    let ty = ball.y + ball.vy * lead;
    if (ball.owner && ball.owner.team !== p.team) {
      const gx = ownGoalX(p.team);
      tx += clamp((gx - tx) * 0.05, -8, 8);
      ty += clamp((CY - ty) * 0.05, -8, 8);
    }
    tx = clamp(tx, FIELD.x + 10, FR - 10);
    ty = clamp(ty, FIELD.y + 10, FB - 10);
    steerTo(p, tx, ty, aiFieldSpeed(p) * (recv ? 1.10 : 1.02), dt);
  }

  // 前锋无球跑位：在进攻三区里挑一个离防守球员最远、又能直接威胁球门的位置
  function chooseFwRun(p) {
    const dir = attackDir(p.team), gx = attackGoalX(p.team);
    const biasY = ball.y < CY ? CY + 86 : CY - 86;   // 远端包抄
    let bestX = p.tx, bestY = p.ty, bestScore = -GM;
    for (let ix = 0; ix < 4; ix++) {
      const x = clamp(gx - dir * (86 + ix * 88), FIELD.x + 70, FR - 70);
      for (let iy = -2; iy <= 2; iy++) {
        const y = CY + iy * 112;
        if (y < FIELD.y + 55 || y > FB - 55) continue;
        let minOpp = 320;
        for (let k = 0; k < 4; k++) {
          const o = players[(1 - p.team) * TEAM_N + k];
          const d = Math.sqrt((o.x - x) * (o.x - x) + (o.y - y) * (o.y - y));
          if (d < minOpp) minOpp = d;
        }
        let minMate = 320;
        for (let k = 0; k < 4; k++) {
          if (k === p.slot) continue;
          const m = players[p.team * TEAM_N + k];
          const d = Math.sqrt((m.x - x) * (m.x - x) + (m.y - y) * (m.y - y));
          if (d < minMate) minMate = d;
        }
        let sc = minOpp * 1.15 + Math.min(minMate, 150) * 0.35 - Math.abs(y - biasY) * 0.22 - Math.abs(y - p.y) * 0.08;
        sc += (x - p.x) * dir * 0.12;
        if (Math.sqrt((x - ball.x) * (x - ball.x) + (y - ball.y) * (y - ball.y)) < 110) sc -= 130;
        if (sc > bestScore) { bestScore = sc; bestX = x; bestY = y; }
      }
    }
    p.tx = bestX; p.ty = bestY;
  }

  // 主控推进时中场斜插，回撤时就近接应；前锋随推进拉开纵深，走边时包抄远端。
  function chooseSupportRun(p, carrier) {
    const dir = attackDir(p.team), gx = attackGoalX(p.team);
    const fw = p.role === 'FW';
    const ahead = carrier.x + carrier.dvx * 0.38;
    const wing = carrier.y + carrier.dvy * 0.38;
    const run = fw ? 285 : (carrier.dvx * dir > 0 ? 90 : -70);
    const depth = Math.max(fw ? 98 : 220, (gx - ahead) * dir - run);
    const tx = clamp(gx - dir * depth, FIELD.x + 65, FR - 65);
    const side = Math.abs(wing - CY) > 65 ? (wing < CY ? 1 : -1) : (p.y < CY ? -1 : 1);
    const centerY = fw ? CY : wing;
    let bestScore = -GM;
    for (const offset of [130, -130, 220, -220]) {
      const ty = clamp(centerY + side * offset, FIELD.y + 55, FB - 55);
      const spacing = Math.hypot(tx - carrier.x, ty - carrier.y);
      let score = -passRisk(carrier, tx, ty) * 220 - Math.abs(ty - p.y) * 0.12;
      if (offset > 0) score += 70;
      if (Math.abs(offset) === 130) score += 40;
      if (spacing < 105) score -= 240;
      for (const mate of players) {
        if (!mate.active || mate === p || mate === carrier || mate.team !== p.team) continue;
        if (Math.hypot(tx - mate.x, ty - mate.y) < 100) score -= 140;
      }
      if (score > bestScore) { bestScore = score; p.tx = tx; p.ty = ty; }
    }
  }

  // 本方控球时的无球跑位（按角色分工）
  function attackSupport(p, dt) {
    const dir = attackDir(p.team), gx = attackGoalX(p.team);
    const sp = aiFieldSpeed(p);
    if (ball.owner && isHumanCtrlPlayer(ball.owner) && (p.role === 'FW' || p.role === 'MF')) {
      if (p.aiT <= 0) { chooseSupportRun(p, ball.owner); p.aiT = 0.18; }
      steerTo(p, p.tx, p.ty, sp, dt);
    } else if (p.role === 'FW') {
      if (p.aiT <= 0) { chooseFwRun(p); p.aiT = 0.30 + 0.04 * p.slot; }
      steerTo(p, p.tx, p.ty, sp * 1.04, dt);
    } else if (p.role === 'MF') {
      if (Math.abs(gx - ball.x) < 330) {
        p.tx = clamp(gx - dir * 255, FIELD.x + 90, FR - 90);
        p.ty = CY + (ball.y < CY ? 100 : -100);
      } else {
        p.tx = clamp(ball.x - dir * 145, FIELD.x + 230, FR - 330);
        p.ty = CY + clamp((ball.y - CY) * 0.5, -160, 160);
      }
      if (ball.owner && Math.sqrt((p.tx - ball.owner.x) * (p.tx - ball.owner.x) + (p.ty - ball.owner.y) * (p.ty - ball.owner.y)) < 86) {
        p.ty += p.ty >= ball.owner.y ? 96 : -96;
      }
      p.ty = clamp(p.ty, FIELD.y + 50, FB - 50);
      steerTo(p, p.tx, p.ty, sp * 0.98, dt);
    } else {
      let tx = ball.x - dir * 290;
      tx = dir > 0 ? clamp(tx, FIELD.x + 180, CX + 80) : clamp(tx, CX - 80, FR - 180);
      let ty = p.homeY + (ball.y - CY) * 0.32;
      if (ball.owner && Math.sqrt((tx - ball.owner.x) * (tx - ball.owner.x) + (ty - ball.owner.y) * (ty - ball.owner.y)) < 100) {
        ty += p.homeY < CY ? -90 : 90;
      }
      p.tx = tx; p.ty = clamp(ty, FIELD.y + 48, FB - 48);
      steerTo(p, p.tx, p.ty, sp * 0.95, dt);
    }
  }

  // 对方控球 / 球权未定时按角色防守：后卫盯人 + 补位，中场保护中路，前锋高位逼抢或留作反击点
  function defendRole(p, dt) {
    p.aiT = 0;
    const dir = attackDir(p.team), ownX = ownGoalX(p.team);
    const ballDepth = (ball.x - ownX) * dir;
    const sp = aiFieldSpeed(p);
    if (p.role === 'DF') {
      const mark = p.markIdx >= 0 ? players[p.markIdx] : null;
      let tx, ty;
      if (mark) {
        tx = mark.x - dir * 64;
        ty = mark.y + clamp((CY - mark.y) * 0.12, -28, 28);
        tx = dir > 0 ? Math.min(tx, ball.x - 36) : Math.max(tx, ball.x + 36);
      } else {
        tx = ball.x - dir * 190;
        ty = p.homeY + (ball.y - CY) * 0.22;
      }
      if (ballDepth < 280) { tx = ball.x - dir * 28; ty = ball.y + (p.y >= CY ? 14 : -14); }
      if (dir > 0) tx = clamp(tx, FIELD.x + 85, CX - 28); else tx = clamp(tx, CX + 28, FR - 85);
      p.tx = tx; p.ty = clamp(ty, FIELD.y + 42, FB - 42);
      steerTo(p, p.tx, p.ty, sp * 0.93, dt);
    } else if (p.role === 'MF') {
      const mark = p.markIdx >= 0 ? players[p.markIdx] : null;
      let tx, ty;
      if (mark) {
        tx = mark.x - dir * 58;
        ty = mark.y * 0.75 + CY * 0.25;
        tx = dir > 0 ? Math.min(tx, ball.x - 55) : Math.max(tx, ball.x + 55);
      } else {
        tx = ball.x - dir * 165;
        ty = CY + (ball.y - CY) * 0.42;
      }
      if (dir > 0) tx = clamp(tx, FIELD.x + 175, CX + 70); else tx = clamp(tx, CX - 70, FR - 175);
      p.tx = tx; p.ty = clamp(ty, FIELD.y + 50, FB - 50);
      steerTo(p, p.tx, p.ty, sp * 0.95, dt);
    } else {
      if (ballDepth > 310) {
        p.tx = clamp(ball.x - dir * 16, FIELD.x + 30, FR - 30);
        p.ty = clamp(ball.y + (ball.y < CY ? 24 : -24), FIELD.y + 30, FB - 30);
        steerTo(p, p.tx, p.ty, sp, dt);
      } else {
        p.tx = clamp(CX + dir * 80 + (ball.x - CX) * 0.22, FIELD.x + 60, FR - 60);
        p.ty = clamp(CY + (p.homeY - CY) + (ball.y - CY) * 0.18, FIELD.y + 60, FB - 60);
        steerTo(p, p.tx, p.ty, sp * 0.9, dt);
      }
    }
  }

  function defendPosition(p, dt) { defendRole(p, dt); }
  function supportPosition(p, dt) { attackSupport(p, dt); }

  // AI 传球兼顾推进、传球线路、接球空间和真人前插。
  function aiPass(p) {
    const dir = attackDir(p.team);
    let best = -1, bestScore = -GM;
    for (let k = 0; k < TOTAL_PLAYERS; k++) {
      const q = players[k];
      if (q.team !== p.team || q === p || !canReceive(q)) continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      if (d < 48) continue;
      let space = 300;
      for (let j = 0; j < TOTAL_PLAYERS; j++) {
        const o = players[j];
        if (!o.active || o.team === p.team || o.isGK) continue;
        const ox = o.x - q.x, oy = o.y - q.y;
        const dd = Math.sqrt(ox * ox + oy * oy);
        if (dd < space) space = dd;
      }
      const progress = (q.x - p.x) * dir;
      let score = progress * 0.85 + space * 1.15 - d * 0.38 - passRisk(p, q.x, q.y) * 240;
      if (isHumanCtrlPlayer(q) && q.dvx * dir > 0) score += 70;
      if (q.role === 'FW') score += 40;
      if (score > bestScore) { bestScore = score; best = q.i; }
    }
    if (best < 0) return -1;
    const q = players[best];
    const lead = 0.16 + 0.07 * state.cfg.aiPass;
    const tx = clamp(q.x + q.vx * lead, FIELD.x + 26, FR - 26);
    const ty = clamp(q.y + q.vy * lead, FIELD.y + 26, FB - 26);
    const err = 0.03 + (1 - state.cfg.aiPass) * 0.1;
    passBall(p, tx, ty, err, best);
    p.passCd = 0.8;
    return best;
  }

  function aiShoot(p, volley) {
    const cfg = state.cfg;
    const gk = players[(1 - p.team) * TEAM_N + 4];
    const gx = attackGoalX(p.team);
    let targetY;
    const off = gk.y - CY;
    if (rng() < 0.16) targetY = CY + (rng() - 0.5) * 46;
    else if (Math.abs(off) > 14) targetY = off > 0 ? GOAL_TOP + 24 : GOAL_BOT - 24;
    else targetY = rng() < 0.5 ? GOAL_TOP + 26 : GOAL_BOT - 26;
    const dGoal = Math.sqrt((gx - p.x) * (gx - p.x) + (targetY - p.y) * (targetY - p.y));
    const charge = clamp(0.46 + dGoal / 580, 0.46, 1);
    const err = (0.12 - 0.018 * Math.max(0, state.round)) * cfg.shotErrMul;
    if (p.isClone) {
      // 只有首次接到主控传球的那一脚是重炮，抢断或捡球后仍按普通 AI 决策。
      if (volley) { shootBall(p, 1, targetY, err * 0.4, true); return; }
      shootBall(p, charge * 0.75, targetY, err * 1.2);
      return;
    }
    shootBall(p, charge, targetY, err);
  }

  // AI 持球人：带球推进 → 绕过堵路的防守人 → 受压分球 → 进入射程打远离门将的一侧
  function aiCarrier(p, dt) {
    const cfg = state.cfg;
    const dir = attackDir(p.team);
    const goalX = attackGoalX(p.team);
    let near = null, nearD2 = GM;
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const q = players[i];
      if (!q.active || q.team === p.team || q.isGK) continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      const dd = dx * dx + dy * dy;
      if (dd < nearD2) { nearD2 = dd; near = q; }
    }
    const nearD = Math.sqrt(nearD2);
    const dGoal = Math.sqrt((goalX - p.x) * (goalX - p.x) + (CY - p.y) * (CY - p.y));
    const ahead = !!near && (near.x - p.x) * dir > -10;   // 最近防守人是否挡在通往球门的前方
    const muted = p.silenceT > 0;   // 被沉默：不能射门 / 传球，只能带球
    p.decideT -= dt;

    let shootRange = 330 + cfg.aiShoot * 160;
    if (p.role === 'FW') shootRange += 70; else if (p.role === 'MF') shootRange += 30; else shootRange -= 40;
    const inRange = dGoal < shootRange && Math.abs(p.y - CY) < GOAL_HALF + 96 && (p.role !== 'DF' || dGoal < 250);
    // 进入射程且已调整好，或被人堵在射程内，就果断起脚
    if (!muted && inRange && (p.decideT <= 0.42 || (ahead && nearD < 46 && dGoal < shootRange * 0.86))) {
      aiShoot(p);
      return;
    }
    // 前方有人堵路就分球；身后有人追则继续带球推进
    const pressR = ahead ? (p.role === 'DF' ? 84 : p.role === 'MF' ? 66 : 52) : 24;
    if (!muted && near && nearD < pressR && p.passCd <= 0) {
      const recv = aiPass(p);
      if (recv >= 0) { p.decideT = 0.14; return; }
    }
    // 边路接近底线时传中 / 回做，而不是一头扎进广告牌
    if (!muted && Math.abs(goalX - p.x) < 150 && Math.abs(p.y - CY) > GOAL_HALF - 22 && p.passCd <= 0) {
      const recv = aiPass(p);
      if (recv >= 0) { p.decideT = 0.12; return; }
    }
    let tx = goalX - dir * 44;
    let ty = CY + p.lane * 0.55;
    if (near && nearD < 170) {
      // 绕过防守人：朝远离对手的一侧、略带向前地方向带球
      let away = p.y >= near.y ? 1 : -1;
      let ny = p.y + away * 124;
      if (ny < FIELD.y + 56 || ny > FB - 56) { away = -away; ny = p.y + away * 124; }
      tx = p.x + dir * 120;
      ty = ny;
    }
    ty = clamp(ty, FIELD.y + 44, FB - 44);
    steerTo(p, tx, ty, aiFieldSpeed(p) * 0.96, dt);
  }

  // ---- 门将扑救状态机：站立准备(0) → 反应延迟 reactT → 飞身(diveState=1) → 倒地后摇(diveState=2) → 起身 ----
  function startGkDive(p, dir, targetY, dur, downDur) {
    p.diveState = 1;
    p.diveT = 0;
    p.diveDur = dur || 0.30;
    p.diveDir = dir;
    p.diveStartX = p.x; p.diveStartY = p.y;
    // 点球大战门将沿门线横扑（不前移）：起身后仍站在门线上，猜对方向时贴地死角也能封住
    p.diveEndX = p.x + (state.mode === 'penalty' ? 0 : attackDir(p.team) * 8);
    p.diveEndY = clamp(targetY, GOAL_TOP - 4, GOAL_BOT + 4);
    p.downDur = downDur || (0.58 + 0.16 * rng());
    p.vx = 0; p.vy = 0; p.reactT = 0; p.gkDecided = true;
    spawnKick(p.x, p.y + 4, 5);
  }

  function updateGkDive(p, dt) {
    if (p.diveState === 1) {
      p.diveT += dt;
      const t = clamp(p.diveT / p.diveDur, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      p.x = p.diveStartX + (p.diveEndX - p.diveStartX) * e;
      p.y = p.diveStartY + (p.diveEndY - p.diveStartY) * e;
      p.dirX = 0; p.dirY = p.diveDir; p.face = attackDir(p.team);
      if (t >= 1) {
        p.diveState = 2;
        p.downT = p.downDur;
        p.x = p.diveEndX; p.y = p.diveEndY;
        spawnKick(p.x, p.y, 3);
      }
      return;
    }
    if (p.diveState === 2) {
      p.downT -= dt;
      if (p.downT <= 0) { p.diveState = 0; p.downT = 0; p.reactT = 0.06; p.gkDecided = false; }
    }
  }

  // 扑救时机判断（每帧调用，直到做出决定）：
  //   1) 射门刚出脚时只进入反应延迟（reactT，见 shootBall），绝不立刻起跳；
  //   2) 之后盯球回位，只有当球接近球门（到门线的剩余飞行时间 ≤ GK_DIVE_LEAD）或球进入有效扑救范围（距门将 ≤ GK_ENGAGE_R，且起跳后球才到）
  //      才根据球路 / 速度估算落点并做出「飞身扑 / 站位封堵」的判断；剩余时间按空气阻力指数衰减精确换算，
  //      保证球到门时门将仍处于飞身伸展状态（不会因为提前起跳、球未到就倒地而把远射全部漏掉）；
  //   3) 有限视野猜落点：误差随门将能力变化，猜错方向时打中路 / 反角即可进球。
  function gkConsiderDive(p) {
    if (p.diveState !== 0 || p.gkDecided) return false;
    const ownX = ownGoalX(p.team), inward = attackDir(p.team);
    if (!(ball.owner === null && ball.isShot && ball.vx * inward < -60)) return false;
    const vIn = -(ball.vx * inward);          // 球朝本方球门的来速
    const rem = (ball.x - ownX) * inward;     // 球到门线还剩的纵深
    if (!(rem > 0)) return false;
    const k = BALL_FRICTION;
    const frac = k * rem / vIn;
    let tHit;
    if (frac >= 0.96) {
      // 慢速球：若会在门前 30 像素之外就停下则无威胁；缓缓滚向门线、或在门前 30 像素内停下的
      // 慢球仍视为有威胁的射门（门将需要反应：出击没收或近门封堵），不再被直接忽略
      if (frac >= 1 && (frac - 1) * vIn / k > 30) return false;
      tHit = frac < 1 ? -Math.log(1 - frac) / k : -Math.log(0.08) / k;
    } else {
      tHit = -Math.log(1 - frac) / k;         // 阻力下真实的剩余飞行时间
    }
    if (tHit < 0.012) return false;
    const crossY = ball.y + ball.vy * (rem / vIn);   // 阻力下轨迹仍是直线：过门线时的落点
    if (crossY < GOAL_TOP - 28 || crossY > GOAL_BOT + 28) return false;   // 明显偏出：不起跳
    const bx = ball.x - p.x, by = ball.y - p.y;
    const dist = Math.sqrt(bx * bx + by * by);
    // 球还远：继续盯球退守，等球快到门线 / 进入有效扑救范围再扑（起跳后必须在球到门前保持飞身状态）
    if (!(tHit <= GK_DIVE_LEAD || (dist <= GK_ENGAGE_R && tHit <= GK_DIVE_DUR - 0.02))) return false;
    p.gkDecided = true;   // 本次射门只判断一次（扑出去或站稳封堵后不再反复起跳）
    let skill;
    if (state.mode === 'versus') skill = VERSUS_CFG.gk;
    else if (p.team === 0) skill = clamp(0.80 + 0.035 * state.upgrades[5], 0, 1);
    else skill = clamp(state.cfg.gk, 0, 1);
    p.gkSkill = skill;
    // 读球误差：能力越低误差越大（猜错方向 / 读成中路时就会丢球）
    const errMax = 34 + 52 * (1 - skill);
    const guessY = crossY + (rng() * 2 - 1) * errMax;
    const off = guessY - CY;
    if (Math.abs(off) < GK_CENTER_BAND) { p.reactT = 0; return false; }   // 读成中路：站着用身体封堵
    const dir = off > 0 ? 1 : -1;
    const reach = 118 + 34 * skill;   // 扩大后的飞身覆盖范围（足以覆盖两侧死角）
    const want = clamp(guessY, GOAL_TOP - 6, GOAL_BOT + 6);
    const target = clamp(p.y + clamp(want - p.y, -reach, reach), GOAL_TOP - 6, GOAL_BOT + 6);
    startGkDive(p, dir, target, GK_DIVE_DUR);
    return true;
  }

  // 球心线段与扑救圆首次接触的比例，未命中为 Infinity。零位移沿用原来的点判定。
  function contactTime(x, y, dx, dy, radius) {
    const c = x * x + y * y - radius * radius;
    if (c < 0) return 0;
    const a = dx * dx + dy * dy;
    const b = x * dx + y * dy;
    if (a === 0 || b >= 0) return Infinity;
    const discriminant = b * b - a * c;
    return discriminant > 0 ? (-b - Math.sqrt(discriminant)) / a : Infinity;
  }

  // 普通射门检查当前球位，点球可传入采样点，重炮传入本帧起点。
  function checkGkSave(gk, px = ball.x, py = ball.y) {
    const penalty = state.mode === 'penalty';
    // 倒地后摇（diveState=2）在常规比赛里就是被晃倒了、不能再扑；点球大战里门将常要提前起跳，
    // 落地后仍按躺倒的身位挡球，否则「猜对方向但起跳早了一点」反而必丢，对玩家太苛刻
    if (gk.pickupCd > 0 || (gk.diveState === 2 && !penalty)) return false;
    if (ball.owner !== null || !ball.isShot) return false;
    const ownX = ownGoalX(gk.team), inward = attackDir(gk.team);
    if (ball.vx * inward > -40) return false;
    if (Math.abs(ball.x - ownX) > 700) return false;
    const swept = ball.powerStrike && !penalty;
    const dx = swept ? ball.x - px : 0, dy = swept ? ball.y - py : 0;
    let hitAt;
    if (gk.diveState === 1) {
      const t = clamp(gk.diveT / gk.diveDur, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      const handX = gk.diveStartX + (gk.diveEndX - gk.diveStartX) * e;
      const handY = gk.diveStartY + (gk.diveEndY - gk.diveStartY) * e;
      const e2 = 1 - Math.pow(1 - Math.min(1, t * 0.85), 3);
      const bx = gk.diveStartX + (gk.diveEndX - gk.diveStartX) * e2;
      const by = gk.diveStartY + (gk.diveEndY - gk.diveStartY) * e2;
      hitAt = Math.min(
        contactTime(px - handX, py - handY, dx, dy, penalty ? GK_PEN_R : GK_DIVE_R),
        contactTime(px - bx, py - by, dx, dy, GK_BODY_R)
      );
    } else if (penalty && gk.diveState === 2) {
      hitAt = contactTime(px - gk.x, py - gk.y, dx, dy, GK_PEN_DOWN_R);
    } else {
      hitAt = Math.min(
        contactTime(px - gk.x, py - (gk.y - 4), dx, dy, penalty ? GK_PEN_STAND_R : GK_STAND_R),
        contactTime(px - gk.x, py - (gk.y + 10), dx, dy, GK_BODY_R)
      );
    }
    if (hitAt > 1) return false;
    if (swept) {
      // 先把球退到扑救接触点，只结算截断之前的眩晕，再变更球权和出球方向。
      ball.x = px + dx * hitAt;
      ball.y = py + dy * hitAt;
      stunAlongShot(px, py);
    }

    const speed = Math.sqrt(ball.speed2);
    // 点球：扑救结果完全由球速决定，不再掷骰子。
    //   · 慢速球（≤ PEN_CATCH_MAX_SPEED）：只要被门将挡到，无论原地站定 / 飞身 / 倒地，都直接没收（稳稳拿住）；
    //   · 高速球（正常点球到门前约 1070）：一律扑出（把球挡回场内），不会莫名其妙被直接抱住。
    let catchP = 0;
    if (penalty) {
      if (speed <= PEN_CATCH_MAX_SPEED) catchP = 1;
    } else if (speed <= PEN_CATCH_MAX_SPEED) {
      // 常规比赛里的慢速球：只要被门将挡到就稳稳没收（修复门将对慢速球没反应 / 拿不住的问题）
      catchP = 1;
    } else {
      catchP = 0.18 + 0.07 * (1 - clamp(speed / 1050, 0, 1));
      if (ball.powerT > 0) catchP -= 0.09;
      if (gk.diveState === 0) catchP += 0.04;
      catchP = clamp(catchP, 0.04, 0.30);
    }

    if (catchP > 0 && (catchP >= 1 || rng() < catchP)) {
      ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.vx = 0; ball.vy = 0;
      takeBall(gk, false);
      gk.holdT = 0.85; gk.diveState = 0; gk.downT = 0; gk.reactT = 0;
      state.stats.saves++; state.stats.catches++;
      state.shake = Math.max(state.shake, 7);
      state.flash = Math.max(state.flash, 0.2);
      spawnRing(ball.x, ball.y, 12, 64, 0.28, '#fef08a', 4);
      showEvent('门将没收！', false);
      return true;
    }

    // 扑出：把球往场内偏折，门将进入倒地后摇
    const wasDiving = gk.diveState === 1;
    const power = clamp(speed * 0.55, 280, 600);
    ball.vx = inward * (power * 0.78 + rng() * 90);
    const sideSign = Math.abs(ball.y - CY) > 8 ? (ball.y > CY ? 1 : -1) : (rng() < 0.5 ? -1 : 1);
    ball.vy = sideSign * (140 + rng() * 200) + (rng() - 0.5) * 150;
    ball.isShot = false; ball.shotFresh = false; ball.lastTeam = gk.team; ball.lastTouch = gk; ball.owner = null;
    ball.powerT = 0; ball.powerStrike = false; ball.parryT = 0.5;
    gk.pickupCd = 0.55;
    if (wasDiving) { gk.diveState = 2; gk.downT = gk.downDur; gk.diveT = gk.diveDur; gk.reactT = 0; }
    else { gk.diveState = 0; gk.reactT = 0.26; }
    state.stats.saves++; state.stats.parries++;
    state.shake = Math.max(state.shake, 9);
    state.flash = Math.max(state.flash, 0.16);
    spawnRing(ball.x, ball.y, 10, 82, 0.30, ball.power > POWER_CHARGE ? '#fb923c' : '#67e8f9', 5);
    spawnSaveSparks(ball.x, ball.y);
    showEvent('神勇扑出！', true);
    return true;
  }

  // 门将：站立准备、反应延迟、等球靠近再判断扑救、封角度、出击拦截（门前自由球 / 单刀）、得球后分球
  function updateGK(p, dt) {
    const cfg = state.cfg;
    const gkSpeed = state.mode === 'versus'
      ? GK_SPEED * VERSUS_CFG.gk
      : GK_SPEED * (p.team === 0 ? 0.80 + 0.03 * state.upgrades[0] + 0.035 * state.upgrades[5] : cfg.gk);
    const ownX = ownGoalX(p.team), inward = attackDir(p.team);

    if (ball.owner === p) {
      p.diveState = 0; p.downT = 0; p.gkDecided = false;
      p.holdT -= dt;
      const kd = Math.min(1, 12 * dt);
      p.vx -= p.vx * kd; p.vy -= p.vy * kd;
      p.x += p.vx * dt; p.y += p.vy * dt;
      clampGk(p);
      if (p.holdT <= 0) {
        p.holdT = 0;
        state.gkReleaseT = GK_RELEASE_SAFE;
        const recv = aiPass(p);
        if (recv < 0) passBall(p, CX + inward * 100, CY + (rng() - 0.5) * 220, 0.22);
      }
      return;
    }

    if (p.diveState !== 0) { updateGkDive(p, dt); return; }

    // 反应延迟：球刚射出时先站住阅读球路（按难度 0.22~0.38 秒），期间绝不起跳
    if (p.reactT > 0) {
      p.reactT -= dt;
      const kr = Math.min(1, 12 * dt);
      p.vx -= p.vx * kr; p.vy -= p.vy * kr;
      p.x += p.vx * dt; p.y += p.vy * dt;
      clampGk(p);
      if (p.reactT > 0) return;
      p.reactT = 0;
    }

    // 球接近球门 / 进入有效扑救范围时才启动扑救动作
    if (gkConsiderDive(p)) return;

    // 站位与出击：门将不再被限制在门框内，可适度离开门线
    const ballDepth = (ball.x - ownX) * inward;   // 球距本方门线向场内方向的纵深
    const loose = ball.owner === null;
    let sweeping = false;
    let tx = ownX + inward * 34;
    let ty = CY + clamp((ball.y - CY) * 0.5, -(GOAL_HALF - 30), GOAL_HALF - 30);
    if (loose && !ball.isShot && ballDepth > -24 && ballDepth < GK_SWEEP_R && Math.abs(ball.y - CY) < GOAL_HALF + 110 &&
        (ball.vx * inward < -25 || ball.lastTeam !== p.team || ball.speed2 < 2500)) {
      // 门前对方直塞 / 真正无人控制的自由球 / 缓缓滚向本方球门的慢球（含回传）：弃门出击，冲到球的前方拦截
      tx = ball.x + ball.vx * 0.10 - inward * 6;
      ty = ball.y + ball.vy * 0.10;
      sweeping = true;
    } else if (loose && ball.isShot && ball.speed2 < 520 * 520 && ballDepth > -24 && ballDepth < GK_SWEEP_R &&
        Math.abs(ball.y - CY) < GOAL_HALF + 110 && ball.vx * inward < -25) {
      // 慢速射门：门将主动出击迎球没收，而不是站在门线上毫无反应
      tx = ball.x + ball.vx * 0.12 - inward * 6;
      ty = ball.y + ball.vy * 0.12;
      sweeping = true;
    } else if (!loose && ball.owner.team !== p.team && ballDepth < GK_RUSH_R && Math.abs(ball.y - CY) < GOAL_HALF + 90) {
      // 对手近距离单刀：出击封堵射门角度
      tx = ball.x - inward * 10;
      ty = ball.y;
      sweeping = true;
    } else if (!loose && ball.owner.team === p.team && ballDepth < 170) {
      // 本方在门前倒脚：退回门线保护
      tx = ownX + inward * 20;
      ty = CY + clamp((ball.y - CY) * 0.4, -(GOAL_HALF - 40), GOAL_HALF - 40);
    }
    if (p.team === 0) tx = clamp(tx, FIELD.x + 10, FIELD.x + GK_OUT_MAX);
    else tx = clamp(tx, FR - GK_OUT_MAX, FR - 10);
    if (sweeping) ty = clamp(ty, FIELD.y + 26, FB - 26);
    else ty = clamp(ty, GOAL_TOP + 8, GOAL_BOT - 8);
    p.tx = tx; p.ty = ty;
    steerTo(p, tx, ty, gkSpeed * (sweeping ? 1.08 : 1), dt, 22);
  }

  // 门将持球时：进攻方全队（包括真人操控的球员）自动退到保护区外
  function gkRetreat(p, gk, dt) {
    const backX = gk.team === 0 ? 1 : -1;
    const dx = p.x - gk.x, dy = p.y - gk.y;
    let d = Math.sqrt(dx * dx + dy * dy);
    if (d > GK_HOLD_R + 26) { defendPosition(p, dt); return; }
    let nx = dx, ny = dy;
    if (d < 0.001) { nx = backX; ny = 0; d = 1; }
    p.tx = clamp(gk.x + (nx / d) * (GK_HOLD_R + 14) + backX * 28, FIELD.x + 42, FR - 42);
    p.ty = clamp(gk.y + (ny / d) * (GK_HOLD_R + 14), FIELD.y + 38, FB - 38);
    steerTo(p, p.tx, p.ty, Math.max(aiFieldSpeed(p) * 1.3, 310), dt, 14);
  }

  // 单人征程：玩家带球杀入对方禁区时，对方后卫可能选择放铲（禁区内放铲 = 犯规 = 判点球）。
  // 只做「这一次进攻要不要铲」的决定，起铲后交给 updateSkills 统一推进位移与命中判定；
  // 禁区放铲还受该后卫自身的基本技能冷却限制。
  function aiBoxFoulCheck(dt) {
    if (state.aiFoulCd > 0) state.aiFoulCd = Math.max(0, state.aiFoulCd - dt);
    const q = ball.owner;
    // 玩家处于迷彩隐身 / 金身护体时，AI 不安排禁区放铲
    if (!q || q.team !== 0 || q.isGK || teamCamoActive(0) || q.goldT > 0 || !inAttackingBox(q)) {
      if (state.aiFoulPlan !== -1) state.aiFoulPlan = -1;   // 球离开禁区：本次进攻的放铲计划作废
      return;
    }
    if (state.aiFoulPlan === -1) {
      // 每次带球进禁区只决定一次：按概率安排离持球者最近的一名非门将后卫放铲
      state.aiFoulPlan = -2;
      if (state.aiFoulCd <= 0 && rng() < AI_BOX_FOUL_CHANCE) {
        let best = -1, bestD = 1e9;
        for (let i = TEAM_N; i < TEAM_N + 4; i++) {
          const p = players[i];
          if (p.basicCd > 0 || p.stunT > 0 || p.downT > 0 || p.slideT > 0 || p.frozenT > 0 || p.silenceT > 0) continue;
          const dx = p.x - q.x, dy = p.y - q.y, d2 = dx * dx + dy * dy;
          if (d2 < bestD) { bestD = d2; best = i; }
        }
        if (best >= 0) state.aiFoulPlan = best;
      }
    }
    const plan = state.aiFoulPlan;
    if (plan < TEAM_N || plan >= TEAM_N + 4) return;
    const p = players[plan];
    if (p.basicCd > 0 || p.stunT > 0 || p.downT > 0 || p.slideT > 0 || p.frozenT > 0 || p.silenceT > 0 || ball.owner !== q) return;
    const dx = q.x - p.x, dy = q.y - p.y;
    const d2 = dx * dx + dy * dy;
    if (d2 > AI_BOX_FOUL_R * AI_BOX_FOUL_R) return;
    const d = Math.sqrt(d2) || 1;
    const ix = dx / d, iy = dy / d;
    p.basicCd = BASIC_CD;
    p.slideT = SLIDE_TIME; p.slideDirX = ix; p.slideDirY = iy; p.slideHit = false; p.slideFx = 0;
    p.vx = ix * SLIDE_SPEED; p.vy = iy * SLIDE_SPEED;
    p.dirX = ix; p.dirY = iy;
    if (Math.abs(ix) > 0.15) p.face = ix > 0 ? 1 : -1;
    p.tackleCd = Math.max(p.tackleCd, SLIDE_TIME + 0.12);
    p.flash = 0.25;
    playFx('slide');
    spawnSlideDirt(p, 10);
    spawnRing(p.x, p.y, 6, 40, 0.22, 'rgba(217, 119, 6, 0.85)', 3);
    state.aiFoulPlan = -2;
    state.aiFoulCd = AI_BOX_FOUL_CD;
  }

  function updateAIAll(dt) {
    if (state.mode === 'solo') aiBoxFoulCheck(dt);
    if (ball.passTo >= 0) {
      const q = players[ball.passTo];
      // 被控、球已越过接球点或减速成散球时，恢复自由争抢。
      if (ball.owner || ball.isShot || !canReceive(q) || ball.vx * ball.vx + ball.vy * ball.vy < 140 * 140 ||
          (q.x - ball.x) * ball.vx + (q.y - ball.y) * ball.vy <= 0) ball.passTo = -1;
    }
    assignMarks(0);
    assignMarks(1);
    const camo0 = teamCamoActive(0), camo1 = teamCamoActive(1);
    const chaser0 = chaserOf(0, camo1);
    const chaser1 = chaserOf(1, camo0);
    const human1 = state.mode === 'versus' ? state.controlIdx2 : -1;
    const gkH = gkHolder();
    // 蓝红双方 AI 每帧交替先后更新（tick 奇偶），避免蓝方总是先动半步；幻影分身与普通 AI 球员共用同一套 AI
    const rev = (state.tick & 1) === 1;
    for (let n = 0; n < TOTAL_PLAYERS; n++) {
      const i = rev ? TOTAL_PLAYERS - 1 - n : n;
      const p = players[i];
      if (!p.active) continue;
      if (p.isGK) { updateGK(p, dt); continue; }
      if (frozenByStop(p)) {
        // 时光停滞：非主控场上球员原地冻结（门将已在上面照常行动）
        p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0;
        continue;
      }
      const isHuman = (p.team === 0 && i === state.controlIdx) || i === human1;
      // 被滑铲铲晕 / 冰冻 / 自己倒地后摇 / 正在滑铲 / 冲撞中：AI 球员原地僵直，由 updateSkills 统一推进位移；
      // 玩家操控的球员由 updateHumanControl / updateSkills 统一驱动，这里不重复处理
      if (p.stunT > 0 || p.downT > 0 || p.frozenT > 0 || p.slideT > 0 || p.ramT > 0) {
        if (isHuman) continue;
        const kd = Math.min(1, (p.frozenT > 0 ? 16 : 12) * dt);
        p.vx -= p.vx * kd; p.vy -= p.vy * kd;
        p.x += p.vx * dt; p.y += p.vy * dt;
        clampPlayer(p);
        continue;
      }
      if (gkH) {
        // 对方门将持球期间：进攻方（包括真人操控的球员）统一自动退防
        if (p.team !== gkH.team) { gkRetreat(p, gkH, dt); continue; }
        if (isHuman) continue;
        attackSupport(p, dt);
        continue;
      }
      if (isHuman) continue;
      // 迷彩在传球后仍有效。防守阵型和幻影接应也会主动追球，因此在这些分支之前回守。
      if ((p.team === 0 ? camo1 : camo0) && !isMainPlayer(p) && (!ball.owner || ball.owner.team !== p.team)) {
        steerTo(p, p.homeX, p.homeY, aiFieldSpeed(p), dt);
        continue;
      }
      // 幻影分身对队友传球响应更灵敏：队友传球在飞行途中时主动脱离阵型去接应
      if (p.isClone && isTeammatePassInFlight(p) && !frozenByStop(p)) { chaseBall(p, dt); continue; }
      if (ball.owner === p) { aiCarrier(p, dt); continue; }
      const hasBall = ball.owner !== null && ball.owner.team === p.team;
      const chaser = p.team === 0 ? chaser0 : chaser1;
      if (ball.passTo === p.i) chaseBall(p, dt);
      else if (hasBall || (ball.passTo >= 0 && ball.lastTeam === p.team)) attackSupport(p, dt);
      else if (chaser === p.i) chaseBall(p, dt);
      else defendRole(p, dt);
    }
  }

  // ======================================================================
  // 六、球的物理、抢断与单步推进
  // ======================================================================
  function overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function checkSteal() {
    const owner = ball.owner;
    if (!owner || owner.isGK) return;
    if (state.gkReleaseT > 0) return;
    if (owner.goldT > 0) return;                 // 金身护体：免疫普通抢断 / 滑铲
    if (owner.bShieldT > 0) return;              // 护球大师增益：持球时免疫普通抢断（滑铲仍可断）
    // 加速冲刺中的持球者：普通贴身抢断无效，只有滑铲抢断（updateSkills → slideHitPlayer）能断下
    if (owner.dashT > 0) return;
    const camo = teamCamoActive(owner.team);
    const rev = (state.tick & 1) === 1;
    let best = -1, bestD = GM;
    for (let n = 0; n < TOTAL_PLAYERS; n++) {
      const i = rev ? TOTAL_PLAYERS - 1 - n : n;
      const p = players[i];
      if (!p.active || p.team === owner.team || p.isGK) continue;
      if (p.pickupCd > 0 || p.tackleCd > 0) continue;
      if (frozenByStop(p)) continue;   // 时光停滞中被冻结的球员不能抢断
      if (p.stunT > 0 || p.downT > 0 || p.slideT > 0 || p.frozenT > 0 || p.ramT > 0) continue;   // 眩晕 / 倒地 / 滑铲 / 冰冻 / 冲撞中不能抢断
      // 护球时间只挡 AI 的抢断；真人操控的球员贴身就能直接断球，手感不受影响
      const humanTackler = i === state.controlIdx || (state.mode === 'versus' && i === state.controlIdx2);
      if (owner.shieldT > 0 && !humanTackler) continue;
      if (camo && !isMainPlayer(p)) continue;   // 迷彩期间只有主控可主动抢断
      const dx = ball.x - p.x, dy = ball.y - p.y;
      const rr = STEAL_R + (p.isClone ? CLONE_STEAL_BONUS : 0) +
        (p.team === 0 && state.mode === 'solo' ? 4 * state.upgrades[4] : 0);
      const d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && d2 < bestD) { bestD = d2; best = i; }
    }
    if (best < 0) return;
    const stealer = players[best];
    owner.pickupCd = 0.65; owner.flash = 0.3; owner.camoT = 0;
    stealer.tackleCd = 0.55;
    spawnKick(ball.x, ball.y, 4);
    takeBall(stealer, false);
  }

  // 用这一帧球心扫过的线段判断命中，避免高速重炮从两次采样之间穿过球员。
  function stunAlongShot(x, y) {
    const dx = ball.x - x, dy = ball.y - y;
    const length2 = dx * dx + dy * dy || 1;
    const radius = PLAYER_R + BALL_R;
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (!p.active || p.isGK || p.team === ball.lastTeam || p.goldT > 0 || (ball.powerHitMask & (1 << i))) continue;
      const px = p.x - x, py = p.y - y;
      const t = clamp((px * dx + py * dy) / length2, 0, 1);
      const rx = px - dx * t, ry = py - dy * t;
      if (rx * rx + ry * ry > radius * radius) continue;
      ball.powerHitMask |= 1 << i;
      p.stunT = Math.max(p.stunT, stunDur(p, POWER_STUN));
      p.dashT = 0; p.ramT = 0;
      if (p.slideT > 0) { p.slideT = 0; p.slideHit = true; }
      p.flash = 0.3;
      spawnRing(p.x, p.y, 8, 42, 0.25, '#fdba74', 3);
    }
  }

  function stepBall(dt) {
    const owner = ball.owner;
    if (owner) {
      const lerp = Math.min(1, 16 * dt);
      ball.x += (owner.x + owner.dirX * 22 - ball.x) * lerp;
      ball.y += (owner.y + owner.dirY * 22 - ball.y) * lerp;
      ball.vx = owner.vx; ball.vy = owner.vy;
      ball.x = clamp(ball.x, FIELD.x + 4, FR - 4);
      ball.y = clamp(ball.y, FIELD.y + 4, FB - 4);
      ball.speed2 = owner.vx * owner.vx + owner.vy * owner.vy;
      ball.rot += (Math.abs(owner.vx) + Math.abs(owner.vy)) * dt * 0.02;
      ball.trailLen = 0; ball.powerT = 0;
      return;
    }

    // 自由球
    const prevX = ball.x, prevY = ball.y;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    const damp = Math.exp(-BALL_FRICTION * dt);
    ball.vx *= damp; ball.vy *= damp;
    // 重炮球权限制：不再是射门或速度衰减到普通球水平后，解除「只有门将能碰」的限制
    if (ball.powerStrike && (!ball.isShot || (ball.vx * ball.vx + ball.vy * ball.vy) < 260 * 260)) ball.powerStrike = false;

    ball.speed2 = ball.vx * ball.vx + ball.vy * ball.vy;
    ball.rot += Math.sqrt(ball.speed2) * dt * 0.018;
    if (ball.powerT > 0) ball.powerT = Math.max(0, ball.powerT - dt);
    if (ball.parryT > 0) ball.parryT = Math.max(0, ball.parryT - dt);

    // 尾迹取样
    ball.trailX[ball.trailHead] = ball.x;
    ball.trailY[ball.trailHead] = ball.y;
    ball.trailHead = (ball.trailHead + 1) % TRAIL_N;
    if (ball.trailLen < TRAIL_N) ball.trailLen++;

    // 重炮：沿速度反方向持续喷出像素速度线
    if (ball.powerT > 0 && ball.speed2 > 240000) {
      ball.fxAcc += dt;
      if (ball.fxAcc > 0.022) {
        ball.fxAcc = 0;
        const sp = Math.sqrt(ball.speed2) || 1;
        const nx = ball.vx / sp, ny = ball.vy / sp;
        const px = -ny, py = nx;
        const off = (vrng() - 0.5) * 18;
        emitParticle(ball.x - nx * 12 + px * off, ball.y - ny * 12 + py * off,
          -nx * (120 + vrng() * 160) + px * (vrng() - 0.5) * 90, -ny * (120 + vrng() * 160) + py * (vrng() - 0.5) * 90,
          0.20 + vrng() * 0.14, 2.5 + vrng() * 2, vrng() < 0.5 ? '#fdba74' : '#fef08a', 0, false, true);
      }
    }

    // 冰墙阻挡：在门将扑救判定之前处理，被挡下的射门不再触发扑救
    collideBallWalls();

    // 门将扑救判定（射门才触发；抱住直接结束本步，扑出则球被偏折）
    if (ball.owner === null && ball.isShot) {
      const x = ball.powerStrike ? prevX : ball.x, y = ball.powerStrike ? prevY : ball.y;
      const saved = checkGkSave(players[4], x, y) || checkGkSave(players[9], x, y);
      if (ball.owner !== null) return;
      if (!saved && ball.powerStrike) stunAlongShot(prevX, prevY);
    }

    // 传球衰减成散球或发生边线反弹后，速度再次提高也不算接到主控的传球。
    if (ball.speed2 < CLONE_VOLLEY_MIN_SPEED * CLONE_VOLLEY_MIN_SPEED ||
        ball.x < FIELD.x + BALL_R || ball.x > FR - BALL_R || ball.y < FIELD.y + BALL_R || ball.y > FB - BALL_R) {
      ball.mainPass = false;
    }
    // 上下边线反弹
    if (ball.y < FIELD.y + BALL_R) { ball.y = FIELD.y + BALL_R; ball.vy = Math.abs(ball.vy) * WALL_BOUNCE; }
    else if (ball.y > FB - BALL_R) { ball.y = FB - BALL_R; ball.vy = -Math.abs(ball.vy) * WALL_BOUNCE; }

    BALL_BOX.x = ball.x - BALL_R;
    BALL_BOX.y = ball.y - BALL_R;

    // 左右边线：门框内放球入网，否则反弹
    if (ball.x < FIELD.x + BALL_R) {
      if (ball.y > GOAL_TOP + 2 && ball.y < GOAL_BOT - 2) {
        if (ball.x < FIELD.x - GOAL_DEPTH + BALL_R) { ball.x = FIELD.x - GOAL_DEPTH + BALL_R; ball.vx = Math.abs(ball.vx) * 0.25; }
        if (ball.y < GOAL_TOP + BALL_R) { ball.y = GOAL_TOP + BALL_R; ball.vy = Math.abs(ball.vy) * 0.3; }
        if (ball.y > GOAL_BOT - BALL_R) { ball.y = GOAL_BOT - BALL_R; ball.vy = -Math.abs(ball.vy) * 0.3; }
        if (state.phase === 'play' && overlaps(BALL_BOX, GOAL_ZONE_L)) {
          // 左门是主队（team 0）的球门：最后触球者为主队球员则算乌龙
          scoreGoal(1, !!(ball.lastTouch && ball.lastTouch.team === 0));
        }
      } else {
        ball.x = FIELD.x + BALL_R;
        ball.vx = Math.abs(ball.vx) * WALL_BOUNCE;
      }
    } else if (ball.x > FR - BALL_R) {
      if (ball.y > GOAL_TOP + 2 && ball.y < GOAL_BOT - 2) {
        if (ball.x > FR + GOAL_DEPTH - BALL_R) { ball.x = FR + GOAL_DEPTH - BALL_R; ball.vx = -Math.abs(ball.vx) * 0.25; }
        if (ball.y < GOAL_TOP + BALL_R) { ball.y = GOAL_TOP + BALL_R; ball.vy = Math.abs(ball.vy) * 0.3; }
        if (ball.y > GOAL_BOT - BALL_R) { ball.y = GOAL_BOT - BALL_R; ball.vy = -Math.abs(ball.vy) * 0.3; }
        if (state.phase === 'play' && overlaps(BALL_BOX, GOAL_ZONE_R)) {
          // 右门是客队（team 1）的球门：最后触球者为客队球员则算乌龙
          scoreGoal(0, !!(ball.lastTouch && ball.lastTouch.team === 1));
        }
      } else {
        ball.x = FR - BALL_R;
        ball.vx = -Math.abs(ball.vx) * WALL_BOUNCE;
      }
    }

    // 拿球判定：离球最近且不在冷却中的球员得球（扫描顺序按 tick 奇偶交替）
    if (ball.owner === null && state.phase === 'play') {
      let best = -1, bestD = GM;
      const rev = (state.tick & 1) === 1;
      for (let n = 0; n < TOTAL_PLAYERS; n++) {
        const i = rev ? TOTAL_PLAYERS - 1 - n : n;
        const p = players[i];
        if (!p.active) continue;
        if (p.pickupCd > 0) continue;
        if (frozenByStop(p)) continue;               // 时光停滞：被冻结的球员无法拿球
        if (ball.passSafe && p.team !== ball.lastTeam) continue;   // 稳健传球：飞行途中对手无法拦截
        if (ball.powerStrike && !p.isGK) continue;   // 蓄力重炮：场上球员无法拿球 / 拦截，只有门将能碰
        if (p.stunT > 0 || p.downT > 0 || p.slideT > 0 || p.frozenT > 0) continue;   // 眩晕 / 倒地 / 滑铲 / 冰冻中拿不到球
        if (state.gkReleaseT > 0 && p.team !== ball.lastTeam) continue;
        if (p.isGK) {
          if (p.diveState !== 0) continue;
          if (ball.isShot && ball.speed2 > 90000) continue;   // 高速射门只走扑救判定
        } else if (ball.isShot && ball.speed2 > 90000) {
          if (p.team === ball.lastTeam) continue;             // 队友不挡自己人的射门
        }
        const dx = ball.x - p.x, dy = ball.y - p.y;
        const rr = p.isGK ? GK_PICK_R : CONTROL_R;
        const d2 = dx * dx + dy * dy;
        if (d2 < rr * rr && d2 < bestD) { bestD = d2; best = i; }
      }
      if (best >= 0) takeBall(players[best], false);
    }
  }

  // 禁区内犯规判罚衔接：比赛暂停但画面保持连续（球员惯性减速滑停、裁判跑向犯规点、鸣哨指向点球点）
  function stepFoulReview(dt) {
    foul.t += dt;
    state.phaseT -= dt;
    for (let i = 0; i < TEAM_SIZE; i++) {
      const p = players[i];
      p.x += p.vx * dt; p.y += p.vy * dt;
      const dmp = Math.exp(-6.5 * dt);
      p.vx *= dmp; p.vy *= dmp;
      if (p.slideT > 0) p.slideT = Math.max(0, p.slideT - dt);
      clampPlayer(p);
    }
    if (foul.stage === 0) {
      const dx = foul.refTx - foul.refX, dy = foul.refTy - foul.refY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const step = FOUL_REF_SPEED * dt;
      if (dist <= step + 3) {
        foul.refX = foul.refTx; foul.refY = foul.refTy;
        foul.stage = 1; foul.whistleT = 0;
        playFx('whistle');
        foul.face = foul.spotX >= foul.refX ? 1 : -1;
        showEvent('犯规，点球', true);
        state.eventT = Math.max(state.eventT, FOUL_REVIEW_TIME - foul.t + 0.25); // 提示一路延续到点球画面，不中途闪烁
        spawnRing(foul.x, foul.y - 18, 8, 60, 0.36, '#fde047', 4);
        spawnRing(foul.spotX, foul.spotY, 6, 46, 0.55, '#facc15', 3);
        state.shake = Math.max(state.shake, 3.5);
      } else {
        foul.refX += dx / dist * step;
        foul.refY += dy / dist * step;
        if (Math.abs(dx) > 2) foul.face = dx >= 0 ? 1 : -1;
      }
    } else {
      foul.whistleT += dt;
      foul.face = foul.spotX >= foul.refX ? 1 : -1;
    }
    if (state.phaseT <= 0) {
      const team = state.pendingPenalty;
      state.pendingPenalty = -1;
      startMatchPenalty(team);
    }
  }

  function stepMatch(dt) {
    // 全队各自回充基本技能，切出主控后也继续计时
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (p.basicCd > 0) p.basicCd = Math.max(0, p.basicCd - dt * (state.buffCdT[p.team] > 0 ? 2 : 1));
    }
    // 独特技能同样享受阵营的冷却加速
    for (let t = 0; t < 2; t++) {
      if (state.buffCdT[t] > 0) state.buffCdT[t] = Math.max(0, state.buffCdT[t] - dt);
      const cdStep = dt * (state.buffCdT[t] > 0 ? 2 : 1);
      if (state.specialGap[t] > 0) state.specialGap[t] = Math.max(0, state.specialGap[t] - dt);
      if (state.cd.special[t] > 0) {
        state.cd.special[t] = Math.max(0, state.cd.special[t] - cdStep);
        if (state.cd.special[t] <= 0) {
          // 回充 1 次储存；未满则继续按技能冷却回充下一次
          const mx = maxChargesOfTeam(t);
          const def = skillDefForTeam(t);
          if (state.charges.special[t] < mx) {
            state.charges.special[t] += 1;
            state.cd.special[t] = state.charges.special[t] < mx && def ? def.cd : 0;
          }
        }
      }
    }
    // 时光停滞：全局计时，归零后解除冻结
    if (state.stopT > 0) {
      state.stopT = Math.max(0, state.stopT - dt);
      if (state.stopT <= 0) state.stopTeam = 0;
    }
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (!p.active) continue;   // 未激活的幻影槽位不跑计时
      if (p.pickupCd > 0) p.pickupCd -= dt;
      if (p.tackleCd > 0) p.tackleCd -= dt;
      if (p.passCd > 0) p.passCd -= dt;
      if (p.aiT > 0) p.aiT -= dt;
      if (p.shieldT > 0) p.shieldT -= dt;
      if (p.flash > 0) p.flash -= dt;
      if (p.kickT > 0) p.kickT -= dt;
      if (p.powerT > 0) p.powerT -= dt;
      if (p.dashT > 0) p.dashT = Math.max(0, p.dashT - dt);
      if (p.stunT > 0) p.stunT = Math.max(0, p.stunT - dt);
      if (!p.isGK && p.downT > 0) p.downT = Math.max(0, p.downT - dt);
      // —— 技能模式状态计时 ——
      if (p.slowT > 0) { p.slowT = Math.max(0, p.slowT - dt); if (p.slowT <= 0) p.slowMul = 1; }
      if (p.frozenT > 0) p.frozenT = Math.max(0, p.frozenT - dt);
      if (p.freezeImmT > 0) p.freezeImmT = Math.max(0, p.freezeImmT - dt);
      if (p.silenceT > 0) p.silenceT = Math.max(0, p.silenceT - dt);
      if (p.goldT > 0) p.goldT = Math.max(0, p.goldT - dt);
      if (p.camoT > 0) p.camoT = Math.max(0, p.camoT - dt);
      if (p.charmT > 0) p.charmT = Math.max(0, p.charmT - dt);
      // 增益球状态计时
      if (p.bSpeedT > 0) p.bSpeedT = Math.max(0, p.bSpeedT - dt);
      if (p.bPowerT > 0) p.bPowerT = Math.max(0, p.bPowerT - dt);
      if (p.bAccT > 0) p.bAccT = Math.max(0, p.bAccT - dt);
      if (p.bPassT > 0) p.bPassT = Math.max(0, p.bPassT - dt);
      if (p.bShieldT > 0) p.bShieldT = Math.max(0, p.bShieldT - dt);
      if (p.bFrenzyT > 0) p.bFrenzyT = Math.max(0, p.bFrenzyT - dt);
      if (p.bIronT > 0) p.bIronT = Math.max(0, p.bIronT - dt);
      const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      p.animT += dt * (0.55 + sp / 150);
    }
    refreshCamoColors();
    if (state.gkReleaseT > 0) state.gkReleaseT = Math.max(0, state.gkReleaseT - dt);
    if (state.phase === 'kickoff') {
      state.phaseT -= dt;
      if (state.phaseT <= 0) beginPlay();
      return;
    }
    if (state.phase === 'foul') { stepFoulReview(dt); return; }
    if (state.phase === 'goal') {
      state.phaseT -= dt;
      stepBall(dt);
      if (state.phaseT <= 0) afterGoal();
      return;
    }
    if (state.phase !== 'play') return;

    if (ball.shotFresh) ball.shotFresh = false;
    state.tick = (state.tick + 1) | 0;

    // 回合计时：平局不再强制金球，改为弹出「点球大战 / 金球加时」二选一
    if (!state.golden && !state.cfg.targetGoals) {
      state.timeLeft -= dt;
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        if (state.score[0] === state.score[1]) { enterDrawChoice(); return; }
        endMatch(); return;
      }
    }

    refreshKeys();
    if (state.mode === 'versus') {
      updateHumanControl(dt, 0, k1, false);
      updateHumanControl(dt, 1, k2, true);
    } else {
      updateHumanControl(dt, 0, keys, false);
    }
    updateSkills(dt);
    updateSkillWorld(dt);
    updateAIAll(dt);
    stepBall(dt);
    if (state.phase !== 'play') return;
    checkSteal();
    if (state.charging && ball.owner !== players[state.controlIdx]) { state.charging = false; state.charge = 0; }
    if (state.charging2 && ball.owner !== players[state.controlIdx2]) { state.charging2 = false; state.charge2 = 0; }
  }

  // ======================================================================
  // 七、比赛流程
  // ======================================================================
  function scoreGoal(team, ownGoal) {
    playFx('goal');
    const own = !!ownGoal;
    state.score[team] += 1;
    state.winner = team;
    state.lastGoalOwn = own;
    if (own) state.stats.ownGoals = (state.stats.ownGoals || 0) + 1;
    state.phase = 'goal';
    state.phaseT = 1.9;
    state.shake = 13;
    state.flash = 0.9;
    state.zoomPunch = 0.05;
    state.charging = false; state.charge = 0;
    state.charging2 = false; state.charge2 = 0;
    ball.homingT = 0; ball.isShot = false; ball.powerStrike = false;
    padRumble(0, 0.6, 0.45, 180);
    if (twoPlayerInput()) padRumble(1, 0.6, 0.45, 180);
    // 每轮得分后（无论哪方得分）：主控自动切到当前站位最靠前的前锋
    focusFrontForHumans(true);
    const gx = team === 0 ? FR + 14 : FIELD.x - 14;
    spawnRing(gx, ball.y, 14, 150, 0.55, team === 0 ? '#fde047' : '#fecaca', 7);
    if (state.mode === 'versus') spawnConfetti(team);
    else if (team === 0) {
      state.coins += GOAL_COINS; state.matchCoins += GOAL_COINS;
      spawnConfetti(0);
    }
  }

  function afterGoal() {
    if (state.golden || (state.cfg.targetGoals && state.score[state.winner] >= state.cfg.targetGoals)) {
      endMatch();
      return;
    }
    // 得分后的开球准备同样把主控留在最靠前的前锋（不会在 setupKickoff 里被重置回后卫）
    setupKickoff(state.winner === 0 ? 1 : 0, true);
  }

  function finishSoloOutcome(win) {
    state.winner = win ? 0 : 1;
    if (win) {
      const bonus = 90 + state.round * 30;
      state.coins += bonus; state.matchCoins += bonus;
      if (state.round >= ROUNDS.length - 1) {
        state.screen = 'champion'; fillChampion(); showPanel('champion');
      } else {
        state.screen = 'result'; fillResult(true); showPanel('result');
      }
    } else {
      state.screen = 'result'; fillResult(false); showPanel('result');
    }
  }

  function endMatch() {
    state.phase = 'ended';
    state.winner = state.score[0] > state.score[1] ? 0 : 1;
    clearInput();
    if (state.mode === 'versus') {
      state.screen = 'versusEnd';
      fillVersus(); showPanel('versus');
      return;
    }
    finishSoloOutcome(state.winner === 0);
  }

  function resetMatchStats() {
    state.stats.saves = 0; state.stats.catches = 0; state.stats.parries = 0; state.stats.powerShots = 0;
    state.stats.dashes = 0; state.stats.slides = 0; state.stats.slideSteals = 0;
    state.stats.penalties = 0; state.stats.skillCasts = 0;
    state.stats.wallBlocks = 0; state.stats.wallBreaks = 0; state.stats.missilesHit = 0; state.stats.clonesSpawned = 0;
    state.stats.orbsTaken = 0; state.stats.ownGoals = 0;
    state.lastGoalOwn = false;
    state.pendingPenalty = -1; state.aiFoulPlan = -1; state.aiFoulCd = 0;
    foul.active = false;
    state.penNote = '';
    state.eventT = 0; state.eventText = '';
  }

  function startMatch(round) {
    state.mode = 'solo';
    state.round = round;
    state.cfg = makeMatchCfg('solo', round);
    applyTeamColors();
    state.timeLeft = state.cfg.time;
    state.score[0] = 0; state.score[1] = 0;
    state.golden = false; state.matchCoins = 0; state.winner = -1;
    state.flash = 0; state.shake = 0; state.zoomPunch = 0;
    resetMatchStats();
    if (pen) pen.active = false;
    resetParticles();
    setupKickoff(0);
    state.screen = 'playing';
    hidePanels();
    clearInput();
    cam.snap = true;
    lastTime = 0; acc = 0;
  }

  function startVersus() {
    const kick = state.versusKick;
    state.versusKick = 1 - state.versusKick;
    state.mode = 'versus';
    state.round = -1;
    state.cfg = makeMatchCfg('versus');
    applyTeamColors();
    state.timeLeft = state.cfg.time;
    state.score[0] = 0; state.score[1] = 0;
    state.golden = false; state.matchCoins = 0; state.winner = -1;
    state.flash = 0; state.shake = 0; state.zoomPunch = 0;
    resetMatchStats();
    if (pen) pen.active = false;
    resetParticles();
    setupKickoff(kick);
    state.screen = 'playing';
    hidePanels();
    clearInput();
    cam.snap = true;
    lastTime = 0; acc = 0;
  }

  function newRun() {
    state.round = 0; state.coins = 0;
    for (let k = 0; k < UP_COUNT; k++) state.upgrades[k] = 0;
    startMatch(0);
  }

  function nextRound() {
    if (state.round < ROUNDS_TOTAL - 1) startMatch(state.round + 1);
  }

  function goMenu() {
    state.screen = 'menu';
    state.mode = 'solo';
    state.round = 0;
    state.cfg = makeCfg(0, state.difficulty);
    state.timeLeft = ROUNDS[0].time;
    state.score[0] = 0; state.score[1] = 0;
    state.golden = false; state.winner = -1;
    state.primary = 'start';
    state.penNote = '';
    if (pen) pen.active = false;
    applyTeamColors();
    clearInput();
    resetParticles();
    setupKickoff(0);
    cam.snap = true;
    showPanel('menu');
  }

  function setDifficulty(id) {
    let ok = false;
    for (let i = 0; i < DIFFICULTIES.length; i++) if (DIFFICULTIES[i].id === id) ok = true;
    if (!ok) return;
    state.difficulty = id;
    try { window.localStorage.setItem(DIFF_KEY, id); } catch (err) { /* 忽略 */ }
    if (state.mode === 'solo' && state.round >= 0 && (state.screen === 'playing' || state.screen === 'pause' || state.screen === 'menu')) {
      state.cfg = state.screen === 'menu' ? makeCfg(state.round, id) : makeMatchCfg('solo', state.round);
      applyTeamColors();
      if (state.screen === 'pause') refreshPauseInfo();
    }
    refreshDiffUI();
  }

  function refreshPauseInfo() {
    if (state.mode === 'penalty') {
      dom.pauseInfo.textContent = penaltySummaryLine();
      return;
    }
    const n0 = state.mode === 'versus' ? 'P1 ' + TEAM0 : TEAM0;
    const n1 = state.mode === 'versus' ? 'P2 ' + state.cfg.opp : state.cfg.opp;
    dom.pauseInfo.textContent = state.cfg.label + ' · ' + matchRuleText() + ' · ' + n0 + ' ' + state.score[0] + ' : ' + state.score[1] + ' ' + n1 + ' · ' + modeSummaryText();
  }

  function modeSummaryText() {
    if (!state.skillMode) return '普通模式（仅基本技能：疾跑 / 滑铲）';
    if (state.mode === 'versus') return '技能模式 · P1 ' + skillNameForTeam(0) + ' / P2 ' + skillNameForTeam(1);
    return '技能模式 · ' + skillNameForTeam(0);
  }

  function togglePause() {
    if (state.screen === 'playing') {
      state.screen = 'pause';
      clearInput();
      refreshPauseInfo();
      refreshDiffUI();
      dom.diffPauseRow.classList.toggle('hidden', state.mode !== 'solo');
      const penShootout = state.mode === 'penalty' && pen.context !== 'match';
      dom.btnRestart.textContent = penShootout ? '重开点球大战' : '重开本场';
      if (penShootout) dom.btnRestart.textContent += ' R';
      showPanel('pause');
    } else if (state.screen === 'pause') {
      state.screen = 'playing';
      lastTime = 0; acc = 0;
      clearInput();
      hidePanels();
    }
  }

  function restartMatch() {
    if (state.screen !== 'playing' && state.screen !== 'pause') return;
    if (state.mode === 'penalty' && pen.context !== 'match') startPenalty(state.penContext, state.penKind);
    else if (state.mode === 'penalty') {
      // 比赛中的点球判罚：重开整场比赛
      if (pen.returnMode === 'versus') startVersus(); else startMatch(state.round);
    } else if (state.mode === 'versus') startVersus();
    else startMatch(state.round);
  }

  function toggleFullscreen() {
    const root = document.documentElement;
    if (document.fullscreenElement) {
      if (document.exitFullscreen) {
        const pr = document.exitFullscreen();
        if (pr && pr.catch) pr.catch(function () {});
      }
    } else if (root.requestFullscreen) {
      const pr = root.requestFullscreen();
      if (pr && pr.catch) pr.catch(function () {});   // 浏览器拒绝全屏时静默忽略，不产生未处理的 Promise 拒绝
    }
  }

  function onFullscreenChange() {
    lastTime = 0; acc = 0;
    resizeCanvas();
  }

  function primaryAction() {
    if (state.screen === 'menu') openSetup('solo');
    else if (state.screen === 'setup') confirmSetupStart();
    else if (state.screen === 'pause') togglePause();
    else if (state.screen === 'result') {
      if (state.primary === 'next') nextRound();
      else if (state.primary === 'retry') startMatch(state.round);
    } else if (state.screen === 'versusEnd') startVersus();
    else if (state.screen === 'champion') newRun();
    else if (state.screen === 'draw') chooseDrawPenalty();
    else if (state.screen === 'penEnd') startPenalty(state.penContext, state.penKind);
  }

  // 常规时间平局：弹出二选一
  function enterDrawChoice() {
    state.screen = 'draw';
    state.primary = 'drawPenalty';
    clearInput();
    fillDraw();
    showPanel('draw');
    lastTime = 0; acc = 0;
  }

  function chooseGolden() {
    if (state.screen !== 'draw') return;
    state.screen = 'playing';
    state.golden = true;
    state.flash = 0.45;
    hidePanels();
    clearInput();
    lastTime = 0; acc = 0;
  }

  function chooseDrawPenalty() {
    if (state.screen !== 'draw') return;
    const ctx = state.mode === 'versus' ? 'versusMatch' : 'soloMatch';
    // 两种平局后的点球大战都是踢五防五（分块罚球）：双人 P1 连罚 5 球再 P2 连罚 5 球；
    // 单人征程你先罚 5 球（AI 守门）再守 5 球（AI 主罚），战平进入突然死亡
    startPenalty(ctx, 'duel');
  }
  // ======================================================================
  // 八、点球大战（单人守门挑战 / 踢五防五点球：双人 & 单人征程平局后）
  //   · kind='solo'：单人守门挑战（含比赛中 AI 主罚、玩家守门）——玩家只守门，AI 连罚最多 5 球，阻止 3 球胜；
  //   · kind='duel'：踢五防五（分块罚球）——先罚方连罚 5 球（对方守 5 球），再换对方连罚 5 球；
  //     5 : 5 战平后进入突然死亡（双方各罚 1 球为一轮）。双人对战 / 单人征程平局后的点球大战都用它。
  // ======================================================================
  const pen = {
    active: false,
    context: 'standalone',      // standalone | soloMatch | versusMatch | match
    kind: 'solo',               // solo：只守门（AI 主罚）；duel：踢五防五分块罚球
    phase: 'penReady',          // penReady | penFlight | penResult | penOver
    round: 0, leg: 0, shooterTeam: 0, keeperTeam: 1, sudden: false,
    t: 0, shotT: 0, resultT: 0, resultHold: PEN_RESULT_HOLD,
    aimY: CY,
    aiGoals: 0, aiSaves: 0,     // 单人模式：AI 进球数 / 玩家阻止进球数（含 AI 罚失）
    goals: [0, 0], attempts: [0, 0], saves: [0, 0],
    histCount: 0,
    histShooter: new Uint8Array(48), histResult: new Uint8Array(48),
    histRound: new Uint8Array(48), histLeg: new Uint8Array(48), histCaught: new Uint8Array(48),
    lastResult: 0, lastText: '', lastSub: '', lastCaught: false,
    aiTargetY: CY, aiKickAt: 1.05, aiPicked: false, auto: false,
    runStartX: 0, runDustT: 0, keeperStayT: 0,
    // 双人助跑：running=正在从远处助跑，runT=已助跑时长；不用蓄力（力度固定），方向不提前锁定，
    // 触球瞬间才按当时上/下操作计算（aimLockY 仅为调试覆盖）
    running: false, runT: 0, aimLockY: null,
    // 比赛中的点球判罚（context='match'）：returnMode=回到哪种比赛，matchShooter=主罚球队，
    // aiKeeper=门将由 AI 把守（单人征程玩家主罚 / 单人点球大战玩家的 5 球），soloHuman=玩家用单人键位（主罚或守门），
    // aiShooter=AI 自动助跑射门（单人守门挑战 / 单人点球大战 AI 的 5 球 / 比赛中 AI 主罚）
    returnMode: 'solo', matchShooter: -1, aiKeeper: false, soloHuman: false, aiShooter: false,
    // AI 门将：aiReact=出脚后的反应延迟计时，aiActed=本次射门是否已做出扑救判断，aiSway=射门前轻晃相位，aiReadY=读到的落点
    aiReact: 0, aiActed: false, aiSway: 0, aiReadY: CY,
    winner: -1, decided: false,
    stats: {
      p1Goals: 0, p1Att: 0, p2Goals: 0, p2Att: 0, p1Saves: 0, p2Saves: 0,
      aiGoals: 0, aiAtt: 0, playerSaves: 0, catches: 0, parries: 0, misses: 0,
    },
  };

  function penShooter() { return players[pen.shooterTeam * TEAM_N + 3]; }
  function penKeeper() { return players[pen.keeperTeam * TEAM_N + 4]; }
  function penSpotX(team) { return team === 0 ? FR - PEN_SPOT : FIELD.x + PEN_SPOT; }

  // 踢五防五（分块罚球）：先罚方（主队 / P1 / 玩家）连罚 5 球，再由对方连罚 5 球；
  // 5 : 5 战平后进入突然死亡，双方各罚 1 球为一轮（每轮谁先罚由主队 / P1 / 玩家先罚）。
  function duelNextShooter() {
    const a0 = pen.attempts[0], a1 = pen.attempts[1];
    if (a0 < 5) return 0;
    if (a1 < 5) return 1;
    return a0 === a1 ? 0 : 1;
  }

  // 胜负判定：先罚方的 5 球一定全部踢完（期间分不出胜负）；后罚方的 5 球期间按「剩余球数追不回来」提前锁定；
  // 5 : 5 后突然死亡，双方各罚完 1 球且比分不同即分胜负。
  function duelDecide() {
    const a0 = pen.attempts[0], a1 = pen.attempts[1], g0 = pen.goals[0], g1 = pen.goals[1];
    if (a0 < 5 || a1 < 5) {
      if (a0 === 5) {
        if (g1 > g0) return 1;
        if (g0 > g1 + (5 - a1)) return 0;
      }
      return -1;
    }
    if (a0 === a1 && g0 !== g1) return g0 > g1 ? 0 : 1;
    return -1;
  }

  function penaltySummaryLine() {
    const p = pen.stats;
    if (pen.context === 'match') {
      const nm = pen.shooterTeam === 0 ? (pen.returnMode === 'versus' ? 'P1 ' + TEAM0 : TEAM0) : (pen.returnMode === 'versus' ? 'P2 ' : '') + state.cfg.opp;
      return '点球判罚 · ' + nm + ' 主罚 · 当前比分 ' + state.score[0] + ' : ' + state.score[1];
    }
    if (pen.kind === 'solo') {
      const done = pen.aiGoals + pen.aiSaves;
      return '点球大战 · 第 ' + Math.min(5, done + 1) + '/5 轮 · 阻止进球 ' + pen.aiSaves + ' · AI 进球 ' + pen.aiGoals;
    }
    const soloM = pen.context === 'soloMatch';
    const l0 = soloM ? '你' : 'P1', l1 = soloM ? 'AI' : 'P2';
    const rn = pen.sudden ? '突然死亡第 ' + (pen.round - 4) + ' 轮' : (pen.leg === 0 ? l0 : l1) + ' 连罚 第 ' + Math.min(5, pen.round + 1) + '/5 球';
    return '点球大战（踢五防五）· ' + rn + ' · ' + l0 + ' ' + pen.goals[0] + ' : ' + pen.goals[1] + ' ' + l1 + ' · 命中率 ' + p.p1Goals + '/' + p.p1Att + ' vs ' + p.p2Goals + '/' + p.p2Att;
  }

  function startPenalty(context, kind) {
    state.penContext = context;
    state.penKind = kind;
    state.mode = 'penalty';
    state.phase = 'penReady';
    state.winner = -1;
    if (context !== 'match') state.golden = false;
    state.charging = false; state.charge = 0;
    state.charging2 = false; state.charge2 = 0;
    state.flash = 0; state.shake = 0; state.zoomPunch = 0;
    state.eventT = 0; state.eventText = '';
    state.penNote = '';
    if (context === 'standalone') {
      state.cfg = makePenCfg(kind, state.difficulty);
      state.score[0] = 0; state.score[1] = 0;
      state.timeLeft = 0;
      state.matchCoins = 0;
      state.round = 0;
      resetMatchStats();
    }
    applyTeamColors();
    resetParticles();
    clearFieldSkills();
    clearCooldowns();
    for (let i = 0; i < TEAM_SIZE; i++) resetPlayerStatus(players[i]);

    pen.active = true;
    pen.context = context; pen.kind = kind;
    if (context !== 'match') {
      pen.returnMode = 'solo'; pen.matchShooter = -1; pen.aiKeeper = false; pen.aiShooter = false;
      pen.soloHuman = context === 'soloMatch';     // 单人征程平局后的点球大战：玩家既主罚也守门，全程用单人键位
    }
    state.penSoloHuman = !!pen.soloHuman;
    pen.round = 0; pen.leg = 0; pen.sudden = false;
    pen.aiGoals = 0; pen.aiSaves = 0;
    pen.goals[0] = 0; pen.goals[1] = 0;
    pen.attempts[0] = 0; pen.attempts[1] = 0;
    pen.saves[0] = 0; pen.saves[1] = 0;
    pen.histCount = 0;
    pen.lastResult = 0; pen.lastText = ''; pen.lastSub = ''; pen.lastCaught = false;
    pen.winner = -1; pen.decided = false;
    pen.stats.p1Goals = 0; pen.stats.p1Att = 0; pen.stats.p2Goals = 0; pen.stats.p2Att = 0;
    pen.stats.p1Saves = 0; pen.stats.p2Saves = 0;
    pen.stats.aiGoals = 0; pen.stats.aiAtt = 0; pen.stats.playerSaves = 0;
    pen.stats.catches = 0; pen.stats.parries = 0; pen.stats.misses = 0;

    state.screen = 'playing';
    hidePanels();
    clearInput();
    // 比赛中禁区判罚延续裁判介入时的镜头，平滑推到点球视角，避免画面跳切
    cam.snap = context !== 'match';
    lastTime = 0; acc = 0;
    setupPenaltyKick();
  }

  // 比赛中禁区内犯规判罚点球：被犯规球队主罚，只踢这一脚，结束后回到原比赛。
  //  · 单人征程：玩家主罚（单人键位助跑，对方门将 AI 根据来球扑救）；或 AI 主罚、玩家守门；
  //  · 双人对战：被犯规一方按键助跑主罚，另一方操控门将扑救。
  function startMatchPenalty(shooterTeam) {
    if (state.mode === 'penalty' || (state.phase !== 'play' && state.phase !== 'foul') || state.screen !== 'playing') return;
    const returnMode = state.mode;                 // 'solo' | 'versus'
    const humanShoots = returnMode === 'solo' && shooterTeam === 0;
    pen.returnMode = returnMode;
    pen.matchShooter = shooterTeam;
    pen.soloHuman = humanShoots;
    pen.aiKeeper = humanShoots;                    // 单人征程玩家主罚：对方门将由 AI 把守，会按来球落点起跳扑救
    state.phase = 'play';
    state.pendingPenalty = -1;
    foul.active = false;
    startPenalty('match', (returnMode === 'versus' || humanShoots) ? 'duel' : 'solo');
    // 与裁判鸣哨时的提示保持同一句话，衔接进点球画面时不闪烁
    showEvent('犯规，点球', true);
  }

  function setupPenaltyKick() {
    pen.phase = 'penReady';
    pen.t = 0; pen.shotT = 0; pen.resultT = 0;
    pen.aimY = CY;
    pen.running = false; pen.runT = 0; pen.runDustT = 0; pen.aimLockY = null;
    pen.lastResult = 0; pen.lastText = ''; pen.lastSub = ''; pen.lastCaught = false;
    pen.keeperStayT = 0;
    pen.aiReact = 0; pen.aiActed = false; pen.aiSway = 0; pen.aiReadY = CY;
    pen.auto = false;
    if (pen.context === 'match') {
      pen.shooterTeam = pen.matchShooter; pen.keeperTeam = 1 - pen.matchShooter;
    } else if (pen.kind === 'solo') {
      pen.shooterTeam = 1; pen.keeperTeam = 0;
      pen.round = pen.aiGoals + pen.aiSaves;
    } else {
      // 踢五防五：先罚方连罚 5 球（中途不换边），再换对方连罚 5 球；5 : 5 后突然死亡每轮双方各罚 1 球
      const st = duelNextShooter();
      pen.shooterTeam = st; pen.keeperTeam = 1 - st;
      pen.leg = st;
      pen.round = pen.attempts[st];
      pen.sudden = pen.attempts[0] >= 5 && pen.attempts[1] >= 5;
    }
    // 谁在踢 / 谁在守：AI 自动射手（单人守门挑战、单人点球大战 AI 的 5 球、比赛中 AI 主罚）；AI 门将（单人点球大战玩家的 5 球）
    pen.aiShooter = pen.kind === 'solo' || (pen.context === 'soloMatch' && pen.shooterTeam === 1);
    if (pen.context === 'soloMatch') pen.aiKeeper = pen.shooterTeam === 0;
    const shooter = penShooter(), keeper = penKeeper();
    const dir = attackDir(pen.shooterTeam);
    const gx = attackGoalX(pen.shooterTeam);
    const spot = penSpotX(pen.shooterTeam);

    // 射手退到点球点后方远处（球后 22 + PEN_RUN_BACK）：按键后从远处助跑冲上来踢
    shooter.x = spot - dir * (PEN_RUN_BACK + 22); shooter.y = CY; shooter.vx = 0; shooter.vy = 0;
    shooter.dirX = dir; shooter.dirY = 0; shooter.face = dir;
    shooter.pickupCd = 0; shooter.kickT = 0; shooter.flash = 0; shooter.decideT = 0;
    shooter.diveState = 0; shooter.downT = 0; shooter.reactT = 0;
    shooter.dashT = 0; shooter.slideT = 0; shooter.stunT = 0; shooter.ramT = 0;
    resetPlayerStatus(shooter);
    pen.runStartX = shooter.x;

    keeper.x = gx - dir * 34; keeper.y = CY; keeper.vx = 0; keeper.vy = 0;
    keeper.dirX = -dir; keeper.dirY = 0; keeper.face = -dir;
    keeper.diveState = 0; keeper.diveT = 0; keeper.downT = 0; keeper.reactT = 0;
    keeper.pickupCd = 0; keeper.holdT = 0; keeper.flash = 0; keeper.kickT = 0; keeper.gkDecided = false;

    ball.owner = null; ball.x = spot; ball.y = CY; ball.vx = 0; ball.vy = 0;
    ball.isShot = false; ball.shotFresh = false; ball.speed2 = 0;
    ball.power = 0; ball.powerT = 0; ball.parryT = 0; ball.fxAcc = 0; ball.powerStrike = false;
    ball.homingT = 0; ball.homingX = 0; ball.homingY = 0;
    ball.trailLen = 0; ball.trailHead = 0; ball.lastTeam = pen.shooterTeam; ball.lastTouch = null;
    ball.passTo = -1;

    if (pen.aiShooter) {
      // AI 射手在助跑开始前就定好本轮目标（不会偷看玩家门将的移动）
      pen.aiPicked = true;
      const r = rng();
      if (r < 0.30) pen.aiTargetY = CY + (rng() - 0.5) * 36;
      else {
        const top = rng() < 0.5;
        const mag = 76 + rng() * 34;
        pen.aiTargetY = top ? CY - mag : CY + mag;
      }
      pen.aiKickAt = PEN_RUN_TIME + 0.34 + rng() * 0.26;   // 先站定片刻，再用 0.70 秒从远处助跑上来起脚
    } else {
      pen.aiPicked = false;
    }
    clearInput();
    state.charging = false; state.charge = 0; state.charging2 = false; state.charge2 = 0;
    cam.snap = true;
  }

  // 点球固定力度射门：方向由 targetY 决定；力度不再由玩家选择（PEN_SHOT_SPEED），
  // 从点球点到门线约 0.27 秒，门将必须提前判断/猜方向才扑得到，看清再反应已经来不及。
  function penKick(targetY) {
    if (pen.phase !== 'penReady') return;
    const shooter = penShooter();
    const dir = attackDir(pen.shooterTeam);
    const gx = attackGoalX(pen.shooterTeam);
    const spot = penSpotX(pen.shooterTeam);
    const dx = gx - ball.x, dy = targetY - ball.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const err = pen.aiShooter ? state.cfg.penErr : 0.024;
    const ang = (rng() - 0.5) * err;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const nx = dx / d, ny = dy / d;
    const sp = PEN_SHOT_SPEED;

    shooter.x = spot - dir * 8; shooter.y = CY; shooter.vx = 0; shooter.vy = 0; shooter.dirY = 0;
    ball.owner = null;
    ball.vx = (nx * cos - ny * sin) * sp;
    ball.vy = (nx * sin + ny * cos) * sp;
    ball.lastTeam = pen.shooterTeam; ball.lastTouch = shooter;
    ball.isShot = true; ball.shotFresh = true;
    ball.power = PEN_SHOT_POWER; ball.powerT = 0; ball.parryT = 0; ball.fxAcc = 0;
    ball.trailLen = 0; ball.trailHead = 0;
    shooter.kickT = 0.28; shooter.flash = 0.25; shooter.pickupCd = 0.6;
    pen.phase = 'penFlight'; pen.shotT = 0;
    pen.running = false; pen.runT = 0;
    if (pen.aiKeeper) {
      // AI 门将：球出脚后才开始反应，按难度延迟后根据来球落点决定扑向哪侧 / 站定封中路
      pen.aiReact = (state.cfg && typeof state.cfg.penReact === 'number') ? state.cfg.penReact : PEN_AI_REACT_DEF;
      pen.aiActed = false; pen.aiSway = 0;
    }
    state.zoomPunch = Math.max(state.zoomPunch, 0.02);
    state.shake = Math.max(state.shake, 6);
    spawnKick(ball.x, ball.y, 8);
    playFx('shot');
  }

  function registerPenGoal() {
    playFx('goal');
    const shooterTeam = pen.shooterTeam;
    const gx = attackGoalX(shooterTeam);
    pen.lastResult = 1;
    pen.lastText = 'GOAL!';
    pen.lastSub = (pen.context === 'match' && pen.returnMode === 'solo')
      ? (shooterTeam === 0 ? TEAM0 + ' 点球罚进！' : state.cfg.opp + ' 点球罚进！')
      : (shooterTeam === 0 ? 'P1 · 蓝鲸 FC' : 'P2 · ' + state.cfg.opp) + ' 罚进！';
    pen.lastCaught = false;
    state.flash = 0.75; state.shake = 11; state.zoomPunch = 0.045;
    spawnRing(gx, ball.y, 14, 150, 0.55, shooterTeam === 0 ? '#fde047' : '#fecaca', 7);
    spawnConfetti(shooterTeam);
    finishPenaltyKick(1, false);
  }

  function registerPenSave(caught) {
    pen.lastResult = caught ? 3 : 2;
    pen.lastText = caught ? '抱住啦！' : '扑出！';
    pen.lastSub = caught ? '门将稳稳把球没收，没给补射机会' : (pen.context === 'match' ? '门将把球挡出，比赛继续' : '门将把球挡出，倒地后还在起身');
    pen.lastCaught = caught;
    state.shake = Math.max(state.shake, 8);
    state.flash = Math.max(state.flash, 0.18);
    finishPenaltyKick(caught ? 3 : 2, caught);
  }

  function registerPenMiss(text) {
    pen.lastResult = 4;
    pen.lastText = text || '偏出！';
    pen.lastSub = '这脚没能命中门框范围';
    pen.lastCaught = false;
    finishPenaltyKick(4, false);
  }

  function finishPenaltyKick(result, caught) {
    const isGoal = result === 1;
    const s = pen.shooterTeam, k = pen.keeperTeam;
    const idx = pen.histCount;
    if (idx < 48) {
      pen.histShooter[idx] = s;
      pen.histResult[idx] = result;
      pen.histRound[idx] = pen.round;
      pen.histLeg[idx] = pen.leg;
      pen.histCaught[idx] = caught ? 1 : 0;
      pen.histCount++;
    }
    if (pen.context === 'match') {
      // 比赛中的单次点球判罚：只记这一脚的数据，不进入五轮制胜负计算
      if (s === 0) {
        pen.stats.p1Att++;
        if (isGoal) pen.stats.p1Goals++;
        else if (result === 2 || result === 3) { pen.stats.p2Saves++; if (caught) pen.stats.catches++; else pen.stats.parries++; }
        else pen.stats.misses++;
      } else {
        pen.stats.p2Att++;
        if (isGoal) pen.stats.p2Goals++;
        else if (result === 2 || result === 3) { pen.stats.p1Saves++; if (caught) pen.stats.catches++; else pen.stats.parries++; }
        else pen.stats.misses++;
      }
      pen.winner = -1; pen.decided = false;
      pen.phase = 'penResult';
      pen.resultT = 0;
      return;
    }
    if (pen.kind === 'solo') {
      pen.stats.aiAtt++;
      if (isGoal) {
        pen.aiGoals++; pen.stats.aiGoals++; pen.goals[1]++; pen.attempts[1]++;
      } else {
        pen.aiSaves++; pen.attempts[1]++;
        if (result === 2 || result === 3) {
          pen.saves[0]++; pen.stats.playerSaves++;
          if (caught) pen.stats.catches++; else pen.stats.parries++;
        } else {
          pen.stats.misses++;
        }
      }
      pen.round = pen.aiGoals + pen.aiSaves;
      const done = pen.round;
      if (pen.aiGoals >= 3) pen.winner = 1;
      else if (pen.aiSaves >= 3) pen.winner = 0;
      else if (done >= 5) pen.winner = pen.aiSaves > pen.aiGoals ? 0 : 1;
    } else {
      pen.attempts[s]++;
      if (isGoal) pen.goals[s]++;
      else pen.saves[k]++;
      if (s === 0) {
        pen.stats.p1Att++;
        if (isGoal) pen.stats.p1Goals++;
        else if (result === 2 || result === 3) { pen.stats.p2Saves++; if (caught) pen.stats.catches++; else pen.stats.parries++; }
        else pen.stats.misses++;
      } else {
        pen.stats.p2Att++;
        if (isGoal) pen.stats.p2Goals++;
        else if (result === 2 || result === 3) { pen.stats.p1Saves++; if (caught) pen.stats.catches++; else pen.stats.parries++; }
        else pen.stats.misses++;
      }
      pen.winner = duelDecide();
    }
    pen.decided = pen.winner >= 0;
    pen.phase = 'penResult';
    pen.resultT = 0;
  }

  // 比赛中的点球判罚结束：把结果写回比分并恢复原比赛
  //  · 罚进 → 主罚队 +1 分（金球加时直接结束比赛），否则被进球方开球；
  //  · 被扑出 → 球被门将挡回场内，比赛继续进行（可补射）；
  //  · 被没收 / 罚失 → 门将拿球（球门球）重新开球。
  function finishMatchPenalty() {
    const shooterTeam = pen.shooterTeam, keeperTeam = pen.keeperTeam;
    const res = pen.lastResult;                    // 1 进球 / 2 扑出 / 3 没收 / 4 罚失
    const mode = pen.returnMode || 'solo';
    const keeper = penKeeper();
    pen.active = false;
    pen.phase = 'penOver';
    state.mode = mode;
    state.phase = 'play';
    state.phaseT = 0;
    state.tick = 0;
    state.gkReleaseT = 0;
    state.charging = false; state.charge = 0;
    state.charging2 = false; state.charge2 = 0;
    state.penSoloHuman = false;
    state.pendingPenalty = -1; state.aiFoulPlan = -1;
    // 清掉点球场景里留下的僵直 / 倒地 / 滑铲 / 飞身状态，回到比赛后所有人都能立刻正常行动
    for (let i = 0; i < TEAM_SIZE; i++) {
      const p = players[i];
      p.stunT = 0; p.downT = 0; p.slideT = 0; p.dashT = 0; p.slideHit = false;
      p.ramT = 0; p.ramHitMask = 0;
      p.pickupCd = 0; p.tackleCd = 0; p.shieldT = 0; p.flash = 0; p.kickT = 0;
      p.reactT = 0; p.gkDecided = false; p.diveState = 0; p.diveT = 0; p.diveDir = 0;
      p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0;
      resetPlayerStatus(p);
    }
    clearFieldSkills();
    clearInput();
    if (res === 1) {
      state.score[shooterTeam] += 1;
      state.winner = shooterTeam;
      if (mode === 'solo' && shooterTeam === 0) { state.coins += GOAL_COINS; state.matchCoins += GOAL_COINS; }
      afterGoal();
      return;
    }
    if (res === 3 || res === 4) {
      // 门将没收 / 射门罚失：门将持球（球门球）重新开球，由门将把球分出去
      ball.owner = keeper;
      ball.x = keeper.x; ball.y = keeper.y;
      ball.vx = 0; ball.vy = 0; ball.speed2 = 0;
      ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.parryT = 0; ball.fxAcc = 0; ball.powerStrike = false;
      ball.trailLen = 0; ball.trailHead = 0;
      ball.lastTeam = keeperTeam; ball.lastTouch = keeper;
      keeper.holdT = 0.55; keeper.diveState = 0; keeper.downT = 0; keeper.reactT = 0; keeper.gkDecided = false;
      return;
    }
    // 被扑出：球已被门将挡回场内，保持当前位置与速度，双方继续争抢（补射）
    ball.owner = null; ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.parryT = 0; ball.powerStrike = false;
    ball.x = clamp(ball.x, FIELD.x + 36, FR - 36);
    ball.y = clamp(ball.y, FIELD.y + 36, FB - 36);
  }

  function advancePenalty() {
    if (pen.context === 'match') { finishMatchPenalty(); return; }
    if (pen.winner >= 0) { endPenalty(pen.winner); return; }
    // 下一脚由谁主罚、第几球都在 setupPenaltyKick 里按已罚球数/比分重新推算（踢五防五：同一段内不换人）
    setupPenaltyKick();
  }

  function endPenalty(winner) {
    pen.phase = 'penOver';
    pen.winner = winner;
    state.winner = winner;
    state.penSoloHuman = false;
    clearInput();
    const s = pen.stats;
    if (pen.context === 'standalone') {
      state.screen = 'penEnd';
      state.primary = 'penAgain';
      fillPenEnd();
      showPanel('penEnd');
      return;
    }
    if (pen.context === 'soloMatch') {
      state.mode = 'solo';
      const sd = pen.sudden ? ' · 突然死亡' : '';
      if (winner === 0) state.penNote = '点球大战（踢五防五' + sd + '）：蓝鲸 FC 点球 ' + pen.goals[0] + ' : ' + pen.goals[1] + ' ' + state.cfg.opp + '，你扑出 ' + s.p1Saves + ' 球，晋级！';
      else state.penNote = '点球大战（踢五防五' + sd + '）：' + state.cfg.opp + ' 点球 ' + pen.goals[1] + ' : ' + pen.goals[0] + ' 蓝鲸 FC，你扑出 ' + s.p1Saves + ' 球，惜败';
      finishSoloOutcome(winner === 0);
      return;
    }
    state.mode = 'versus';
    state.winner = winner;
    state.phase = 'ended';
    state.penNote = '点球大战（踢五防五）：P1 蓝鲸 FC ' + pen.goals[0] + ' : ' + pen.goals[1] + ' P2 ' + state.cfg.opp + '（P1 扑救 ' + s.p1Saves + ' · P2 扑救 ' + s.p2Saves + '）' + (pen.sudden ? ' · 突然死亡' : '');
    state.screen = 'versusEnd';
    fillVersus();
    showPanel('versus');
  }

  function stepPenBall(dt) {
    const owner = ball.owner;
    if (owner) {
      const lerp = Math.min(1, 16 * dt);
      ball.x += (owner.x + owner.dirX * 22 - ball.x) * lerp;
      ball.y += (owner.y + owner.dirY * 22 - ball.y) * lerp;
      ball.speed2 = 0; ball.trailLen = 0; ball.powerT = 0;
      return;
    }
    const prevX = ball.x, prevY = ball.y;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    const damp = Math.exp(-PEN_BALL_DAMP * dt);
    ball.vx *= damp; ball.vy *= damp;
    ball.speed2 = ball.vx * ball.vx + ball.vy * ball.vy;
    ball.rot += Math.sqrt(ball.speed2) * dt * 0.022;
    if (ball.powerT > 0) ball.powerT = Math.max(0, ball.powerT - dt);
    if (ball.parryT > 0) ball.parryT = Math.max(0, ball.parryT - dt);

    ball.trailX[ball.trailHead] = ball.x;
    ball.trailY[ball.trailHead] = ball.y;
    ball.trailHead = (ball.trailHead + 1) % TRAIL_N;
    if (ball.trailLen < TRAIL_N) ball.trailLen++;

    if (ball.powerT > 0 && ball.speed2 > 200000) {
      ball.fxAcc += dt;
      if (ball.fxAcc > 0.022) {
        ball.fxAcc = 0;
        const sp = Math.sqrt(ball.speed2) || 1;
        const nx = ball.vx / sp, ny = ball.vy / sp;
        const px = -ny, py = nx;
        const off = (vrng() - 0.5) * 18;
        emitParticle(ball.x - nx * 12 + px * off, ball.y - ny * 12 + py * off,
          -nx * (120 + vrng() * 160) + px * (vrng() - 0.5) * 90, -ny * (120 + vrng() * 160) + py * (vrng() - 0.5) * 90,
          0.20 + vrng() * 0.14, 2.5 + vrng() * 2, vrng() < 0.5 ? '#fdba74' : '#fef08a', 0, false, true);
      }
    }

    if (pen.phase === 'penFlight') {
      const gk = penKeeper();
      if (ball.isShot) {
        // 固定高速点球每帧飞约 18 像素：除当前球位外，再沿本帧位移回测两个更早的位置，
        // 避免球在越过门线那一帧「穿过」站在门前的门将（站桩封中路 / 猜对方向后起身封角都更稳定）
        let saved = checkGkSave(gk);
        for (let k = 1; k <= 2 && !saved; k++) {
          const f = 1 - k * 0.3;
          saved = checkGkSave(gk, prevX + (ball.x - prevX) * f, prevY + (ball.y - prevY) * f);
        }
        if (saved) {
          if (ball.owner !== null) registerPenSave(true);
          else registerPenSave(false);
          return;
        }
      }
      const gx = attackGoalX(pen.shooterTeam);
      const rightGoal = pen.shooterTeam === 0;
      const crossed = rightGoal ? (ball.x + BALL_R >= gx) : (ball.x - BALL_R <= gx);
      if (crossed) {
        if (ball.y > GOAL_TOP + 3 && ball.y < GOAL_BOT - 3) {
          registerPenGoal();
          return;
        }
        const nearTop = Math.abs(ball.y - GOAL_TOP) <= BALL_R + 9;
        const nearBot = Math.abs(ball.y - GOAL_BOT) <= BALL_R + 9;
        if (nearTop || nearBot) {
          ball.x = rightGoal ? gx - BALL_R : gx + BALL_R;
          ball.vx = rightGoal ? -Math.abs(ball.vx) * 0.42 : Math.abs(ball.vx) * 0.42;
          ball.vy += (nearTop ? -1 : 1) * 190;
          registerPenMiss('中柱！');
          return;
        }
      }
      // 越过球门线很远（按射门方向判断左右）或飞出上下边线 → 偏出
      const past = rightGoal ? (ball.x > gx + 130) : (ball.x < gx - 130);
      if (past || ball.y < FIELD.y - 34 || ball.y > FB + 34) {
        registerPenMiss('偏出！');
        return;
      }
      if (pen.shotT > 2.0 || (ball.speed2 < 8000 && pen.shotT > 0.5)) {
        registerPenMiss('偏出！');
      }
    }
  }

  // 双人点球：触球瞬间的射门方向 —— 只依据此刻的上/下按键或球员朝向，不提前锁定（隐藏瞄准指示）
  function duelRunAim(sUp, sDown, shooter) {
    if (pen.aimLockY !== null) return clamp(pen.aimLockY, GOAL_TOP + 14, GOAL_BOT - 14);
    let aim = sDown ? 1 : sUp ? -1 : 0;
    if (aim === 0) aim = clamp(shooter.dirY, -1, 1);
    return clamp(CY + aim * (GOAL_HALF - 16), GOAL_TOP + 14, GOAL_BOT - 14);
  }

  // 助跑节奏：二次曲线加速（前慢后快），冲到球前正好全速起脚
  function penRunEase(t) { return t * t; }
  // 助跑脚步扬尘：每 0.085 秒在脚后跟处带起一小团草屑 / 尘土，让「从远处跑过来」看得见
  function penRunDust(shooter, dir, dt) {
    pen.runDustT -= dt;
    if (pen.runDustT <= 0) {
      pen.runDustT = 0.085;
      spawnDust(shooter.x - dir * 7, shooter.y + 4, 1);
    }
  }

  // 点球 AI 门将（单人征程玩家主罚时，含比赛中点球判罚与平局后点球大战玩家的 5 球）：
  //  · 射门前站在门线中间轻微晃动，不提前偷看玩家选的方向；
  //  · 出脚后经过反应延迟（难度：轻松 0.12s / 标准 0.10s / 挑战 0.08s）读取来球轨迹，
  //    按当前难度以一定概率读对方向（轻松 32% / 标准 48% / 挑战 64%）：
  //      - 读对：扑向来球落点一侧；读成中路：原地站定用身体封堵；
  //      - 读错：扑向另一侧（或愣在中路），给玩家留出破门机会；
  //  · 射门明显偏出时不扑。每次射门只做一次判断，绝不无反应地站着看球入网。
  function stepPenKeeperAI(keeper, dt) {
    if (pen.phase === 'penReady') {
      pen.aiSway += dt;
      if (keeper.diveState === 0) {
        const ty = CY + Math.sin(pen.aiSway * 2.6) * 6;
        keeper.y += (ty - keeper.y) * Math.min(1, 7 * dt);
      }
      return;
    }
    if (pen.phase !== 'penFlight' || keeper.diveState !== 0 || pen.aiActed) return;
    if (pen.aiReact > 0) { pen.aiReact -= dt; return; }
    if (!(ball.isShot && ball.owner === null)) return;
    const ownX = ownGoalX(pen.keeperTeam), inward = attackDir(pen.keeperTeam);
    const vIn = -(ball.vx * inward);               // 朝本方球门的来速
    if (!(vIn > 80)) return;
    const rem = (ball.x - ownX) * inward;          // 球到门线还剩的纵深
    if (!(rem > 0)) return;
    const k = PEN_BALL_DAMP;
    const frac = k * rem / vIn;
    if (frac >= 0.96) return;                      // 球到门前几乎停下：不起跳，等它滚过来
    const crossGoal = ball.y + ball.vy * (rem / vIn);   // 阻力下轨迹仍是直线：过门线时的落点
    if (crossGoal < GOAL_TOP - 26 || crossGoal > GOAL_BOT + 26) { pen.aiActed = true; return; }   // 明显偏出：不扑
    pen.aiActed = true;
    const remK = (ball.x - keeper.x) * inward;     // 球到门将身前平面还剩的纵深
    const crossK = remK > 0 ? ball.y + ball.vy * (remK / vIn) : crossGoal;
    const readP = (state.cfg && typeof state.cfg.penRead === 'number') ? state.cfg.penRead : PEN_AI_READ_DEF;
    let guessY;
    if (rng() < readP) {
      guessY = crossK + (rng() * 2 - 1) * 18;                       // 读对方向：小误差
    } else if (rng() < 0.7) {
      guessY = 2 * CY - crossK + (rng() * 2 - 1) * 24;              // 读反方向：扑向另一侧
    } else {
      guessY = CY + (rng() * 2 - 1) * 14;                           // 读成中路：愣在原地
    }
    pen.aiReadY = guessY;
    const off = guessY - keeper.y;
    if (Math.abs(off) < PEN_AI_CENTER) {
      // 读成中路：原地站定用身体封堵（站扑）
      pen.keeperStayT = 0.24; keeper.flash = 0.3;
      return;
    }
    const dir = off > 0 ? 1 : -1;
    const target = clamp(keeper.y + clamp(guessY - keeper.y, -PEN_DIVE_REACH, PEN_DIVE_REACH), GOAL_TOP - 2, GOAL_BOT + 2);
    startGkDive(keeper, dir, target, PEN_DIVE_TIME, PEN_DOWN_TIME);
  }

  function stepPenalty(dt) {
    const shooter = penShooter(), keeper = penKeeper();
    if (shooter.kickT > 0) shooter.kickT -= dt;
    if (shooter.flash > 0) shooter.flash -= dt;
    if (keeper.kickT > 0) keeper.kickT -= dt;
    if (keeper.flash > 0) keeper.flash -= dt;
    if (pen.keeperStayT > 0) pen.keeperStayT -= dt;
    const running = pen.phase === 'penReady' && pen.running;
    const soloRunning = pen.phase === 'penReady' && pen.aiShooter && pen.t > pen.aiKickAt - PEN_RUN_TIME;
    // 助跑时加快摆腿频率，配合位移播放 4 帧跑动动画
    shooter.animT += dt * ((running || soloRunning) ? 2.7 : 1.0);
    keeper.animT += dt * 0.9;
    updateGkDive(keeper, dt);

    // 读取当前这一脚的输入：AI 主罚时玩家用单人键位守门；玩家用单人键位主罚（比赛判罚 / 单人点球大战玩家的 5 球）时 AI 守门；
    // 其余（双人对战 / 双人点球大战）按 P1 / P2 各自键位分攻守
    let sUp = false, sDown = false, sShoot = false, sTap = false;
    let kUp = false, kDown = false, diveK = false;
    if (pen.aiShooter) {
      kUp = keys.up; kDown = keys.down;
      diveK = edge.shootTap || edge.diveTap || (keys.pass && !edge.passPrevSolo);
    } else if (pen.soloHuman) {
      sUp = keys.up; sDown = keys.down; sShoot = keys.shoot; sTap = edge.shootTap;
    } else if (pen.shooterTeam === 0) {
      sUp = k1.up; sDown = k1.down; sShoot = k1.shoot; sTap = edge.shootTap;
      kUp = k2.up; kDown = k2.down;
      diveK = (k2.pass && !edge.passPrev2) || edge.shootTap2 || edge.diveTap;
    } else {
      sUp = k2.up; sDown = k2.down; sShoot = k2.shoot; sTap = edge.shootTap2;
      kUp = k1.up; kDown = k1.down;
      diveK = (k1.pass && !edge.passPrev) || edge.shootTap || edge.diveTap;
    }

    // 门将：AI 门将按来球自行判断扑救；真人门将射门前可沿门线移动，按住上/下 + 扑救键（或空格）飞身，不按方向则原地站扑
    if (pen.aiKeeper) {
      stepPenKeeperAI(keeper, dt);
    } else if ((pen.phase === 'penReady' || pen.phase === 'penFlight') && keeper.diveState === 0) {
      if (pen.phase === 'penReady') {
        const mv = (kDown ? 1 : 0) - (kUp ? 1 : 0);
        if (mv !== 0) {
          const keeperKeys = pen.aiShooter ? keys : (pen.keeperTeam === 0 ? k1 : k2);
          keeper.y = clamp(keeper.y + mv * keeperKeys.mag * 190 * dt, GOAL_TOP + 6, GOAL_BOT - 6);
          keeper.dirY = mv;
        }
      }
      if (diveK) {
        const dirY = (kDown ? 1 : 0) - (kUp ? 1 : 0);
        if (dirY !== 0) {
          const target = clamp(keeper.y + dirY * PEN_DIVE_REACH, GOAL_TOP - 2, GOAL_BOT + 2);
          startGkDive(keeper, dirY, target, PEN_DIVE_TIME, PEN_DOWN_TIME);
        } else {
          pen.keeperStayT = 0.20;
          keeper.flash = 0.3;
        }
      }
    }

    if (pen.phase === 'penReady') {
      pen.t += dt;
      if (pen.aiShooter) {
        // AI 射手先站在远处，到点后助跑 0.70 秒冲上来，触球即射（力度同样固定）
        const dir = attackDir(pen.shooterTeam);
        const runDur = Math.min(PEN_RUN_TIME, Math.max(0.22, pen.aiKickAt));
        const prog = clamp((pen.t - (pen.aiKickAt - runDur)) / runDur, 0, 1);
        const e = penRunEase(prog);
        const nx = pen.runStartX + dir * PEN_RUN_DIST * e;
        shooter.vx = (nx - shooter.x) / dt; shooter.vy = 0;
        shooter.x = nx; shooter.y = CY;
        if (prog > 0.04) penRunDust(shooter, dir, dt);
        if (pen.t >= pen.aiKickAt || pen.auto) {
          shooter.vx = 0; shooter.vy = 0;
          penKick(pen.aiTargetY);
        }
      } else {
        // 双人：只需按一下射门键 → 球员从远处助跑冲上来；不用蓄力（力度固定），
        // 助跑期间和触球前都不锁定方向、不显示任何瞄准，触球瞬间才按当时上/下操作定方向
        pen.aimY = duelRunAim(sUp, sDown, shooter);
        if (!pen.running) {
          if (sShoot || sTap) {
            pen.running = true; pen.runT = 0; pen.runDustT = 0;
            shooter.dirY = (sDown ? 1 : 0) - (sUp ? 1 : 0);
          }
        } else {
          pen.runT += dt;
          const dir = attackDir(pen.shooterTeam);
          const prog = clamp(pen.runT / PEN_RUN_TIME, 0, 1);
          const e = penRunEase(prog);
          const side = (sDown ? 1 : 0) - (sUp ? 1 : 0);
          const nx = pen.runStartX + dir * PEN_RUN_DIST * e;
          const ny = CY + side * 10 * e;
          shooter.vx = (nx - shooter.x) / dt; shooter.vy = (ny - shooter.y) / dt;
          shooter.x = nx; shooter.y = ny;
          shooter.dirX = dir; shooter.dirY = side * 0.3;
          shooter.face = dir;
          penRunDust(shooter, dir, dt);
          if (pen.runT >= PEN_RUN_TIME) {
            // —— 触球瞬间：方向由此刻的上/下操作（或朝向）决定；力度固定 ——
            const targetY = duelRunAim(sUp, sDown, shooter);
            shooter.vx = 0; shooter.vy = 0;
            penKick(targetY);
          }
        }
      }
    }

    if (pen.phase === 'penFlight') {
      pen.shotT += dt;
      stepPenBall(dt);
    } else if (pen.phase === 'penResult') {
      pen.resultT += dt;
      stepPenBall(dt);
      if (pen.resultT >= PEN_RESULT_HOLD) advancePenalty();
    }

    edge.shootTap = false; edge.shootTap2 = false; edge.diveTap = false;
    edge.passPrev = k1.pass; edge.passPrev2 = k2.pass;
    edge.passPrevSolo = keys.pass;
  }
  // ======================================================================
  // 九、像素精灵、球场背景与渲染
  // ======================================================================
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const bgCanvas = document.createElement('canvas');
  const bgCtx = bgCanvas.getContext('2d');
  const BG_SCALE = 2;
  const PX = 1.8;             // 1 个精灵像素 = 1.8 个世界像素
  const BALL_DRAW = 20 * 1.42;
  const sprites = [];
  const ballFrames = [];
  const drawOrder = [];
  for (let i = 0; i < TOTAL_PLAYERS; i++) drawOrder.push(i);
  let bgBuilt = false;

  const DIGIT_FONT = {
    '0': ['111', '101', '101', '101', '111'],
    '1': ['010', '110', '010', '010', '111'],
    '2': ['111', '001', '111', '100', '111'],
    '3': ['111', '001', '111', '001', '111'],
    '4': ['101', '101', '111', '001', '001'],
    '5': ['111', '100', '111', '001', '111'],
    '6': ['111', '100', '111', '101', '111'],
    '7': ['111', '001', '010', '010', '010'],
    '8': ['111', '101', '111', '101', '111'],
    '9': ['111', '101', '111', '001', '111'],
  };

  const BALL_MAP = [
    '.....dddd.....',
    '...ddwwwwdd...',
    '..dwwwwwwwwd..',
    '.dwwwkkkkwwwd.',
    '.dwwkwwwwkwwd.',
    'dwwwkwwwwkwwwd',
    'dwwwwkkkkwwwwd',
    'dwwwwkkkkwwwwd',
    'dwwwkwwwwkwwwd',
    '.dwwkwwwwkwwd.',
    '.dwwwkkkkwwwd.',
    '..dwwwwwwwwd..',
    '...ddggggdd...',
    '.....dddd.....',
  ];

  function newSpriteCanvas(w, h) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = false;
    return cv;
  }

  function drawPixelNumber(c, str, top, color) {
    c.fillStyle = color;
    const two = str.length > 1;
    for (let n = 0; n < str.length && n < 2; n++) {
      const rows = DIGIT_FONT[str.charAt(n)];
      if (!rows) continue;
      const ox = two ? 6 + n * 4 : 8;
      for (let y = 0; y < 5; y++) {
        const row = rows[y];
        for (let x = 0; x < 3; x++) if (row.charAt(x) === '1') c.fillRect(ox + x, 12 + top + y, 1, 1);
      }
    }
  }

  // 20×28 的低分辨率像素人形：头/头发、球衣+号码、短裤、球袜、双色球鞋、门将手套
  function paintHuman(c, kit, num, pose, ph, isGK) {
    const r = function (x, y, w, h, col) { c.fillStyle = col; c.fillRect(x, y, w, h); };
    let top = 0, legA = 0, legB = 0, armA = 0, armB = 0;
    if (pose === 'idle') top = ph ? 1 : 0;
    else if (pose === 'run') {
      const sw = ph === 0 ? 2 : ph === 1 ? 1 : ph === 2 ? -2 : -1;
      legA = sw; legB = -sw; armA = -sw; armB = sw; top = (ph & 1) ? 1 : 0;
    } else if (pose === 'kickWind') { legA = -2; legB = 1; armA = -2; armB = 1; }
    else if (pose === 'kickHit') { armA = -2; armB = 2; }
    else if (pose === 'gkReady') { armA = -1; armB = 1; top = 1; }
    else if (pose === 'gkUp') { armA = -3; armB = 3; }

    // 腿、球袜、双色球鞋
    if (pose === 'kickHit') {
      r(7, 21, 2, 5, kit.socks); r(7, 23, 2, 1, kit.shirt2);
      r(6, 26, 3, 1, kit.boots); r(9, 26, 1, 1, kit.boots2);
      r(10, 21, 4, 2, kit.socks); r(13, 22, 4, 2, kit.socks); r(16, 22, 3, 2, kit.boots); r(18, 22, 1, 2, kit.boots2);
    } else {
      r(7, 21, 2, 5, kit.socks); r(7, 23, 2, 1, kit.shirt2);
      r(6 + legA, 26, 3, 1, kit.boots); r(8 + legA, 26, 1, 1, kit.boots2);
      r(11, 21, 2, 5, kit.socks); r(11, 23, 2, 1, kit.shirt2);
      r(11 + legB, 26, 3, 1, kit.boots); r(13 + legB, 26, 1, 1, kit.boots2);
    }

    // 短裤
    r(6, 18 + top, 8, 2, kit.shorts);
    r(6, 20 + top, 3, 1, kit.shorts); r(11, 20 + top, 3, 1, kit.shorts);
    r(6, 18 + top, 1, 3, kit.shirt); r(13, 18 + top, 1, 3, kit.shirt);

    // 球衣躯干 + 侧条 + 领口 + 号码
    r(6, 10 + top, 8, 8, kit.shirt);
    r(6, 11 + top, 1, 6, kit.shirt2); r(13, 11 + top, 1, 6, kit.shirt2);
    r(8, 10 + top, 4, 1, kit.shirt2);
    drawPixelNumber(c, String(num), top, kit.text);

    // 手臂 / 手套
    if (pose === 'gkReady') {
      r(3, 12 + top, 3, 2, kit.shirt); r(2, 14 + top, 2, 2, kit.skin); r(1, 14 + top, 2, 3, kit.gloves);
      r(14, 12 + top, 3, 2, kit.shirt); r(16, 14 + top, 2, 2, kit.skin); r(17, 14 + top, 2, 3, kit.gloves);
    } else if (pose === 'gkUp') {
      r(3, 10 + top, 2, 4, kit.shirt); r(15, 10 + top, 2, 4, kit.shirt);
      r(3, 7 + top, 2, 3, kit.skin); r(15, 7 + top, 2, 3, kit.skin);
      r(3, 4 + top, 2, 3, kit.gloves); r(15, 4 + top, 2, 3, kit.gloves);
    } else {
      const la = Math.min(0, armA), lb = Math.min(0, armB);
      r(4, 11 + top + la, 2, 5, kit.shirt); r(4, 11 + top + la, 2, 1, kit.shirt2);
      r(4, 16 + top + la, 2, 2, kit.skin); r(4, 17 + top + la, 2, 1, isGK ? kit.gloves : kit.skin);
      r(14, 11 + top + lb, 2, 5, kit.shirt); r(14, 11 + top + lb, 2, 1, kit.shirt2);
      r(14, 16 + top + lb, 2, 2, kit.skin); r(14, 17 + top + lb, 2, 1, isGK ? kit.gloves : kit.skin);
    }

    // 脖子、脸、头发、眼睛
    r(8, 9 + top, 3, 1, kit.skin);
    r(6, 4 + top, 6, 5, kit.skin);
    r(6, 3 + top, 6, 2, kit.hair);
    r(6, 5 + top, 1, 2, kit.hair);
    r(11, 4 + top, 1, 1, kit.hair);
    r(10, 6 + top, 1, 1, '#111827');
    r(7, 7 + top, 2, 1, kit.skin);
  }

  // 36×16 的飞身扑救像素图：脚在左、头和双手在右（绘制时整体旋转 ±90°）
  function paintDive(c, kit) {
    const r = function (x, y, w, h, col) { c.fillStyle = col; c.fillRect(x, y, w, h); };
    r(1, 5, 3, 2, kit.boots); r(1, 9, 3, 2, kit.boots);
    r(3, 5, 4, 2, kit.socks); r(3, 9, 4, 2, kit.socks);
    r(6, 4, 6, 7, kit.shorts); r(6, 4, 6, 1, kit.shirt2); r(6, 10, 6, 1, kit.shirt2);
    r(11, 3, 9, 9, kit.shirt); r(11, 4, 9, 1, kit.shirt2); r(11, 10, 9, 1, kit.shirt2);
    r(19, 2, 4, 11, kit.shirt);
    // 双臂前伸 + 手套
    r(21, 3, 5, 2, kit.skin); r(26, 2, 4, 3, kit.gloves);
    r(21, 9, 5, 2, kit.skin); r(26, 9, 4, 3, kit.gloves);
    r(23, 5, 2, 5, kit.skin);
    r(25, 4, 4, 6, kit.skin);
    r(25, 3, 4, 2, kit.hair);
    r(25, 5, 1, 2, kit.hair);
    r(28, 6, 1, 1, '#111827');
    r(22, 3, 1, 1, kit.shirt2); r(22, 10, 1, 1, kit.shirt2);
  }

  function rebuildPlayerSprites(p) {
    const sp = { frames: [], dive: null };
    const poses = ['idle', 'idle', 'run', 'run', 'run', 'run', 'kickWind', 'kickHit', 'gkReady', 'gkUp'];
    for (let i = 0; i < poses.length; i++) {
      const cv = newSpriteCanvas(20, 28);
      const c = cv.getContext('2d');
      c.imageSmoothingEnabled = false;
      paintHuman(c, p.kit, p.num, poses[i], i === 1 ? 1 : i >= 2 && i <= 5 ? i - 2 : 0, p.isGK);
      sp.frames.push(cv);
    }
    const dv = newSpriteCanvas(36, 16);
    const dc = dv.getContext('2d');
    dc.imageSmoothingEnabled = false;
    paintDive(dc, p.kit);
    sp.dive = dv;
    sprites[p.i] = sp;
  }

  function buildBallSprites() {
    const base = newSpriteCanvas(14, 14);
    const bc = base.getContext('2d');
    const pal = { d: '#0f172a', w: '#f8fafc', g: '#cbd5e1', k: '#111827' };
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < 14; x++) {
        const ch = BALL_MAP[y].charAt(x);
        if (pal[ch]) { bc.fillStyle = pal[ch]; bc.fillRect(x, y, 1, 1); }
      }
    }
    for (let f = 0; f < 8; f++) {
      const cv = newSpriteCanvas(20, 20);
      const c = cv.getContext('2d');
      c.imageSmoothingEnabled = false;
      c.translate(10, 10);
      c.rotate(f * Math.PI / 4);
      c.drawImage(base, -7, -7);
      ballFrames.push(cv);
    }
  }

  // 黑白条纹裁判：复用 20×28 像素人形，叠加竖条纹与「指向点球点 + 吹哨」姿势
  const REF_KIT = {
    shirt: '#f8fafc', shirt2: '#111827', shorts: '#111827', socks: '#111827',
    boots: '#0f172a', boots2: '#f8fafc', gloves: '#f8fafc', text: '#0f172a',
    skin: '#f1c27d', hair: '#1f2937',
  };
  const refSprites = [];
  function buildRefSprites() {
    const poses = ['idle', 'run', 'run', 'run', 'run', 'point'];
    for (let i = 0; i < poses.length; i++) {
      const cv = newSpriteCanvas(20, 28);
      const c = cv.getContext('2d');
      c.imageSmoothingEnabled = false;
      const pose = poses[i];
      const ph = i >= 1 && i <= 4 ? i - 1 : 0;
      const top = pose === 'run' ? (ph & 1) : 0;
      paintHuman(c, REF_KIT, 0, pose === 'point' ? 'idle' : pose, ph, false);
      // 黑白竖条纹球衣
      c.fillStyle = '#111827';
      for (let sx = 8; sx <= 12; sx += 2) c.fillRect(sx, 10 + top, 1, 8);
      if (pose === 'point') {
        // 举臂直指点球点（画面右方，绘制时按 face 镜像）
        c.clearRect(14, 11 + top, 2, 7);
        c.fillStyle = REF_KIT.shirt; c.fillRect(14, 11 + top, 5, 2);
        c.fillStyle = REF_KIT.shirt2; c.fillRect(14, 11 + top, 1, 2);
        c.fillStyle = REF_KIT.skin; c.fillRect(19, 11 + top, 1, 2);
        // 嘴边的金色哨子
        c.fillStyle = '#fde047'; c.fillRect(11, 7 + top, 2, 1);
      }
      refSprites.push(cv);
    }
  }

  // 判罚衔接里的裁判：跑向犯规点 → 鸣哨、指向点球点，气泡提示「点球」
  function drawReferee(c) {
    if (!foul.active || state.mode === 'penalty' || state.screen !== 'playing') return;
    const frame = foul.stage === 0 ? 1 + (Math.floor(foul.t * 10) & 3) : 5;
    c.beginPath();
    c.ellipse(foul.refX + 2, foul.refY + 3, 15, 6, 0, 0, TAU);
    c.fillStyle = 'rgba(0, 0, 0, 0.28)';
    c.fill();
    c.save();
    c.translate(Math.round(foul.refX / 2) * 2, Math.round(foul.refY / 2) * 2);
    c.scale(foul.face >= 0 ? 1 : -1, 1);
    c.imageSmoothingEnabled = false;
    c.drawImage(refSprites[frame], -10 * PX, -27 * PX, 20 * PX, 28 * PX);
    c.restore();
    if (foul.stage === 1) {
      const wt = foul.whistleT;
      const pulse = (wt * 2.2) % 1;
      c.save();
      // 哨声波纹
      c.strokeStyle = 'rgba(253, 224, 71, ' + (0.85 * (1 - pulse)).toFixed(3) + ')';
      c.lineWidth = 2.5;
      c.beginPath();
      c.arc(foul.refX + foul.face * 10, foul.refY - 22, 6 + pulse * 22, -0.9, 0.9);
      c.stroke();
      // 指向点球点的虚线 + 点球点高亮
      c.setLineDash([6, 6]);
      c.strokeStyle = 'rgba(253, 224, 71, 0.6)';
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(foul.refX + foul.face * 12, foul.refY - 12); c.lineTo(foul.spotX, foul.spotY); c.stroke();
      c.setLineDash([]);
      c.strokeStyle = '#fde047';
      c.lineWidth = 2.5;
      c.beginPath(); c.arc(foul.spotX, foul.spotY, 12 + Math.sin(wt * 8) * 4, 0, TAU); c.stroke();
      c.fillStyle = '#fde047';
      c.beginPath(); c.arc(foul.spotX, foul.spotY, 3, 0, TAU); c.fill();
      // 裁判头顶气泡「点球」
      const bx = foul.refX - 24, by = foul.refY - 60;
      drawPill(c, bx, by, 48, 22, 'rgba(6, 14, 24, 0.9)', 'rgba(253, 224, 71, 0.7)');
      c.font = 'bold 13px ' + FONT;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = '#fde68a';
      c.fillText('点球', foul.refX, by + 11);
      c.restore();
    }
  }

  // ---- 球场背景（离屏一次绘制）----
  function drawGoalFrame(c, left) {
    const top = GOAL_TOP, bot = GOAL_BOT, d = GOAL_DEPTH;
    const lineX = left ? FIELD.x : FR;
    const backX = left ? lineX - d : lineX + d;
    const x0 = Math.min(lineX, backX);
    c.fillStyle = 'rgba(0, 0, 0, 0.35)';
    c.fillRect(x0 + 4, top + 5, d, bot - top);
    c.fillStyle = 'rgba(6, 18, 24, 0.78)';
    c.fillRect(x0, top, d, bot - top);
    c.save();
    c.beginPath();
    c.rect(x0, top, d, bot - top);
    c.clip();
    c.strokeStyle = 'rgba(226, 232, 240, 0.30)';
    c.lineWidth = 1.5;
    for (let y = top; y <= bot + 1; y += 11) { c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + d, y); c.stroke(); }
    for (let x = x0 + 7; x < x0 + d; x += 8) { c.beginPath(); c.moveTo(x, top); c.lineTo(x, bot); c.stroke(); }
    c.strokeStyle = 'rgba(248, 250, 252, 0.82)';
    c.lineWidth = 6;
    c.strokeRect(x0 + 4, top, d - 8, bot - top);
    c.restore();
    c.strokeStyle = '#f8fafc';
    c.lineWidth = 8;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(lineX, top);
    c.lineTo(backX, top);
    c.lineTo(backX, bot);
    c.lineTo(lineX, bot);
    c.stroke();
    c.fillStyle = '#f8fafc';
    c.beginPath(); c.arc(lineX, top, 5.5, 0, TAU); c.fill();
    c.beginPath(); c.arc(lineX, bot, 5.5, 0, TAU); c.fill();
    c.lineCap = 'butt';
  }

  function buildBackground() {
    const bw = WORLD.w * BG_SCALE, bh = WORLD.h * BG_SCALE;
    if (bgCanvas.width !== bw || bgCanvas.height !== bh) { bgCanvas.width = bw; bgCanvas.height = bh; }
    const c = bgCtx;
    c.setTransform(BG_SCALE, 0, 0, BG_SCALE, 0, 0);
    c.imageSmoothingEnabled = false;

    // 外圈夜色
    c.fillStyle = '#07130f';
    c.fillRect(0, 0, WORLD.w, WORLD.h);

    // 看台与像素观众（上下两侧）
    const palette = ['#1e3a5f', '#334155', '#3f3f46', '#7f1d1d', '#1e40af', '#0f766e', '#9a3412', '#a16207', '#475569', '#5b21b6', '#155e75', '#6b21a8', '#facc15', '#e2e8f0'];
    const bands = [0, 814];
    for (let b = 0; b < 2; b++) {
      const y0 = bands[b];
      const y1 = b === 0 ? 86 : WORLD.h;
      c.fillStyle = '#0b1c24';
      c.fillRect(0, y0, WORLD.w, y1 - y0);
      for (let y = y0 + 5; y < y1 - 2; y += 8) {
        c.fillStyle = 'rgba(255,255,255,0.04)';
        c.fillRect(0, y - 2, WORLD.w, 1);
      }
      let row = 0;
      for (let y = y0 + 5; y < y1 - 3; y += 9) {
        row++;
        for (let x = 5 + (row % 2) * 4; x < WORLD.w - 5; x += 8) {
          if ((x + row * 13) % 92 < 10) continue;
          const h = (x * 131 + y * 977 + row * 37) % 100;
          if (h < 16) continue;
          c.globalAlpha = 0.42 + (h % 30) / 90;
          c.fillStyle = palette[(x * 17 + y * 29 + row) % palette.length];
          c.fillRect(x + ((h % 3) - 1), y + ((h % 5) - 2) * 0.4, 4, 4);
          if (h % 7 === 0) { c.fillStyle = '#f1c9a5'; c.fillRect(x + ((h % 3) - 1), y - 2, 2, 2); }
        }
      }
      c.globalAlpha = 1;
    }

    // 广告牌（上、下）
    const boards = ['绿茵冠军路 2', 'PIXEL CUP', '五人足球', 'GOAL!', '冠军之路', '加油！', '像素绿茵', '绿茵冠军路 2'];
    const boardCols = ['#0f766e', '#b45309', '#1d4ed8', '#be123c', '#065f46', '#7c3aed'];
    for (let side = 0; side < 2; side++) {
      const by = side === 0 ? 86 : 800;
      c.fillStyle = '#0a1410';
      c.fillRect(0, by, WORLD.w, 14);
      for (let i = 0; i < boards.length; i++) {
        const bx = i * 200;
        c.fillStyle = boardCols[i % boardCols.length];
        c.fillRect(bx + 2, by + 1, 196, 12);
        c.fillStyle = 'rgba(255,255,255,0.18)';
        c.fillRect(bx + 2, by + 1, 196, 2);
        c.fillStyle = 'rgba(255,255,255,0.9)';
        c.font = 'bold 9px ' + FONT;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(boards[i], bx + 100, by + 7.5);
      }
      c.fillStyle = 'rgba(250, 204, 21, 0.55)';
      c.fillRect(0, side === 0 ? 100 : 799, WORLD.w, 1.5);
    }

    // 左右边线外的缓冲区与替补席
    c.fillStyle = '#0d2a20';
    c.fillRect(0, 100, FIELD.x, FIELD.h);
    c.fillRect(FR, 100, WORLD.w - FR, FIELD.h);
    for (let s = 0; s < 2; s++) {
      const dx = s === 0 ? 10 : FR + 14;
      for (let k = 0; k < 2; k++) {
        const dy = 250 + k * 200;
        c.fillStyle = 'rgba(0,0,0,0.35)';
        c.fillRect(dx + 4, dy + 5, 76, 100);
        c.fillStyle = '#123a33';
        c.fillRect(dx, dy, 76, 100);
        c.fillStyle = '#1f4f45';
        c.fillRect(dx, dy, 76, 10);
        for (let j = 0; j < 4; j++) {
          c.fillStyle = j % 2 === 0 ? '#facc15' : '#e2e8f0';
          c.fillRect(dx + 8 + j * 16, dy + 34, 9, 26);
        }
        c.fillStyle = 'rgba(255,255,255,0.25)';
        c.fillRect(dx + 6, dy + 78, 64, 2);
      }
    }

    // 草皮与割草条纹
    const fx = FIELD.x, fy = FIELD.y, fw = FIELD.w, fh = FIELD.h;
    c.fillStyle = 'rgba(0, 0, 0, 0.45)';
    c.fillRect(fx - 7, fy - 4, fw + 14, fh + 8);
    const stripes = 16, sw = fw / stripes;
    for (let i = 0; i < stripes; i++) {
      c.fillStyle = i % 2 === 0 ? '#2f9355' : '#2a874c';
      c.fillRect(fx + i * sw, fy, sw + 0.6, fh);
    }
    // 像素草纹
    for (let gy = fy + 6; gy < fy + fh - 4; gy += 10) {
      for (let gx = fx + 6; gx < fx + fw - 4; gx += 10) {
        const h = (gx * 37 + gy * 91) % 100;
        if (h < 18) { c.fillStyle = 'rgba(255,255,255,0.055)'; c.fillRect(gx, gy, 2, 2); }
        else if (h > 84) { c.fillStyle = 'rgba(0,0,0,0.07)'; c.fillRect(gx, gy, 3, 2); }
      }
    }
    // 灯光：中间亮、四角暗
    const light = c.createRadialGradient(CX, CY, 80, CX, CY, 900);
    light.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    light.addColorStop(0.55, 'rgba(255, 255, 255, 0.015)');
    light.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
    c.fillStyle = light;
    c.fillRect(fx, fy, fw, fh);

    // 白线：边线、中线、中圈、禁区、点球点、弧线、角球弧
    c.strokeStyle = 'rgba(248, 250, 252, 0.9)';
    c.lineWidth = 4;
    c.lineJoin = 'miter';
    c.strokeRect(fx + 2, fy + 2, fw - 4, fh - 4);
    c.beginPath(); c.moveTo(CX, fy); c.lineTo(CX, fy + fh); c.stroke();
    c.beginPath(); c.arc(CX, CY, 90, 0, TAU); c.stroke();
    c.beginPath(); c.arc(CX, CY, 6, 0, TAU); c.fillStyle = 'rgba(248, 250, 252, 0.92)'; c.fill();

    const boxW = 200, boxH = 420, sixW = 78, sixH = 230, penDist = 140, arcR = 90;
    c.strokeRect(fx, CY - boxH / 2, boxW, boxH);
    c.strokeRect(fx, CY - sixH / 2, sixW, sixH);
    c.strokeRect(fx + fw - boxW, CY - boxH / 2, boxW, boxH);
    c.strokeRect(fx + fw - sixW, CY - sixH / 2, sixW, sixH);
    c.beginPath(); c.arc(fx + penDist, CY, 5.5, 0, TAU); c.fill();
    c.beginPath(); c.arc(fx + fw - penDist, CY, 5.5, 0, TAU); c.fill();
    const arcA = Math.acos((boxW - penDist) / arcR);
    c.beginPath(); c.arc(fx + penDist, CY, arcR, -arcA, arcA); c.stroke();
    c.beginPath(); c.arc(fx + fw - penDist, CY, arcR, Math.PI - arcA, Math.PI + arcA); c.stroke();
    c.beginPath(); c.arc(fx, fy, 22, 0, Math.PI / 2); c.stroke();
    c.beginPath(); c.arc(fx + fw, fy, 22, Math.PI / 2, Math.PI); c.stroke();
    c.beginPath(); c.arc(fx, fy + fh, 22, -Math.PI / 2, 0); c.stroke();
    c.beginPath(); c.arc(fx + fw, fy + fh, 22, Math.PI, Math.PI * 1.5); c.stroke();

    // 球门
    drawGoalFrame(c, true);
    drawGoalFrame(c, false);
    bgBuilt = true;
  }

  // ---- 世界坐标绘制 ----
  // 地面技能效果：增益球、霜冻领域、黑洞、陨石预警、导弹锁定点（画在球员脚下）
  function drawSkillGround(c) {
    if (state.mode === 'penalty' && pen.active) return;
    // 霜冻领域
    for (let i = 0; i < ZONE_MAX; i++) {
      const z = frostZones[i];
      if (!z.active) continue;
      const fade = z.life < 0.6 ? clamp(z.life / 0.6, 0, 1) : 1;
      c.save();
      c.globalAlpha = fade;
      c.beginPath(); c.arc(z.x, z.y, z.r, 0, TAU);
      c.fillStyle = 'rgba(125, 211, 252, 0.16)';
      c.fill();
      c.setLineDash([9, 7]);
      c.lineDashOffset = -z.pulse * 26;
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(186, 230, 253, 0.85)';
      c.stroke();
      c.setLineDash([]);
      c.beginPath(); c.arc(z.x, z.y, z.r * 0.62, 0, TAU);
      c.fillStyle = 'rgba(224, 242, 254, 0.10)';
      c.fill();
      c.strokeStyle = 'rgba(224, 242, 254, 0.55)';
      c.lineWidth = 2;
      for (let k = 0; k < 6; k++) {
        const a = k * Math.PI / 3 + z.pulse * 0.4;
        c.beginPath();
        c.moveTo(z.x + Math.cos(a) * z.r * 0.14, z.y + Math.sin(a) * z.r * 0.14);
        c.lineTo(z.x + Math.cos(a) * z.r * 0.5, z.y + Math.sin(a) * z.r * 0.5);
        c.stroke();
      }
      c.restore();
    }
    // 天降陨石区域：灼热焦土 + 旋转火环 + 地面裂纹 + 每秒眩晕倒计时环
    for (let i = 0; i < METEOR_ZONE_MAX; i++) {
      const z = meteorZones[i];
      if (!z.active) continue;
      const fade = z.life < 0.5 ? clamp(z.life / 0.5, 0, 1) : 1;
      const pulse = 0.5 + 0.5 * Math.sin(state.elapsed * 12);
      const toTick = z.pulsesLeft > 0 ? Math.max(0, z.nextTick - z.t) : 0;
      const warn = z.pulsesLeft > 0 ? clamp(1 - toTick / METEOR_ZONE_TICK, 0, 1) : 0;
      c.save();
      c.globalAlpha = fade;
      // 灼热地面
      const mg = c.createRadialGradient(z.x, z.y, z.r * 0.12, z.x, z.y, z.r);
      mg.addColorStop(0, 'rgba(254, 240, 138, ' + (0.26 + 0.16 * warn).toFixed(2) + ')');
      mg.addColorStop(0.45, 'rgba(249, 115, 22, 0.22)');
      mg.addColorStop(0.82, 'rgba(185, 28, 28, 0.16)');
      mg.addColorStop(1, 'rgba(127, 29, 29, 0)');
      c.fillStyle = mg;
      c.beginPath(); c.arc(z.x, z.y, z.r, 0, TAU); c.fill();
      // 旋转火环
      c.setLineDash([14, 9]);
      c.lineDashOffset = -state.elapsed * 42;
      c.strokeStyle = 'rgba(251, 146, 60, ' + (0.6 + 0.3 * pulse).toFixed(2) + ')';
      c.lineWidth = 3.5;
      c.beginPath(); c.arc(z.x, z.y, z.r * 0.97, 0, TAU); c.stroke();
      c.setLineDash([]);
      // 地面裂纹
      c.strokeStyle = 'rgba(254, 202, 202, ' + (0.35 + 0.25 * pulse).toFixed(2) + ')';
      c.lineWidth = 2;
      for (let k = 0; k < 7; k++) {
        const a = k * (TAU / 7) + 0.35;
        const r0 = z.r * (0.14 + 0.04 * (k % 2));
        const r1 = z.r * (0.45 + 0.12 * ((k * 3) % 2));
        const r2 = z.r * (0.82 + 0.08 * (k % 3));
        c.beginPath();
        c.moveTo(z.x + Math.cos(a) * r0, z.y + Math.sin(a) * r0 * 0.85);
        c.lineTo(z.x + Math.cos(a + 0.16) * r1, z.y + Math.sin(a + 0.16) * r1 * 0.85);
        c.lineTo(z.x + Math.cos(a - 0.08) * r2, z.y + Math.sin(a - 0.08) * r2 * 0.85);
        c.stroke();
      }
      // 下次眩晕倒计时环（每秒填充一圈）
      if (z.pulsesLeft > 0) {
        c.beginPath();
        c.arc(z.x, z.y, z.r * 0.9, -Math.PI / 2, -Math.PI / 2 + TAU * warn);
        c.strokeStyle = 'rgba(254, 240, 138, ' + (0.55 + 0.35 * pulse).toFixed(2) + ')';
        c.lineWidth = 3;
        c.stroke();
      }
      // 中心火核
      c.beginPath(); c.arc(z.x, z.y, 12 + 4 * pulse, 0, TAU);
      c.fillStyle = 'rgba(254, 240, 138, ' + (0.5 + 0.3 * pulse).toFixed(2) + ')'; c.fill();
      c.restore();
    }
    // 增益球：缩小的像素风（台阶状像素圆 + 像素图标 + 底部像素寿命条）
    for (let i = 0; i < ORB_MAX; i++) {
      const o = orbs[i];
      if (!o.active) continue;
      const def = BUFFS[o.type] || BUFFS[0];
      const S = ORB_PIX, G = ORB_GRID;
      const bob = Math.round(Math.sin(o.bob * 4.2 + i) * 2) * S;   // 上下浮动量化到像素格
      const cyMid = o.y - 14 + bob;
      const ox = Math.round((o.x - (G * S) / 2) / S) * S;          // 对齐像素网格
      const oy = Math.round((cyMid - (G * S) / 2) / S) * S;
      const fade = o.life < 1 ? clamp(o.life, 0.25, 1) : 1;
      c.save();
      c.imageSmoothingEnabled = false;
      c.globalAlpha = fade;
      // 地面像素投影
      c.fillStyle = 'rgba(2, 10, 8, 0.30)';
      c.fillRect(Math.round((o.x - 6 * S) / S) * S, o.y + 2, 12 * S, S);
      c.fillRect(Math.round((o.x - 4 * S) / S) * S, o.y + 2 + S, 8 * S, S);
      // 像素圆：14×14 像素格（外圈深色描边 + 内圈颜色 + 左上高光 / 右下暗部）
      const RC = G / 2, R_OUT = 6.5, R_IN = 5.3;
      for (let gy = 0; gy < G; gy++) {
        for (let gx = 0; gx < G; gx++) {
          const dx = gx + 0.5 - RC, dy = gy + 0.5 - RC;
          const d2 = dx * dx + dy * dy;
          if (d2 > R_OUT * R_OUT) continue;
          const px = ox + gx * S, py = oy + gy * S;
          if (d2 > R_IN * R_IN) {
            c.fillStyle = '#0b1220';
            c.fillRect(px, py, S, S);
            continue;
          }
          if (dx + dy <= -3.6) c.fillStyle = '#ffffff';
          else if (dx + dy >= 4.2) c.fillStyle = 'rgba(2, 6, 23, 0.42)';
          else c.fillStyle = def.color;
          c.fillRect(px, py, S, S);
        }
      }
      // 像素图标（6×6 图案，带 1 格深色投影）
      const pix = def.pix || [];
      for (let pass = 0; pass < 2; pass++) {
        c.fillStyle = pass === 0 ? 'rgba(2, 6, 23, 0.8)' : '#ffffff';
        const offY = pass === 0 ? S : 0;
        for (let ry = 0; ry < pix.length; ry++) {
          const row = pix[ry];
          for (let rx = 0; rx < 6 && rx < row.length; rx++) {
            if (row.charAt(rx) !== '#') continue;
            c.fillRect(ox + (4 + rx) * S, oy + (4 + ry) * S + offY, S, S);
          }
        }
      }
      // 悬浮闪烁像素（右上角）
      if (Math.sin(o.bob * 7 + i * 1.7) > 0.35) {
        c.fillStyle = '#ffffff';
        c.fillRect(ox + 11 * S, oy + 1 * S, S, S);
        c.fillStyle = def.color;
        c.fillRect(ox + 1 * S, oy + 6 * S, S, S);
      }
      // 底部像素寿命条
      const frac = clamp(o.life / o.max, 0, 1);
      const bw = 12 * S;
      const bx0 = Math.round((o.x - bw / 2) / S) * S;
      const by0 = o.y + 6;
      c.fillStyle = 'rgba(2, 6, 23, 0.78)';
      c.fillRect(bx0 - S, by0 - S, bw + 2 * S, 3 * S);
      const seg = Math.round((bw / S) * frac) * S;
      if (seg > 0) { c.fillStyle = frac < 0.3 ? '#f87171' : def.color; c.fillRect(bx0, by0, seg, S); }
      c.restore();
    }
    // 引力黑洞：黑色漩涡 + 紫色吸积环
    for (let i = 0; i < VORTEX_MAX; i++) {
      const v = vortices[i];
      if (!v.active) continue;
      const fade = clamp(v.life / 0.35, 0, 1);
      c.save();
      c.globalAlpha = fade;
      const pulse = 0.5 + 0.5 * Math.sin(state.elapsed * 14);
      const grad = c.createRadialGradient(v.x, v.y, 4, v.x, v.y, v.r);
      grad.addColorStop(0, 'rgba(15, 10, 40, 0.95)');
      grad.addColorStop(0.42, 'rgba(49, 46, 129, 0.55)');
      grad.addColorStop(1, 'rgba(129, 140, 248, 0)');
      c.fillStyle = grad;
      c.beginPath(); c.arc(v.x, v.y, v.r, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(167, 139, 250, ' + (0.55 + 0.35 * pulse).toFixed(2) + ')';
      c.lineWidth = 3;
      for (let k = 0; k < 3; k++) {
        const rr = v.r * (0.34 + k * 0.24) * (1 - 0.08 * Math.sin(v.t * 6 + k));
        c.beginPath();
        c.arc(v.x, v.y, rr, v.t * (3.2 - k * 0.6), v.t * (3.2 - k * 0.6) + Math.PI * 1.35);
        c.stroke();
      }
      c.beginPath(); c.arc(v.x, v.y, 10 + pulse * 4, 0, TAU);
      c.fillStyle = '#0b0720'; c.fill();
      c.restore();
    }
    // 天降陨石：落点预警圈 + 倒计时
    for (let i = 0; i < METEOR_MAX; i++) {
      const m = meteors[i];
      if (!m.active) continue;
      const k = clamp(m.t / m.delay, 0, 1);
      const fl = 0.5 + 0.5 * Math.sin(state.elapsed * 22);
      c.save();
      c.beginPath(); c.arc(m.x, m.y, m.r, 0, TAU);
      c.fillStyle = 'rgba(251, 113, 133, ' + (0.10 + 0.14 * k).toFixed(2) + ')';
      c.fill();
      c.setLineDash([10, 8]);
      c.lineDashOffset = -state.elapsed * 40;
      c.strokeStyle = 'rgba(251, 113, 133, ' + (0.6 + 0.35 * fl).toFixed(2) + ')';
      c.lineWidth = 3;
      c.stroke();
      c.setLineDash([]);
      c.beginPath(); c.arc(m.x, m.y, m.r * (1 - k * 0.85), 0, TAU);
      c.strokeStyle = 'rgba(254, 202, 202, 0.85)';
      c.lineWidth = 2;
      c.stroke();
      // 坠落的火球（从上方斜向砸入）
      const fall = k * k;
      const sx = m.x + (1 - fall) * 46, sy = m.y - (1 - fall) * 330;
      c.beginPath(); c.arc(sx, sy, 13 + 9 * fall, 0, TAU);
      c.fillStyle = 'rgba(253, 186, 116, 0.92)'; c.fill();
      c.beginPath(); c.arc(sx, sy, 6 + 4 * fall, 0, TAU);
      c.fillStyle = '#fef9c3'; c.fill();
      c.restore();
    }
    // 制导导弹：锁定目标脚下红色准星
    for (let i = 0; i < MISSILE_MAX; i++) {
      const m = missiles[i];
      if (!m.active || m.target < 0) continue;
      const q = players[m.target];
      if (!q || !q.active) continue;
      const fl = 0.5 + 0.5 * Math.sin(state.elapsed * 16);
      c.save();
      c.translate(q.x, q.y);
      c.rotate(state.elapsed * 2.4);
      c.strokeStyle = 'rgba(248, 113, 113, ' + (0.6 + 0.35 * fl).toFixed(2) + ')';
      c.lineWidth = 2.4;
      c.beginPath(); c.arc(0, 0, 22 + fl * 3, 0, TAU); c.stroke();
      c.setLineDash([6, 5]);
      c.beginPath(); c.arc(0, 0, 32, 0, TAU); c.stroke();
      c.setLineDash([]);
      c.beginPath();
      c.moveTo(-36, 0); c.lineTo(-14, 0); c.moveTo(14, 0); c.lineTo(36, 0);
      c.moveTo(0, -36); c.lineTo(0, -14); c.moveTo(0, 14); c.lineTo(0, 36);
      c.stroke();
      c.restore();
    }
  }

  // 冰晶壁垒：斜置的冰墙，阻挡球员与球（画在球员之上）
  function drawSkillWalls(c) {
    if (state.mode === 'penalty' && pen.active) return;
    for (let i = 0; i < WALL_MAX; i++) {
      const w = skillWalls[i];
      if (!w.active) continue;
      const fade = w.life < 0.5 ? clamp(w.life / 0.5, 0, 1) : 1;
      const hw = w.hw;
      c.save();
      c.globalAlpha = fade;
      c.translate(w.x, w.y);
      c.rotate(Math.atan2(w.ny, w.nx) + Math.PI / 2);
      roundRect(c, -hw, -WALL_HALF_T, hw * 2, WALL_HALF_T * 2, 6);
      c.fillStyle = 'rgba(125, 211, 252, 0.78)';
      c.fill();
      c.lineWidth = 2.2;
      c.strokeStyle = 'rgba(224, 242, 254, 0.95)';
      c.stroke();
      roundRect(c, -hw + 5, -WALL_HALF_T + 3, hw * 2 - 10, 4, 2);
      c.fillStyle = 'rgba(255, 255, 255, 0.7)';
      c.fill();
      c.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      c.lineWidth = 1.4;
      c.beginPath();
      for (let k = -hw + 16; k < hw - 10; k += 26) {
        c.moveTo(k, -2); c.lineTo(k + 7, 5); c.lineTo(k + 2, 8);
      }
      c.stroke();
      // 剩余抵挡次数（碎裂前一道裂纹提示）
      c.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      c.lineWidth = 1.2;
      c.beginPath();
      for (let k = -hw + 26; k < hw - 16; k += 58) {
        c.moveTo(k, -WALL_HALF_T + 2); c.lineTo(k + 5, 0); c.lineTo(k - 2, WALL_HALF_T - 2);
      }
      c.stroke();
      c.restore();
    }
    // 制导导弹（飞行中）：橙色弹体 + 火焰拖尾
    for (let i = 0; i < MISSILE_MAX; i++) {
      const m = missiles[i];
      if (!m.active) continue;
      const ang = Math.atan2(m.vy, m.vx);
      c.save();
      c.translate(m.x, m.y);
      c.rotate(ang);
      const fl = 0.7 + 0.3 * Math.sin(state.elapsed * 40 + i);
      c.globalCompositeOperation = 'lighter';
      c.beginPath(); c.ellipse(-20, 0, 26 * fl, 9 * fl, 0, 0, TAU);
      c.fillStyle = 'rgba(251, 146, 60, 0.35)'; c.fill();
      c.globalCompositeOperation = 'source-over';
      c.beginPath(); c.ellipse(0, 0, 15, 7, 0, 0, TAU);
      c.fillStyle = '#f97316'; c.fill();
      c.beginPath(); c.moveTo(-13, -6); c.lineTo(-22 - 8 * fl, 0); c.lineTo(-13, 6); c.closePath();
      c.fillStyle = '#fde047'; c.fill();
      c.beginPath(); c.arc(4, 0, 4, 0, TAU);
      c.fillStyle = '#fff7ed'; c.fill();
      c.restore();
    }
    // 雷霆链锁：锯齿闪电弧
    for (let i = 0; i < ZAP_MAX; i++) {
      const z = zaps[i];
      if (!z.active) continue;
      const k = clamp(z.t / z.max, 0, 1);
      const a = 1 - k;
      const dx = z.x2 - z.x1, dy = z.y2 - z.y1;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const nx = -dy / len, ny = dx / len;
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = a;
      c.lineCap = 'round';
      c.lineJoin = 'round';
      for (let pass = 0; pass < 2; pass++) {
        c.strokeStyle = pass === 0 ? 'rgba(250, 204, 21, 0.55)' : '#fef9c3';
        c.lineWidth = pass === 0 ? z.width * 2.4 : z.width;
        c.beginPath();
        c.moveTo(z.x1, z.y1);
        const segs = 7;
        for (let j = 1; j <= segs; j++) {
          const tt = j / segs;
          const jitter = j === segs ? 0 : Math.sin((j * 12.9898 + z.seed + state.tick * 0.35) * 43758.5453) * 18;
          c.lineTo(z.x1 + dx * tt + nx * jitter, z.y1 + dy * tt + ny * jitter);
        }
        c.stroke();
      }
      c.restore();
    }
  }

  function drawRings(c) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < RING_MAX; i++) {
      const r = rings[i];
      if (!r.active) continue;
      const t = clamp(r.t / r.max, 0, 1);
      const e = 1 - Math.pow(1 - t, 2);
      c.globalAlpha = (1 - t) * 0.85;
      c.strokeStyle = r.color;
      c.lineWidth = r.width * (1 - t * 0.55);
      c.beginPath();
      c.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * e, 0, TAU);
      c.stroke();
    }
    c.restore();
  }

  function drawParticles(c, front) {
    for (let i = 0; i < P_MAX; i++) {
      const pt = particles[i];
      if (!pt.active) continue;
      if (pt.line ? !front : pt.square !== front) continue;
      const a = clamp(pt.life / pt.max, 0, 1);
      c.save();
      c.globalAlpha = a;
      c.fillStyle = pt.color;
      c.strokeStyle = pt.color;
      if (pt.line) {
        c.lineWidth = pt.size;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(pt.x, pt.y);
        c.lineTo(pt.x - pt.vx * 0.04, pt.y - pt.vy * 0.04);
        c.stroke();
      } else if (pt.square) {
        c.translate(pt.x, pt.y);
        c.rotate(pt.rot);
        c.fillRect(-pt.size, -pt.size * 0.5, pt.size * 2, pt.size);
      } else {
        c.beginPath();
        c.arc(pt.x, pt.y, pt.size, 0, TAU);
        c.fill();
      }
      c.restore();
    }
  }

  function drawControlPulse(c, cp, pulse, color) {
    const p = 0.5 + 0.5 * Math.sin(pulse * 6);
    c.save();
    c.setLineDash([6, 5]);
    c.lineDashOffset = -pulse * 20;
    c.beginPath();
    c.ellipse(cp.x, cp.y + 3, 23 + p * 2.5, 11 + p * 1.5, 0, 0, TAU);
    c.strokeStyle = color;
    c.globalAlpha = 0.55 + 0.35 * p;
    c.lineWidth = 2.5;
    c.stroke();
    c.restore();
  }

  // 主控球员脚下光环（v3.1）：仅贴地绘制——脉动双层光环 + 旋转弧段 + 环绕光点，无光晕铺底、范围收紧
  // hex 为主控色（单人/P1 金色 #fde047，P2 青色 #67e8f9，被魅惑时粉色 #f472b6）
  function drawMainHalo(c, p, hex) {
    const t = state.elapsed;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5 + p.i * 0.7);
    const rx = 19 + pulse * 2.2, ry = 8.5 + pulse * 1.1;
    c.save();
    // 1) 外圈实线光环 + 白色高光内圈
    c.beginPath(); c.ellipse(p.x, p.y + 3, rx, ry, 0, 0, TAU);
    c.strokeStyle = hex;
    c.globalAlpha = 0.92;
    c.lineWidth = 2.8;
    c.stroke();
    c.beginPath(); c.ellipse(p.x, p.y + 3, rx - 4, ry - 2.2, 0, 0, TAU);
    c.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    c.lineWidth = 1.3;
    c.globalAlpha = 0.72;
    c.stroke();
    // 2) 旋转虚线弧段（两段对称）
    c.globalAlpha = 0.92;
    c.strokeStyle = '#ffffff';
    c.lineWidth = 1.8;
    for (let k = 0; k < 2; k++) {
      const a0 = t * 2.2 + k * Math.PI;
      c.beginPath();
      c.ellipse(p.x, p.y + 3, rx + 5, ry + 2.8, 0, a0, a0 + Math.PI * 0.55);
      c.stroke();
    }
    // 3) 环绕光点（两颗）
    for (let k = 0; k < 2; k++) {
      const a = t * 3.1 + k * Math.PI;
      const sx = p.x + Math.cos(a) * (rx + 7);
      const sy = p.y + 3 + Math.sin(a) * (ry + 4) - 3 - Math.abs(Math.cos(a)) * 4;
      c.globalAlpha = 0.95;
      c.beginPath(); c.arc(sx, sy, 2.6, 0, TAU);
      c.fillStyle = k === 0 ? '#ffffff' : hex;
      c.fill();
      c.beginPath(); c.arc(sx, sy, 5, 0, TAU);
      c.fillStyle = hex + '44';
      c.fill();
    }
    c.restore();
  }

  function drawControlArrow(c, cp, color, pulse) {
    const bob = Math.sin(pulse * 6) * 2.5;
    const y = cp.y - 58 + bob;
    c.save();
    c.fillStyle = color;
    c.strokeStyle = 'rgba(6,14,24,0.85)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cp.x, y + 9);
    c.lineTo(cp.x - 7, y - 2);
    c.lineTo(cp.x + 7, y - 2);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }

  function drawChargeBar(c, cp, charge) {
    const bw = 52, bh = 7, x = cp.x - bw / 2, y = cp.y - 70;
    roundRect(c, x - 2, y - 2, bw + 4, bh + 4, 5);
    c.fillStyle = 'rgba(6, 14, 24, 0.78)';
    c.fill();
    roundRect(c, x, y, bw * clamp(charge, 0.06, 1), bh, 3.5);
    c.fillStyle = charge >= POWER_CHARGE ? '#f87171' : charge > 0.6 ? '#fbbf24' : '#a3e635';
    c.fill();
    if (charge >= POWER_CHARGE) {
      const fl = 0.55 + 0.45 * Math.sin(state.elapsed * 30);
      c.strokeStyle = 'rgba(255,255,255,' + fl.toFixed(2) + ')';
      c.lineWidth = 2;
      roundRect(c, x - 3, y - 3, bw + 6, bh + 6, 6);
      c.stroke();
      c.font = 'bold 12px ' + FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#fde047';
      c.fillText('MAX', cp.x, y - 11);
    }
  }

  function drawGkZone(c) {
    const gk = gkHolder();
    if (!gk || state.phase !== 'play' || state.screen !== 'playing' || state.mode === 'penalty') return;
    c.save();
    c.beginPath();
    c.arc(gk.x, gk.y, GK_HOLD_R, 0, TAU);
    c.fillStyle = 'rgba(253, 224, 71, 0.06)';
    c.fill();
    c.setLineDash(GK_DASH);
    c.lineWidth = 2.5;
    c.strokeStyle = 'rgba(253, 224, 71, 0.5)';
    c.stroke();
    c.setLineDash([]);
    c.restore();
  }

  // 冷却面板：屏幕下方左右两侧（左下主队 / 单人 P1，右下双人 P2）
  // 每侧两行：基本技能（疾跑 / 滑铲，冷却 3.2 秒）与独特技能（赛前携带，技能模式才可用）
  // 第一行跟随当前主控，第二行显示全队共享的独特技能
  function cooldownPanelRect(team, right) {
    const u = view.ui, w = view.cssW, h = view.cssH;
    const PW = 230 * u, PH = 78 * u;
    return { team: team, side: right ? 'right' : 'left', x: right ? w - 14 * u - PW : 14 * u, y: h - 34 * u - PH - 10 * u, w: PW, h: PH };
  }

  function drawCooldownPanel(c, team, right) {
    const u = view.ui;
    const vs = state.mode === 'versus';
    const group = vs ? (team === 0 ? 'p1' : 'p2') : 'solo';
    const rc = cooldownPanelRect(team, right);
    const x = rc.x, y = rc.y, PW = rc.w, PH = rc.h;

    roundRect(c, x, y, PW, PH, 12 * u);
    c.fillStyle = 'rgba(6, 14, 24, 0.86)';
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = team === 0 ? 'rgba(147, 197, 253, 0.45)' : 'rgba(252, 165, 165, 0.45)';
    c.stroke();

    // 标题行：阵营名 + 键位提示
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.font = 'bold ' + (12 * u) + 'px ' + FONT;
    c.fillStyle = team === 0 ? '#bfdbfe' : '#fecaca';
    const who = vs ? (team === 0 ? 'P1 · ' + TEAM0 : 'P2 · ' + state.cfg.opp) : TEAM0;
    c.fillText(who, x + 12 * u, y + 14 * u);
    c.textAlign = 'right';
    c.font = 'bold ' + (10.5 * u) + 'px ' + FONT;
    c.fillStyle = 'rgba(203, 213, 225, 0.85)';
    c.fillText(keyHintLabel(group, 'skill') + ' 基本 · ' + (state.skillMode ? keyHintLabel(group, 'special') + ' 独特' : '无独特技能'), x + PW - 11 * u, y + 14 * u);

    // 两行冷却条：row 0 基本技能，row 1 独特技能
    for (let row = 0; row < 2; row++) {
      const isBasic = row === 0;
      const rx = x + 11 * u, ry = y + 24 * u + row * 26 * u;
      const iconW = 20 * u, iconH = 20 * u;
      const cd = isBasic ? controlledPlayer(team).basicCd : state.cd.special[team];
      const def = isBasic ? null : skillDefForTeam(team);
      const total = isBasic ? BASIC_CD : (def ? def.cd : 1);
      const maxCh = isBasic ? 1 : (def ? maxChargesOfTeam(team) : 1);
      const chg = isBasic ? (cd <= 0.0001 ? 1 : 0) : (def ? specialChargesOf(team) : 0);
      const gap = isBasic ? 0 : state.specialGap[team];
      const charged = isBasic ? cd <= 0.0001 : chg > 0;      // 还有储存：图标点亮
      const ready = isBasic ? charged : (charged && gap <= 0.0001);
      const accent = isBasic ? '#fde047' : (def ? def.color : '#64748b');
      const icon = isBasic ? '基' : (def ? def.icon : '—');
      const name = isBasic ? '疾跑 / 滑铲' : (def ? def.name : (state.skillMode ? '未携带' : '普通模式'));

      // 图标方块
      roundRect(c, rx, ry, iconW, iconH, 6 * u);
      c.fillStyle = charged ? accent : 'rgba(51, 65, 85, 0.95)';
      c.fill();
      c.lineWidth = 1.4;
      c.strokeStyle = charged ? 'rgba(255,255,255,0.75)' : 'rgba(148,163,184,0.5)';
      c.stroke();
      c.textAlign = 'center';
      c.font = 'bold ' + (12 * u) + 'px ' + FONT;
      c.fillStyle = charged ? '#0f172a' : accent;
      c.fillText(icon, rx + iconW / 2, ry + iconH / 2 + 0.5);

      // 名称（多次储存时附带「×剩余次数」）
      c.textAlign = 'left';
      c.font = 'bold ' + (11.5 * u) + 'px ' + FONT;
      c.fillStyle = isBasic || def ? '#f1f5f9' : 'rgba(148, 163, 184, 0.75)';
      const nameTxt = (def && maxCh > 1) ? name + ' ×' + chg : name;
      c.fillText(nameTxt, rx + iconW + 7 * u, ry + iconH / 2 + 0.5);

      // 状态文字（就绪 / 释放间隔 / 剩余秒数）
      c.textAlign = 'right';
      c.font = 'bold ' + (11 * u) + 'px ' + FONT;
      if (!isBasic && !def) {
        c.fillStyle = 'rgba(148, 163, 184, 0.7)';
        c.fillText(state.skillMode ? '—' : '—', x + PW - 11 * u, ry + iconH / 2 + 0.5);
      } else if (charged && gap > 0.0001) {
        c.fillStyle = '#fde68a';
        c.fillText(gap.toFixed(1) + 's', x + PW - 11 * u, ry + iconH / 2 + 0.5);
      } else if (ready) {
        c.fillStyle = '#86efac';
        c.fillText(maxCh > 1 ? '×' + chg : '就绪', x + PW - 11 * u, ry + iconH / 2 + 0.5);
      } else {
        c.fillStyle = accent;
        c.fillText(cd.toFixed(1) + 's', x + PW - 11 * u, ry + iconH / 2 + 0.5);
      }
      // 冷却 / 回充进度条（有储存且已满格时发光；回充下一次时按比例显示）
      const bx = rx + iconW + 7 * u, bw = PW - (iconW + 7 * u) - 11 * u - 42 * u;
      const by = ry + iconH - 3 * u, bh = 3 * u;
      c.fillStyle = 'rgba(148, 163, 184, 0.25)';
      c.fillRect(bx, by, bw, bh);
      const frac = isBasic ? clamp(1 - cd / total, 0, 1) : (def ? (chg >= maxCh ? 1 : clamp(1 - cd / total, 0, 1)) : 0);
      c.fillStyle = ready ? accent : (charged ? accent : 'rgba(148, 163, 184, 0.9)');
      c.fillRect(bx, by, bw * frac, bh);
      if (ready && (isBasic || def)) {
        const fl = 0.55 + 0.45 * Math.sin(state.elapsed * 8 + team);
        c.fillStyle = 'rgba(255,255,255,' + (0.35 + 0.45 * fl).toFixed(2) + ')';
        c.fillRect(bx, by, bw, bh);
      }
    }
  }

  function drawCooldownPanels(c) {
    if (state.screen !== 'playing' && state.screen !== 'pause') return;
    if (state.mode === 'penalty' && pen.active) return;
    drawCooldownPanel(c, 0, false);
    drawBuffBar(c, 0, false);
    if (state.mode === 'versus') { drawCooldownPanel(c, 1, true); drawBuffBar(c, 1, true); }
  }

  // 增益状态反馈：在对应阵营冷却面板正上方显示当前生效的增益（图标 + 剩余秒数）
  function drawBuffBar(c, team, right) {
    const u = view.ui;
    if (!state.skillMode) return;
    let p = null;
    if (team === 0) p = players[state.controlIdx];
    else if (state.mode === 'versus') p = players[state.controlIdx2];
    if (!p) return;
    const rc = cooldownPanelRect(team, right);
    let count = 0;
    for (let k = 0; k < BUFF_COUNT; k++) if (buffTimeFor(p, k) > 0) count++;
    if (count <= 0) return;
    const pw = 54 * u, ph = 24 * u, gap = 5 * u;
    let x = right ? rc.x + rc.w - (count * pw + (count - 1) * gap) : rc.x;
    const y = rc.y - ph - 6 * u;
    for (let k = 0; k < BUFF_COUNT; k++) {
      const tleft = buffTimeFor(p, k);
      if (tleft <= 0) continue;
      const def = BUFFS[k];
      const frac = clamp(tleft / BUFF_DUR, 0, 1);
      roundRect(c, x, y, pw, ph, 8 * u);
      c.fillStyle = 'rgba(6, 14, 24, 0.9)';
      c.fill();
      c.lineWidth = 1.4;
      c.strokeStyle = def.color;
      c.stroke();
      // 剩余时间进度条（底部细条）
      c.fillStyle = 'rgba(148, 163, 184, 0.28)';
      c.fillRect(x + 4 * u, y + ph - 3.5 * u, pw - 8 * u, 2 * u);
      c.fillStyle = def.color;
      c.fillRect(x + 4 * u, y + ph - 3.5 * u, (pw - 8 * u) * frac, 2 * u);
      // 图标 + 秒数
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold ' + (12 * u) + 'px ' + FONT;
      c.fillStyle = def.color;
      c.fillText(def.icon, x + 13 * u, y + 10.5 * u);
      c.font = 'bold ' + (10.5 * u) + 'px ' + FONT;
      c.fillStyle = '#e2e8f0';
      c.fillText(tleft.toFixed(1) + 's', x + 37 * u, y + 10.5 * u);
      x += pw + gap;
    }
  }

  function drawPlayerSprite(c, p, isCtrl, ctrlColor) {
    const sp = sprites[p.i];
    if (!sp) return;
    const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    const lying = p.diveState === 2;
    const slid = p.slideT > 0;
    const fallen = !p.isGK && p.downT > 0 && !slid;   // 滑铲落空后的倒地后摇
    const flat = lying || slid || fallen;
    const ghost = p.camoT > 0 && !state.camoColors;
    const vis = (ghost ? 0.34 : 1) * (p.isClone ? 0.86 : 1);   // 迷彩：单独一人时半透明；全员同色迷彩时不再半透明

    // 狂暴冲撞：沿冲撞反方向拖出红色残影
    if (p.ramT > 0 && state.mode !== 'penalty') {
      const fi = 2 + (Math.floor(p.animT * 14) & 3);
      const frame = sp.frames[fi];
      c.save();
      c.imageSmoothingEnabled = false;
      for (let k = 2; k >= 1; k--) {
        c.globalAlpha = (k === 1 ? 0.34 : 0.18) * vis;
        c.save();
        c.translate(Math.round((p.x - p.ramDirX * k * 17) / 2) * 2, Math.round((p.y - p.ramDirY * k * 15) / 2) * 2);
        c.scale(p.face >= 0 ? 1 : -1, 1);
        c.drawImage(frame, -10 * PX, -27 * PX, 20 * PX, 28 * PX);
        c.restore();
      }
      c.restore();
    }

    // 加速冲刺残影：沿冲刺反方向拖出两层青色残影（配合速度线粒子）
    if (p.dashT > 0 && state.mode !== 'penalty') {
      let gx = p.dashDirX, gy = p.dashDirY;
      const gs = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      if (gs > 50) { gx = p.vx / gs; gy = p.vy / gs; }
      const fi = 2 + (Math.floor(p.animT * 10) & 3);
      const frame = sp.frames[fi];
      c.save();
      c.imageSmoothingEnabled = false;
      for (let k = 2; k >= 1; k--) {
        c.globalAlpha = (k === 1 ? 0.30 : 0.16) * vis;
        c.save();
        c.translate(Math.round((p.x - gx * k * 15) / 2) * 2, Math.round((p.y - gy * k * 13) / 2) * 2);
        c.scale(p.face >= 0 ? 1 : -1, 1);
        c.drawImage(frame, -10 * PX, -27 * PX, 20 * PX, 28 * PX);
        c.restore();
      }
      c.restore();
    }

    // 影子
    c.beginPath();
    c.ellipse(p.x + 2, p.y + 3, flat ? 23 : 15, flat ? 8 : 6, 0, 0, TAU);
    c.fillStyle = 'rgba(0, 0, 0, 0.28)';
    c.fill();

    // 金身护体：金色光环
    if (p.goldT > 0) {
      const gfl = 0.6 + 0.4 * Math.sin(state.elapsed * 12 + p.i);
      c.save();
      c.beginPath();
      c.arc(p.x, p.y - 14, 27 + gfl * 3, 0, TAU);
      c.fillStyle = 'rgba(253, 224, 71, 0.16)';
      c.fill();
      c.lineWidth = 2.6;
      c.strokeStyle = 'rgba(253, 224, 71, ' + (0.55 + 0.35 * gfl).toFixed(2) + ')';
      c.stroke();
      c.restore();
    }

    if (p.diveState === 1 || lying) {
      const dir = p.diveDir || 1;
      c.save();
      c.globalAlpha = vis;
      c.translate(p.x, p.y - (lying ? 9 : 16));
      c.rotate(dir > 0 ? Math.PI / 2 : -Math.PI / 2);
      c.imageSmoothingEnabled = false;
      if (lying) c.drawImage(sp.dive, -18 * PX, -8 * PX, 36 * PX, 13 * PX);
      else c.drawImage(sp.dive, -18 * PX, -8 * PX, 36 * PX, 16 * PX);
      c.restore();
    } else if (slid || fallen) {
      // 滑铲 / 倒地：把人物像素图横过来（脚朝滑铲方向），头在反侧贴地
      const dirX = p.slideDirX >= 0 ? 1 : -1;
      const frame = sp.frames[2];
      c.save();
      c.globalAlpha = vis;
      c.translate(p.x + dirX * 4, p.y - 9);
      c.rotate(dirX > 0 ? -Math.PI / 2 : Math.PI / 2);
      c.imageSmoothingEnabled = false;
      c.drawImage(frame, -10 * PX, -13 * PX, 20 * PX, 28 * PX);
      c.restore();
    } else {
      let fi;
      if (p.frozenT > 0) fi = 0;
      else if (p.kickT > 0) fi = p.kickT > 0.13 ? 7 : 6;
      else if (isCtrl && state.mode !== 'penalty' && ((p.team === 0 && state.charging) || (p.team === 1 && state.charging2))) fi = 6;
      else if (p.isGK) fi = 8;
      else if (speed > 24) fi = 2 + (Math.floor(p.animT * 6) & 3);
      else fi = Math.floor(p.animT * 1.2) & 1;
      const frame = sp.frames[fi];
      const sx = Math.round(p.x / 2) * 2, sy = Math.round(p.y / 2) * 2;
      c.save();
      c.globalAlpha = vis;
      c.translate(sx, sy);
      c.scale(p.face >= 0 ? 1 : -1, 1);
      c.imageSmoothingEnabled = false;
      c.drawImage(frame, -10 * PX, -27 * PX, 20 * PX, 28 * PX);
      c.restore();
    }

    // 迷彩球衣：保留一圈虚线轮廓（AI 不追抢，真人玩家仍能看清位置）
    if (ghost) {
      c.save();
      c.setLineDash([4, 4]);
      c.strokeStyle = 'rgba(134, 239, 172, 0.55)';
      c.lineWidth = 1.6;
      c.beginPath();
      c.ellipse(p.x, p.y + 1, 16, 8, 0, 0, TAU);
      c.stroke();
      c.restore();
    }
    // 减速 / 霜冻领域内：脚下淡蓝霜圈
    if (p.slowT > 0 || p.frostIn) {
      c.save();
      c.globalAlpha = 0.55;
      c.strokeStyle = '#7dd3fc';
      c.lineWidth = 2;
      c.beginPath();
      c.ellipse(p.x, p.y + 4, 17, 8, 0, 0, TAU);
      c.stroke();
      c.restore();
    }
    // 寒冰冻结：整块冰晶
    if (p.frozenT > 0) {
      c.save();
      roundRect(c, p.x - 15, p.y - 56, 30, 60, 7);
      c.fillStyle = 'rgba(125, 211, 252, 0.46)';
      c.fill();
      c.lineWidth = 2.2;
      c.strokeStyle = 'rgba(224, 242, 254, 0.9)';
      c.stroke();
      c.beginPath();
      c.moveTo(p.x - 9, p.y - 50); c.lineTo(p.x + 4, p.y - 34);
      c.moveTo(p.x + 9, p.y - 44); c.lineTo(p.x + 1, p.y - 22);
      c.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      c.lineWidth = 1.8;
      c.stroke();
      c.restore();
    }
    // 魅惑：粉色光环 + 头顶旋转的爱心与颠倒箭头
    if (p.charmT > 0) {
      const cfl = 0.5 + 0.5 * Math.sin(state.elapsed * 12 + p.i);
      c.save();
      c.strokeStyle = 'rgba(244, 114, 182, ' + (0.55 + 0.4 * cfl).toFixed(2) + ')';
      c.lineWidth = 2.4;
      c.beginPath();
      c.ellipse(p.x, p.y + 3, 21 + cfl * 3, 9.5 + cfl * 1.5, 0, 0, TAU);
      c.stroke();
      // 头顶爱心（两个圆 + 一个三角）
      const hy = p.y - 66 + Math.sin(state.elapsed * 7 + p.i) * 3;
      c.fillStyle = '#f472b6';
      c.beginPath(); c.arc(p.x - 4, hy, 4.6, 0, TAU); c.fill();
      c.beginPath(); c.arc(p.x + 4, hy, 4.6, 0, TAU); c.fill();
      c.beginPath(); c.moveTo(p.x - 8.4, hy + 2.2); c.lineTo(p.x + 8.4, hy + 2.2); c.lineTo(p.x, hy + 11); c.closePath(); c.fill();
      // 颠倒箭头
      c.strokeStyle = '#fbcfe8';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(p.x - 18, p.y - 40); c.lineTo(p.x - 18, p.y - 28);
      c.moveTo(p.x - 22, p.y - 32); c.lineTo(p.x - 18, p.y - 27); c.lineTo(p.x - 14, p.y - 32);
      c.moveTo(p.x + 18, p.y - 28); c.lineTo(p.x + 18, p.y - 40);
      c.moveTo(p.x + 14, p.y - 36); c.lineTo(p.x + 18, p.y - 41); c.lineTo(p.x + 22, p.y - 36);
      c.stroke();
      c.restore();
    }
    // 幻影分身：青色虚影轮廓与剩余时间环
    if (p.isClone) {
      c.save();
      c.setLineDash([5, 4]);
      c.strokeStyle = 'rgba(103, 232, 249, 0.85)';
      c.lineWidth = 2;
      c.beginPath();
      c.ellipse(p.x, p.y + 2, 18, 8, 0, 0, TAU);
      c.stroke();
      c.setLineDash([]);
      const pr = clamp(p.cloneLife / CLONE_LIFE, 0, 1);
      c.strokeStyle = 'rgba(165, 243, 252, 0.9)';
      c.lineWidth = 2.4;
      c.beginPath();
      c.arc(p.x, p.y - 46, 10, -Math.PI / 2, -Math.PI / 2 + TAU * pr);
      c.stroke();
      c.restore();
    }
    // 霜冻寒意累积：头顶细弧
    if (p.chillT > 0 && p.frozenT <= 0) {
      const pr = clamp(p.chillT / FROST_CHILL, 0, 1);
      c.save();
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(125, 211, 252, 0.85)';
      c.beginPath();
      c.arc(p.x, p.y - 44, 12, -Math.PI / 2, -Math.PI / 2 + TAU * pr);
      c.stroke();
      c.restore();
    }
    // 静默领域命中：头顶紫色「沉默」标记
    if (p.silenceT > 0) {
      c.save();
      roundRect(c, p.x - 18, p.y - 78, 36, 17, 8);
      c.fillStyle = 'rgba(76, 29, 149, 0.92)';
      c.fill();
      c.strokeStyle = 'rgba(196, 181, 253, 0.85)';
      c.lineWidth = 1.4;
      c.stroke();
      c.font = 'bold 11px ' + FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#ede9fe';
      c.fillText('沉默', p.x, p.y - 69);
      c.restore();
    }

    // 被滑铲铲晕：头顶转圈的金色星星
    if (p.stunT > 0) {
      const t = state.elapsed * 7;
      c.save();
      for (let k = 0; k < 3; k++) {
        const a = t + k * (TAU / 3);
        const sx = p.x + Math.cos(a) * 15;
        const sy = p.y - 58 + Math.sin(a) * 5;
        c.fillStyle = k === 0 ? '#fde047' : '#fef08a';
        c.strokeStyle = 'rgba(120, 53, 15, 0.75)';
        c.lineWidth = 1.2;
        c.beginPath();
        for (let j = 0; j < 8; j++) {
          const rr = j % 2 === 0 ? 5.4 : 2.4;
          const ang = j * Math.PI / 4;
          const px2 = sx + Math.cos(ang) * rr, py2 = sy + Math.sin(ang) * rr;
          if (j === 0) c.moveTo(px2, py2); else c.lineTo(px2, py2);
        }
        c.closePath();
        c.fill();
        c.stroke();
      }
      c.restore();
    }

    if (p.flash > 0) {
      c.save();
      c.beginPath();
      c.ellipse(p.x, p.y, 24 + (0.45 - Math.min(0.45, p.flash)) * 26, 14 + (0.45 - Math.min(0.45, p.flash)) * 16, 0, 0, TAU);
      c.strokeStyle = 'rgba(255,255,255,' + Math.min(1, p.flash * 2.4).toFixed(3) + ')';
      c.lineWidth = 2.5;
      c.stroke();
      c.restore();
    }
  }

  // 脚下的分段条不区分阵营或主控，避免迷彩期间泄露身份。
  function drawBasicMeter(c, p) {
    if (p.isGK || p.isClone || state.mode === 'penalty' || state.phase === 'goal' ||
        (state.screen !== 'playing' && state.screen !== 'pause')) return;
    const x = Math.round(p.x) - 14, y = Math.round(p.y) + 15;
    c.fillStyle = 'rgba(5,20,32,.86)';
    c.fillRect(x - 1, y - 1, 30, 6);
    c.fillStyle = p.basicCd > 0 ? '#ffcb60' : '#93ffe0';
    c.fillRect(x, y, Math.round(28 * basicProgress(p)), 4);
    c.fillStyle = 'rgba(5,20,32,.60)';
    for (let i = 7; i < 28; i += 7) c.fillRect(x + i, y, 1, 4);
  }

  function drawPlayers(c) {
    const active = state.screen === 'playing' && state.phase !== 'goal';
    const cp = players[state.controlIdx];
    const cp2 = players[state.controlIdx2];
    if (active) {
      const c1 = cp.charmT > 0 ? '#f472b6' : '#fde047';
      const c2 = cp2.charmT > 0 ? '#f472b6' : '#67e8f9';
      if (state.mode !== 'penalty') {
        // 迷彩球衣生效期间隐藏敌方主控的光环与头顶角标（只隐藏主控标识，其他球员不受影响）
        if (!haloHiddenForMain(cp)) drawMainHalo(c, cp, c1);
        if (state.mode === 'versus' && !haloHiddenForMain(cp2)) drawMainHalo(c, cp2, c2);
      } else {
        drawControlPulse(c, cp, state.elapsed, cp.charmT > 0 ? 'rgb(244, 114, 182)' : 'rgb(253, 224, 71)');
        if (state.mode === 'versus') drawControlPulse(c, cp2, state.elapsed, cp2.charmT > 0 ? 'rgb(244, 114, 182)' : 'rgb(103, 232, 249)');
      }
    }
    // 按脚底 y 排序，靠下的球员挡住靠上的（14 个槽位插入排序，无分配，未激活的幻影跳过）
    let dn = 0;
    for (let i = 0; i < TOTAL_PLAYERS; i++) if (players[i].active) drawOrder[dn++] = i;
    for (let i = 1; i < dn; i++) {
      const key = drawOrder[i];
      const ky = players[key].y;
      let j = i - 1;
      while (j >= 0 && players[drawOrder[j]].y > ky) { drawOrder[j + 1] = drawOrder[j]; j--; }
      drawOrder[j + 1] = key;
    }
    for (let n = 0; n < dn; n++) {
      const p = players[drawOrder[n]];
      const isCtrl = p.i === state.controlIdx || (state.mode === 'versus' && p.i === state.controlIdx2);
      drawPlayerSprite(c, p, isCtrl, '');
      drawBasicMeter(c, p);
    }
    if (active) {
      // 迷彩生效期间同样隐藏敌方主控头顶的角标（三角箭头），效果结束恢复
      if (!haloHiddenForMain(cp)) drawControlArrow(c, cp, cp.charmT > 0 ? '#f472b6' : '#fde047', state.elapsed);
      if (state.mode === 'versus' && !haloHiddenForMain(cp2)) drawControlArrow(c, cp2, cp2.charmT > 0 ? '#f472b6' : '#67e8f9', state.elapsed);
      // 射门只显示蓄力条（力量反馈），不再显示球门处的射门位置 / 瞄准指示
      if (state.charging) drawChargeBar(c, cp, state.charge);
      if (state.mode === 'versus' && state.charging2) drawChargeBar(c, cp2, state.charge2);
    }
  }

  function drawBall(c) {
    const heavy = ball.powerStrike && ball.isShot;   // 蓄力重炮：橙红爆裂尾焰 + 滚动电弧
    const power = ball.powerT > 0 || heavy;
    // 普通高速尾迹
    if (!power && ball.trailLen > 2 && ball.speed2 > 130000) {
      for (let k = 0; k < ball.trailLen - 1; k++) {
        const idx = (ball.trailHead - 2 - k + TRAIL_N * 3) % TRAIL_N;
        const a = (1 - k / (TRAIL_N - 1)) * 0.28;
        c.beginPath();
        c.arc(ball.trailX[idx], ball.trailY[idx], 9 - k * 0.3, 0, TAU);
        c.fillStyle = 'rgba(255, 255, 255, ' + a.toFixed(3) + ')';
        c.fill();
      }
    }
    // 重炮：加粗彩色残影 + 光晕
    if (power && ball.trailLen > 2) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      const n = Math.min(ball.trailLen - 1, 18);
      for (let k = n - 1; k >= 0; k--) {
        const idx = (ball.trailHead - 2 - k + TRAIL_N * 3) % TRAIL_N;
        const a = 1 - k / n;
        c.globalAlpha = a * 0.42;
        c.fillStyle = '#fb923c';
        c.beginPath(); c.arc(ball.trailX[idx], ball.trailY[idx], 14 - k * 0.45, 0, TAU); c.fill();
        c.globalAlpha = a * 0.55;
        c.fillStyle = '#fde047';
        c.beginPath(); c.arc(ball.trailX[idx], ball.trailY[idx], 8.5 - k * 0.25, 0, TAU); c.fill();
        if (k < 6) {
          c.globalAlpha = a * 0.8;
          c.fillStyle = '#ffffff';
          c.beginPath(); c.arc(ball.trailX[idx], ball.trailY[idx], 4.5 - k * 0.3, 0, TAU); c.fill();
        }
      }
      const glow = c.createRadialGradient(ball.x, ball.y, 2, ball.x, ball.y, 46);
      glow.addColorStop(0, 'rgba(255, 237, 160, 0.65)');
      glow.addColorStop(0.5, 'rgba(251, 146, 60, 0.28)');
      glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      c.globalAlpha = 1;
      c.fillStyle = glow;
      c.beginPath(); c.arc(ball.x, ball.y, 46, 0, TAU); c.fill();
      c.restore();
    }
    // 影子
    c.beginPath();
    c.ellipse(ball.x + 2, ball.y + 7, 10, 6, 0, 0, TAU);
    c.fillStyle = 'rgba(0, 0, 0, 0.3)';
    c.fill();
    // 蓄力重炮：球体附加脉动光圈
    if (heavy) {
      const hf = 0.6 + 0.4 * Math.sin(state.elapsed * 34);
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 0.85;
      c.beginPath(); c.arc(ball.x, ball.y, 15 + hf * 5, 0, TAU);
      c.fillStyle = 'rgba(251, 146, 60, 0.42)'; c.fill();
      c.strokeStyle = 'rgba(254, 240, 138, 0.85)';
      c.lineWidth = 2.2;
      c.beginPath(); c.arc(ball.x, ball.y, 20 + hf * 4, 0, TAU); c.stroke();
      c.restore();
    }
    // 像素足球（8 帧离散旋转）
    const fi = Math.floor(ball.rot * 2.4) & 7;
    const frame = ballFrames[fi];
    if (frame) {
      c.save();
      c.translate(Math.round(ball.x / 2) * 2, Math.round((ball.y - 2) / 2) * 2);
      c.imageSmoothingEnabled = false;
      c.drawImage(frame, -BALL_DRAW / 2, -BALL_DRAW / 2, BALL_DRAW, BALL_DRAW);
      c.restore();
    }
  }

  function drawPenaltyScene(c) {
    const shooter = penShooter(), keeper = penKeeper();
    const sColor = pen.shooterTeam === 0 ? '#fde047' : '#67e8f9';
    const kColor = pen.keeperTeam === 0 ? '#fde047' : '#67e8f9';
    if (pen.phase === 'penReady' || pen.phase === 'penFlight') {
      if (!pen.aiKeeper) drawControlPulse(c, keeper, state.elapsed, kColor);
      if (!pen.aiShooter) drawControlPulse(c, shooter, state.elapsed, sColor);
    }
    drawPlayerSprite(c, keeper, !pen.aiKeeper, kColor);
    drawPlayerSprite(c, shooter, !pen.aiShooter, sColor);
    drawBall(c);
    if (!pen.aiShooter && pen.phase === 'penReady') {
      // 玩家主罚的点球隐藏一切瞄准 / 射门位置提示，也没有力量条：按一个键从远处助跑，方向由触球瞬间的操作决定
      drawControlArrow(c, shooter, sColor, state.elapsed);
    }
    if (pen.phase === 'penReady' && !pen.aiKeeper) drawControlArrow(c, keeper, kColor, state.elapsed);
  }

  // ---- 屏幕坐标 HUD ----
  function roundRect(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.lineTo(x + w - rr, y);
    c.arcTo(x + w, y, x + w, y + rr, rr);
    c.lineTo(x + w, y + h - rr);
    c.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    c.lineTo(x + rr, y + h);
    c.arcTo(x, y + h, x, y + h - rr, rr);
    c.lineTo(x, y + rr);
    c.arcTo(x, y, x + rr, y, rr);
    c.closePath();
  }

  function drawPill(c, x, y, w, h, bg, border) {
    roundRect(c, x, y, w, h, h / 2);
    c.fillStyle = bg;
    c.fill();
    if (border) { c.lineWidth = 1.5; c.strokeStyle = border; c.stroke(); }
  }

  function drawCoin(c, x, y, r) {
    c.beginPath(); c.arc(x, y, r, 0, TAU);
    c.fillStyle = '#facc15'; c.fill();
    c.beginPath(); c.arc(x, y, r * 0.58, 0, TAU);
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(120, 53, 15, 0.75)'; c.stroke();
  }

  function drawHud(c) {
    if (state.mode === 'penalty' && pen.active) { drawPenaltyHud(c); return; }
    const w = view.cssW, h = view.cssH, u = view.ui, cx = w / 2;
    const cfg = state.cfg;
    const vs = state.mode === 'versus';
    c.textBaseline = 'middle';

    // 中间记分牌
    const bw = 430 * u, bh = 62 * u, bx = cx - bw / 2, by = 9 * u;
    roundRect(c, bx, by, bw, bh, 16 * u);
    c.fillStyle = 'rgba(6, 14, 24, 0.88)';
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = 'rgba(255, 255, 255, 0.13)';
    c.stroke();

    c.font = 'bold ' + (15 * u) + 'px ' + FONT;
    c.textAlign = 'right';
    c.fillStyle = vs ? '#93c5fd' : '#bfdbfe';
    c.fillText((vs ? 'P1 ' : '') + TEAM0, cx - 62 * u, by + 20 * u);
    c.textAlign = 'left';
    c.fillStyle = vs ? '#fca5a5' : cfg.ring;
    c.fillText((vs ? 'P2 ' : '') + cfg.opp, cx + 62 * u, by + 20 * u);

    c.textAlign = 'center';
    c.font = 'bold ' + (26 * u) + 'px ' + FONT;
    c.fillStyle = '#ffffff';
    c.fillText(state.score[0] + ' : ' + state.score[1], cx, by + 19 * u);

    c.font = 'bold ' + (12.5 * u) + 'px ' + FONT;
    if (state.screen === 'menu' || state.screen === 'keys') {
      c.fillStyle = '#fde68a';
      c.fillText('准备开赛', cx, by + 45 * u);
    } else if (state.golden && (state.phase === 'play' || state.phase === 'kickoff')) {
      c.fillStyle = '#fca5a5';
      c.fillText('金球制胜 · 下一球结束比赛', cx, by + 45 * u);
    } else if (state.phase === 'kickoff') {
      c.fillStyle = '#fde68a';
      c.fillText('开球准备', cx, by + 45 * u);
    } else if (state.phase === 'foul') {
      c.fillStyle = '#fde68a';
      c.fillText(foul.stage === 0 ? '裁判查看犯规' : '判罚点球', cx, by + 45 * u);
    } else if (state.phase === 'goal') {
      c.fillStyle = state.lastGoalOwn ? '#e9d5ff' : '#fde68a';
      if (state.lastGoalOwn) {
        if (vs) c.fillText(state.winner === 0 ? 'P2 乌龙球 · P1 得分！' : 'P1 乌龙球 · P2 得分！', cx, by + 45 * u);
        else c.fillText(state.winner === 0 ? '对手乌龙球！' : '乌龙球！', cx, by + 45 * u);
      } else if (vs) c.fillText(state.winner === 0 ? 'P1 进球！' : 'P2 进球！', cx, by + 45 * u);
      else c.fillText(state.winner === 0 ? '进球！' : '对手进球', cx, by + 45 * u);
    } else if (cfg.targetGoals) {
      c.fillStyle = '#a5f3fc';
      c.fillText(matchRuleText(), cx, by + 45 * u);
    } else {
      const t = Math.max(0, Math.ceil(state.timeLeft));
      const mm = Math.floor(t / 60), ss = t % 60;
      const urgent = state.timeLeft <= 10 && state.phase === 'play' && !state.golden;
      c.fillStyle = urgent ? '#fca5a5' : '#e2e8f0';
      c.fillText((mm < 10 ? '0' + mm : '' + mm) + ':' + (ss < 10 ? '0' + ss : '' + ss), cx, by + 45 * u);
    }

    // 左：赛事 + 金币 / 对战信息
    const lw = 196 * u, lh = 56 * u, lx = 14 * u, ly = 10 * u;
    roundRect(c, lx, ly, lw, lh, 14 * u);
    c.fillStyle = 'rgba(6, 14, 24, 0.84)'; c.fill();
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(255, 255, 255, 0.1)'; c.stroke();
    c.textAlign = 'left';
    c.font = 'bold ' + (14 * u) + 'px ' + FONT;
    c.fillStyle = '#fde68a';
    c.fillText(vs ? '双人对战' : cfg.label + ' · ' + diffName(state.difficulty), lx + 14 * u, ly + 17 * u);
    c.font = 'bold ' + (12.5 * u) + 'px ' + FONT;
    if (vs) {
      c.fillStyle = '#93c5fd'; c.fillText('P1', lx + 14 * u, ly + 39 * u);
      c.fillStyle = '#e2e8f0'; c.fillText('对', lx + 38 * u, ly + 39 * u);
      c.fillStyle = '#fca5a5'; c.fillText('P2', lx + 54 * u, ly + 39 * u);
      c.fillStyle = '#f8fafc'; c.fillText('· ' + (cfg.targetGoals ? '不限时' : matchRuleText()), lx + 78 * u, ly + 39 * u);
    } else {
      drawCoin(c, lx + 21 * u, ly + 38 * u, 6.5 * u);
      c.fillStyle = '#f8fafc'; c.fillText('金币 ' + state.coins, lx + 33 * u, ly + 39 * u);
    }

    // 右：强化 / 规则
    const rx = w - 14 * u - lw;
    roundRect(c, rx, ly, lw, lh, 14 * u);
    c.fillStyle = 'rgba(6, 14, 24, 0.84)'; c.fill();
    c.stroke();
    c.font = 'bold ' + (14 * u) + 'px ' + FONT;
    c.fillStyle = '#fde68a';
    c.fillText(vs ? '对战规则' : '球队强化', rx + 14 * u, ly + 17 * u);
    c.font = 'bold ' + (12.5 * u) + 'px ' + FONT;
    c.fillStyle = '#f8fafc';
    if (vs) c.fillText(cfg.targetGoals ? matchRuleText() : '平局：点球 / 金球', rx + 14 * u, ly + 39 * u);
    else c.fillText('强化 ' + totalUpgradeLv() + ' / ' + (UP_COUNT * UP_MAX) + ' 级', rx + 14 * u, ly + 39 * u);

    // 比赛模式标识：普通模式 / 技能模式 + 携带技能
    {
      const skOn = state.skillMode;
      let modeTxt;
      if (!skOn) modeTxt = '普通模式 · 仅基本技能';
      else if (vs) modeTxt = '技能模式 · P1 ' + skillNameForTeam(0) + ' / P2 ' + skillNameForTeam(1);
      else modeTxt = '技能模式 · ' + skillNameForTeam(0);
      c.font = 'bold ' + (11.5 * u) + 'px ' + FONT;
      const mw = c.measureText(modeTxt).width + 26 * u;
      drawPill(c, lx, ly + lh + 6 * u, mw, 22 * u, skOn ? 'rgba(8, 47, 73, 0.88)' : 'rgba(6, 14, 24, 0.82)',
        skOn ? 'rgba(103, 232, 249, 0.55)' : 'rgba(148, 163, 184, 0.45)');
      c.textAlign = 'left';
      c.fillStyle = skOn ? '#a5f3fc' : '#cbd5e1';
      c.fillText(modeTxt, lx + 13 * u, ly + lh + 17.5 * u);
    }

    // 底部操作提示（按当前输入设备切换：键盘 / 手柄）
    if (state.screen === 'playing') {
      const pauseKey = keyLabel(keyCurrent('global', 'pause'));
      const pad1 = padGroupUsesPad(vs ? 'p1' : 'solo');
      const pad2 = vs && padGroupUsesPad('p2');
      const pause1 = pad1 ? padLabels(padSlot(vs ? 'p1' : 'solo')).pause : pauseKey;
      const pause2 = pad2 ? padLabels(padSlot('p2')).pause : pauseKey;
      const pauseTxt = vs && pause1 !== pause2 ? pause1 + ' / ' + pause2 : pause1;
      const hint = vs
        ? 'P1 ' + keySummaryShort('p1', true) + '  ｜  P2 ' + keySummaryShort('p2', true) + '  ｜  ' + pauseTxt + ' 暂停'
        : keySummaryShort('solo') + '  ｜  蓄力时 ↑/↓ 选角度  ｜  ' + pauseTxt + ' 暂停';
      c.font = 'bold ' + (11.5 * u) + 'px ' + FONT;
      const tw = Math.min(w - 28 * u, c.measureText(hint).width + 28 * u);
      drawPill(c, 14 * u, h - 34 * u, tw, 24 * u, 'rgba(6, 14, 24, 0.72)', 'rgba(255,255,255,0.1)');
      c.textAlign = 'left';
      c.fillStyle = 'rgba(226, 232, 240, 0.86)';
      c.fillText(hint, 28 * u, h - 22 * u, tw - 28 * u);
    }

    // 门将持球提示
    const gk = gkHolder();
    if (gk && state.screen === 'playing' && state.phase === 'play') {
      const label = '门将发球中 · 进攻方自动退防';
      c.font = 'bold ' + (13 * u) + 'px ' + FONT;
      const tw = c.measureText(label).width + 34 * u;
      drawPill(c, cx - tw / 2, h - 62 * u, tw, 27 * u, 'rgba(6, 14, 24, 0.86)', 'rgba(253, 224, 71, 0.55)');
      c.textAlign = 'center';
      c.fillStyle = '#fde68a';
      c.fillText(label, cx, h - 48.5 * u);
    }

    // 金球横幅
    if (state.golden && state.phase === 'play' && state.screen === 'playing') {
      const label = '金球加时 · 下一球定胜负';
      c.font = 'bold ' + (13 * u) + 'px ' + FONT;
      const tw = c.measureText(label).width + 40 * u;
      drawPill(c, cx - tw / 2, 82 * u, tw, 26 * u, 'rgba(127, 29, 29, 0.92)', 'rgba(254, 202, 202, 0.6)');
      c.textAlign = 'center';
      c.fillStyle = '#fee2e2';
      c.fillText(label, cx, 95 * u);
    }

    // 时光停滞横幅（紫色，显示剩余秒数）
    if (state.stopT > 0 && state.phase === 'play' && state.mode !== 'penalty' && state.screen === 'playing') {
      const label = '时光停滞 · 仅主控与门将可动 · ' + state.stopT.toFixed(1) + ' 秒';
      c.font = 'bold ' + (13 * u) + 'px ' + FONT;
      const tw2 = c.measureText(label).width + 40 * u;
      drawPill(c, cx - tw2 / 2, 82 * u, tw2, 26 * u, 'rgba(46, 16, 101, 0.92)', 'rgba(196, 181, 253, 0.7)');
      c.textAlign = 'center';
      c.fillStyle = '#ede9fe';
      c.fillText(label, cx, 95 * u);
    }

    // 事件提示（扑救 / 重炮）
    if (state.eventT > 0 && state.screen === 'playing') {
      const a = clamp(state.eventT / 0.35, 0, 1);
      c.save();
      c.globalAlpha = a;
      c.font = 'bold ' + (20 * u) + 'px ' + FONT;
      const tw = c.measureText(state.eventText).width + 46 * u;
      drawPill(c, cx - tw / 2, 118 * u, tw, 36 * u, 'rgba(6, 14, 24, 0.86)', state.eventGood ? 'rgba(134, 239, 172, 0.6)' : 'rgba(253, 224, 71, 0.55)');
      c.textAlign = 'center';
      c.fillStyle = state.eventGood ? '#86efac' : '#fde68a';
      c.fillText(state.eventText, cx, 136 * u);
      c.restore();
    }

    // 屏幕下方左右两侧的冷却面板
    drawCooldownPanels(c);
  }

  function keySummaryShort(g, compact) {
    if (padGroupUsesPad(g)) {
      const m = padLabels(padSlot(g));
      return compact
        ? '摇杆·' + m.pass + '传/切 ' + m.shoot + '射门 ' + m.skill + '技能' + (state.skillMode ? ' ' + m.special + '独特' : '')
        : '左摇杆/十字键 移动 · ' + m.pass + ' 传/切 · ' + m.shoot + ' 射门 · ' + m.skill + ' 技能（疾跑/滑铲）' + (state.skillMode ? ' · ' + m.special + ' 独特技能' : '');
    }
    const c = keyCustom[g] || KEY_DEFAULT[g];
    const mv = keyLabel(c.up) + keyLabel(c.left) + keyLabel(c.down) + keyLabel(c.right);
    if (!state.skillMode) {
      return compact
        ? mv + ' · ' + keyLabel(c.pass) + '传/切 ' + keyLabel(c.shoot) + '射门 ' + keyLabel(c.skill) + '技能'
        : mv + ' 移动 · ' + keyLabel(c.pass) + ' 传/切 · ' + keyLabel(c.shoot) + ' 射门 · ' + keyLabel(c.skill) + ' 技能（疾跑 / 滑铲）';
    }
    return compact
      ? mv + ' · ' + keyLabel(c.pass) + '传/切 ' + keyLabel(c.shoot) + '射门 ' + keyLabel(c.skill) + '技能 ' + keyLabel(c.special) + '独特'
      : mv + ' 移动 · ' + keyLabel(c.pass) + ' 传/切 · ' + keyLabel(c.shoot) + ' 射门 · ' + keyLabel(c.skill) + ' 技能（疾跑 / 滑铲）· ' + keyLabel(c.special) + ' 独特技能';
  }

  // 单个动作的按键提示（手柄或键盘）：面板 / 点球 HUD 提示随当前设备切换
  function keyHintLabel(g, a) {
    if (padGroupUsesPad(g)) {
      const m = padLabels(padSlot(g));
      if (a === 'up') return '↑';
      if (a === 'down') return '↓';
      if (a === 'left') return '←';
      if (a === 'right') return '→';
      if (a === 'shoot' || a === 'pass' || a === 'skill' || a === 'special') return m[a];
    }
    return keyLabel(keyCurrent(g, a));
  }

  function drawDotRow(c, x, y, team, maxDots, colorGoal, colorStop, u) {
    let col = 0;
    for (let i = 0; i < pen.histCount; i++) {
      if (pen.histShooter[i] !== team) continue;
      const dx = x + col * 17 * u;
      const res = pen.histResult[i];
      if (res === 1) {
        c.beginPath(); c.arc(dx, y, 6 * u, 0, TAU); c.fillStyle = colorGoal; c.fill();
        c.beginPath(); c.arc(dx, y, 2.2 * u, 0, TAU); c.fillStyle = 'rgba(15,23,42,0.65)'; c.fill();
      } else {
        c.beginPath(); c.arc(dx, y, 6 * u, 0, TAU); c.fillStyle = colorStop; c.fill();
        c.strokeStyle = 'rgba(6,14,24,0.75)'; c.lineWidth = 1.8 * u;
        c.beginPath(); c.moveTo(dx - 2.6 * u, y - 2.6 * u); c.lineTo(dx + 2.6 * u, y + 2.6 * u);
        c.moveTo(dx + 2.6 * u, y - 2.6 * u); c.lineTo(dx - 2.6 * u, y + 2.6 * u); c.stroke();
      }
      col++;
    }
    for (let i = col; i < maxDots; i++) {
      const dx = x + i * 17 * u;
      c.beginPath(); c.arc(dx, y, 5.5 * u, 0, TAU);
      c.fillStyle = 'rgba(255,255,255,0.06)'; c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.22)'; c.lineWidth = 1.2 * u; c.stroke();
    }
  }

  function penaltyControlsHint() {
    const vs = twoPlayerInput();
    const shooter = vs ? (pen.shooterTeam === 0 ? 'p1' : 'p2') : 'solo';
    const keeper = vs ? (pen.keeperTeam === 0 ? 'p1' : 'p2') : 'solo';
    const hints = [];
    if (!pen.aiShooter) {
      const shot = keyHintLabel(shooter, 'shoot') + (padGroupUsesPad(shooter) ? ' / ' + padLabels(padSlot(shooter)).trigger : '');
      hints.push((vs ? shooter.toUpperCase() : '你') + '主罚：按 ' + shot + ' 助跑，触球时 ' +
        keyHintLabel(shooter, 'up') + '/' + keyHintLabel(shooter, 'down') + ' 定方向');
    }
    if (!pen.aiKeeper) {
      const dive = keyHintLabel(keeper, 'pass') + ' / ' + keyHintLabel(keeper, 'shoot') + (padGroupUsesPad(keeper) ? '' : ' / 空格');
      hints.push((vs ? keeper.toUpperCase() : '你') + '守门：' + keyHintLabel(keeper, 'up') + '/' +
        keyHintLabel(keeper, 'down') + ' 移动 · 方向 + ' + dive + ' 扑救');
    }
    return hints.join('  ｜  ');
  }

  function drawPenaltyHud(c) {
    const w = view.cssW, h = view.cssH, u = view.ui, cx = w / 2;
    const solo = pen.kind === 'solo';
    const match = pen.context === 'match';
    const soloM = pen.context === 'soloMatch';      // 单人征程平局后的踢五防五点球大战
    const l0 = soloM ? TEAM0 : 'P1', l1 = soloM ? state.cfg.opp : 'P2';
    const kickerName = pen.shooterTeam === 0 ? l0 : l1;
    c.textBaseline = 'middle';

    const bw = 520 * u, bh = 96 * u, bx = cx - bw / 2, by = 9 * u;
    roundRect(c, bx, by, bw, bh, 18 * u);
    c.fillStyle = 'rgba(6, 14, 24, 0.9)'; c.fill();
    c.lineWidth = 1.5; c.strokeStyle = 'rgba(250, 204, 21, 0.3)'; c.stroke();

    c.textAlign = 'center';
    c.font = 'bold ' + (12.5 * u) + 'px ' + FONT;
    c.fillStyle = '#fde68a';
    if (match) {
      const sName = pen.shooterTeam === 0
        ? (pen.returnMode === 'versus' ? 'P1 · ' + TEAM0 : TEAM0)
        : (pen.returnMode === 'versus' ? 'P2 · ' : '') + state.cfg.opp;
      c.fillText('点球判罚 · ' + sName + ' 主罚', cx, by + 16 * u);
    } else if (solo) {
      c.fillText('点球大战 · 单人守门 · 五轮制', cx, by + 16 * u);
    } else {
      // 踢五防五：先罚方连罚 5 球（同一段内不换边），再换对方连罚 5 球；战平进入突然死亡（每轮各罚 1 球）
      const rn = pen.sudden
        ? '突然死亡 · 第 ' + (pen.round - 4) + ' 轮 · ' + kickerName + ' 主罚'
        : '踢五防五 · ' + kickerName + ' 连罚 第 ' + Math.min(5, pen.round + 1) + ' / 5 球';
      c.fillText('点球大战 · ' + (soloM ? '单人' : '双人') + ' · ' + rn, cx, by + 16 * u);
    }

    if (match) {
      // 比赛中的点球判罚：记分牌显示当前比赛比分与主罚 / 守门双方
      const vsM = pen.returnMode === 'versus';
      c.font = 'bold ' + (25 * u) + 'px ' + FONT;
      c.fillStyle = '#ffffff';
      c.fillText((vsM ? 'P1 ' : '') + TEAM0 + ' ' + state.score[0] + ' : ' + state.score[1] + ' ' + (vsM ? 'P2 ' : '') + state.cfg.opp, cx, by + 44 * u);
      c.font = 'bold ' + (12 * u) + 'px ' + FONT;
      c.fillStyle = '#93c5fd';
      c.fillText('主罚：' + (vsM ? 'P' + (pen.shooterTeam + 1) : (pen.aiShooter ? 'AI' : '你')), cx - 96 * u, by + 74 * u);
      c.fillStyle = '#fca5a5';
      c.fillText('守门：' + (vsM ? 'P' + (pen.keeperTeam + 1) : (pen.aiKeeper ? 'AI' : '你')), cx + 96 * u, by + 74 * u);
    } else if (solo) {
      c.font = 'bold ' + (27 * u) + 'px ' + FONT;
      c.fillStyle = '#ffffff';
      c.fillText('阻止 ' + pen.aiSaves + ' : ' + pen.aiGoals + ' 进球', cx, by + 43 * u);
      c.font = 'bold ' + (12 * u) + 'px ' + FONT;
      c.fillStyle = '#93c5fd';
      c.fillText('你（蓝鲸门将）', cx - 110 * u, by + 74 * u);
      c.fillStyle = '#fca5a5';
      c.fillText('AI 射手', cx + 110 * u, by + 74 * u);
      drawDotRow(c, cx - 30 * u, by + 74 * u, 1, 5, '#fb7185', '#67e8f9', u);
      // 单人模式的点统一画在中间一行：左侧标签只是说明
    } else {
      c.font = 'bold ' + (25 * u) + 'px ' + FONT;
      c.fillStyle = '#ffffff';
      c.fillText(soloM ? (TEAM0 + ' ' + pen.goals[0] + ' : ' + pen.goals[1] + ' ' + state.cfg.opp) : ('P1 ' + pen.goals[0] + ' : ' + pen.goals[1] + ' P2'), cx, by + 42 * u);
      c.font = 'bold ' + (12 * u) + 'px ' + FONT;
      c.fillStyle = '#93c5fd'; c.textAlign = 'right';
      c.fillText(l0, cx - 66 * u, by + 64 * u);
      c.fillStyle = '#fca5a5'; c.fillText(l1, cx - 66 * u, by + 82 * u);
      c.textAlign = 'left';
      const totalRounds = Math.max(5, pen.round + 1);
      drawDotRow(c, cx - 58 * u, by + 64 * u, 0, totalRounds, '#fde047', '#67e8f9', u);
      drawDotRow(c, cx - 58 * u, by + 82 * u, 1, totalRounds, '#fde047', '#67e8f9', u);
      // 当前主罚方提示（与「连罚第几球」一致）
      c.font = 'bold ' + (11.5 * u) + 'px ' + FONT;
      c.fillStyle = pen.shooterTeam === 0 ? '#93c5fd' : '#fca5a5';
      c.textAlign = 'right';
      c.fillText(pen.phase === 'penReady' || pen.phase === 'penFlight' ? (pen.shooterTeam === 0 ? l0 + ' 主罚' : l1 + ' 主罚') : '', bx + bw - 16 * u, by + 42 * u);
    }

    // 底部操作提示
    if (state.screen === 'playing' && (pen.phase === 'penReady' || pen.phase === 'penFlight')) {
      const hint = penaltyControlsHint();
      c.font = 'bold ' + (12.5 * u) + 'px ' + FONT;
      const tw = Math.min(w - 24 * u, c.measureText(hint).width + 34 * u);
      drawPill(c, cx - tw / 2, h - 42 * u, tw, 28 * u, 'rgba(6, 14, 24, 0.84)', 'rgba(255,255,255,0.14)');
      c.textAlign = 'center';
      c.fillStyle = '#e2e8f0';
      c.fillText(hint, cx, h - 28 * u, tw - 34 * u);
    }

    // 回合结果大横幅
    if (pen.phase === 'penResult' || pen.phase === 'penOver') {
      const t = pen.resultT;
      const pop = 1 + 0.28 * Math.max(0, 1 - t * 6);
      const fade = (pen.phase === 'penResult' && t > PEN_RESULT_HOLD - 0.3) ? Math.max(0, (PEN_RESULT_HOLD - t) / 0.3) : 1;
      const gold = pen.lastResult === 1;
      const cyan = pen.lastResult === 2 || pen.lastResult === 3;
      c.save();
      c.globalAlpha = fade;
      c.translate(cx, h * 0.43);
      c.scale(pop, pop);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = 'italic bold ' + (78 * u) + 'px ' + FONT;
      c.lineWidth = 12 * u;
      c.strokeStyle = gold ? 'rgba(120, 53, 15, 0.92)' : 'rgba(8, 24, 34, 0.9)';
      c.strokeText(pen.lastText, 0, -8 * u);
      c.fillStyle = gold ? '#fde047' : cyan ? '#67e8f9' : '#fecaca';
      c.fillText(pen.lastText, 0, -8 * u);
      c.font = 'bold ' + (19 * u) + 'px ' + FONT;
      c.lineWidth = 6 * u;
      c.strokeStyle = 'rgba(4, 12, 10, 0.8)';
      c.strokeText(pen.lastSub, 0, 48 * u);
      c.fillStyle = '#ffffff';
      c.fillText(pen.lastSub, 0, 48 * u);
      c.restore();
    }
  }

  function drawFieldText(c) {
    if (state.screen !== 'playing') return;
    const w = view.cssW, h = view.cssH, u = view.ui, cx = w / 2, cy = h * 0.43;
    if (state.mode === 'penalty') return;
    if (state.phase === 'kickoff') {
      const a = clamp(state.phaseT / 1.25, 0, 1);
      c.save();
      c.globalAlpha = 0.3 + 0.55 * a;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'bold ' + (40 * u) + 'px ' + FONT;
      c.lineWidth = 7 * u; c.strokeStyle = 'rgba(4, 12, 10, 0.7)';
      c.strokeText('准备开球', cx, cy);
      c.fillStyle = '#fef9c3';
      c.fillText('准备开球', cx, cy);
      c.restore();
    } else if (state.phase === 'foul' && foul.stage === 1) {
      // 裁判鸣哨指向点球点后弹出「犯规，点球」，与随后点球画面的提示保持连贯
      const t = foul.whistleT;
      const fade = clamp(t / 0.16, 0, 1) * clamp(state.phaseT / 0.28, 0, 1);
      const pop = 1 + 0.18 * Math.max(0, 1 - t * 6);
      c.save();
      c.globalAlpha = fade;
      c.translate(cx, cy);
      c.scale(pop, pop);
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'italic bold ' + (58 * u) + 'px ' + FONT;
      c.lineWidth = 10 * u; c.strokeStyle = 'rgba(69, 26, 3, 0.9)';
      c.strokeText('犯规，点球', 0, -10 * u);
      c.fillStyle = '#fde047';
      c.fillText('犯规，点球', 0, -10 * u);
      c.font = 'bold ' + (18 * u) + 'px ' + FONT;
      c.lineWidth = 5 * u; c.strokeStyle = 'rgba(4, 12, 10, 0.8)';
      const sub = (foul.shooterTeam === 0 ? TEAM0 : state.cfg.opp) + ' 获得点球 · 裁判指向点球点';
      c.strokeText(sub, 0, 40 * u);
      c.fillStyle = '#ffffff';
      c.fillText(sub, 0, 40 * u);
      c.restore();
    } else if (state.phase === 'goal') {
      const t = 1.9 - state.phaseT;
      const pop = 1 + 0.25 * Math.max(0, 1 - t * 5);
      const fade = state.phaseT < 0.35 ? Math.max(0, state.phaseT / 0.35) : 1;
      const own = state.lastGoalOwn;
      const gold = state.winner === 0;
      c.save();
      c.globalAlpha = fade;
      c.translate(cx, cy);
      c.scale(pop, pop);
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = 'italic bold ' + ((own ? 66 : 92) * u) + 'px ' + FONT;
      c.lineWidth = 13 * u;
      const title = own ? '乌龙球！' : 'GOAL!';
      const stroke = own ? 'rgba(76, 29, 149, 0.92)' : (gold ? 'rgba(120, 53, 15, 0.92)' : 'rgba(15, 23, 42, 0.9)');
      const fill = own ? '#e9d5ff' : (gold ? '#fde047' : '#fecaca');
      c.strokeStyle = stroke;
      c.strokeText(title, 0, -8 * u);
      c.fillStyle = fill;
      c.fillText(title, 0, -8 * u);
      c.font = 'bold ' + (22 * u) + 'px ' + FONT;
      c.lineWidth = 6 * u;
      let sub;
      if (gold) sub = state.mode === 'versus' ? 'P1 · ' + TEAM0 + ' 进球！' : TEAM0 + ' 进球！';
      else sub = state.mode === 'versus' ? 'P2 · ' + state.cfg.opp + ' 进球！' : state.cfg.opp + ' 进球';
      if (own) sub = state.winner === 0 ? (state.cfg.opp + ' 自摆乌龙，' + TEAM0 + ' 得分！') : (TEAM0 + ' 自摆乌龙，' + state.cfg.opp + ' 得分！');
      c.strokeStyle = 'rgba(4, 12, 10, 0.78)';
      c.strokeText(sub, 0, 48 * u);
      c.fillStyle = '#ffffff';
      c.fillText(sub, 0, 48 * u);
      c.restore();
    }
  }

  // 时光停滞的视觉暗屏是否生效
  function stopVisualActive() {
    return state.stopT > 0 && state.phase === 'play' && state.mode !== 'penalty' && state.screen === 'playing';
  }

  // 暗屏后重新点亮：足球、双方主控球员、双方门将保持鲜艳原色（其余球员被冻结并留在暗幕下）
  function drawStopVivid(c) {
    drawBall(c);
    let dn = 0;
    for (let i = 0; i < TOTAL_PLAYERS; i++) {
      const p = players[i];
      if (!p.active) continue;
      if (!p.isGK && !isMainPlayer(p)) continue;
      drawOrder[dn++] = i;
    }
    for (let i = 1; i < dn; i++) {
      const key = drawOrder[i];
      const ky = players[key].y;
      let j = i - 1;
      while (j >= 0 && players[drawOrder[j]].y > ky) { drawOrder[j + 1] = drawOrder[j]; j--; }
      drawOrder[j + 1] = key;
    }
    for (let n = 0; n < dn; n++) {
      const p = players[drawOrder[n]];
      const isCtrl = p.i === state.controlIdx || (state.mode === 'versus' && p.i === state.controlIdx2);
      if (isHumanCtrlPlayer(p) && !haloHiddenForMain(p)) {
        drawMainHalo(c, p, p.charmT > 0 ? '#f472b6' : (p.team === 0 ? '#fde047' : '#67e8f9'));
      }
      drawPlayerSprite(c, p, isCtrl, '');
      drawBasicMeter(c, p);
    }
    const cp = players[state.controlIdx];
    if (cp && cp.active && !haloHiddenForMain(cp)) drawControlArrow(c, cp, cp.charmT > 0 ? '#f472b6' : '#fde047', state.elapsed);
    if (state.mode === 'versus') {
      const cp2 = players[state.controlIdx2];
      if (cp2 && cp2.active && !haloHiddenForMain(cp2)) drawControlArrow(c, cp2, cp2.charmT > 0 ? '#f472b6' : '#67e8f9', state.elapsed);
    }
    if (state.charging) drawChargeBar(c, cp, state.charge);
    if (state.mode === 'versus' && state.charging2) drawChargeBar(c, players[state.controlIdx2], state.charge2);
  }

  function render() {
    if (!bgBuilt) buildBackground();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const z = view.baseZoom * cam.zoom;
    const ox = view.cssW / 2 - cam.x * z + cam.shakeX;
    const oy = view.cssH / 2 - cam.y * z + cam.shakeY;
    ctx.setTransform(view.dpr * z, 0, 0, view.dpr * z, view.dpr * ox, view.dpr * oy);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bgCanvas, 0, 0, WORLD.w, WORLD.h);
    drawSkillGround(ctx);
    drawRings(ctx);
    if (!(state.mode === 'penalty' && pen.active)) drawGkZone(ctx);
    drawParticles(ctx, false);
    if (state.mode === 'penalty' && pen.active) drawPenaltyScene(ctx);
    else { drawPlayers(ctx); drawBall(ctx); drawSkillWalls(ctx); drawReferee(ctx); }
    drawParticles(ctx, true);

    // 时光停滞：暗幕覆盖全场，只重新点亮双方主控、门将与足球
    if (stopVisualActive()) {
      ctx.fillStyle = 'rgba(6, 10, 28, 0.64)';
      ctx.fillRect(-4000, -4000, 10000, 10000);
      drawStopVivid(ctx);
    }

    // 屏幕坐标 HUD
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    drawHud(ctx);
    drawFieldText(ctx);
    if (state.flash > 0.01) {
      ctx.fillStyle = 'rgba(255, 255, 255, ' + (state.flash * 0.42).toFixed(3) + ')';
      ctx.fillRect(0, 0, view.cssW, view.cssH);
    }
  }

  // ---- 镜头跟随与视口 ----
  function updateCamera(dt) {
    const inPen = state.mode === 'penalty' && pen.active && (state.screen === 'playing' || state.screen === 'pause' || state.screen === 'penEnd');
    let tzoom, tx, ty;
    if (inPen) {
      tzoom = 1.16 + state.zoomPunch;
      tx = pen.shooterTeam === 0 ? FR - 210 : FIELD.x + 210;
      ty = CY;
    } else if (state.phase === 'foul' && state.screen === 'playing') {
      // 判罚衔接：镜头提前推到与点球画面一致的 1.16 倍，切入点球时缩放不再跳变
      tzoom = 1.16 + state.zoomPunch;
      tx = (foul.refX + foul.x) * 0.5;
      ty = (foul.refY + foul.y) * 0.5;
    } else {
      tzoom = 1 + state.zoomPunch;
      if (state.screen === 'menu' || state.screen === 'keys') {
        state.menuT += dt;
        tx = CX + Math.sin(state.menuT * 0.22) * 170;
        ty = CY + Math.cos(state.menuT * 0.17) * 46;
      } else {
        tx = ball.x + ball.vx * 0.12;
        ty = ball.y + ball.vy * 0.12;
      }
    }
    const z = Math.max(0.6, tzoom);
    const halfW = (view.cssW / (view.baseZoom * z)) * 0.5;
    const halfH = (view.cssH / (view.baseZoom * z)) * 0.5;
    if (halfW * 2 >= WORLD.w) tx = CX; else tx = clamp(tx, halfW, WORLD.w - halfW);
    if (halfH * 2 >= WORLD.h) ty = CY; else ty = clamp(ty, halfH, WORLD.h - halfH);
    cam.tx = tx; cam.ty = ty; cam.zoom = z;
    if (cam.snap) { cam.x = tx; cam.y = ty; cam.snap = false; }
    else {
      const k = 1 - Math.exp(-(inPen ? 8.5 : 5.2) * dt);
      cam.x += (tx - cam.x) * k;
      cam.y += (ty - cam.y) * k;
    }
    if (state.shake > 0.3) {
      cam.shakeX = (vrng() - 0.5) * state.shake * view.ui;
      cam.shakeY = (vrng() - 0.5) * state.shake * view.ui;
    } else { cam.shakeX = 0; cam.shakeY = 0; }
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width > 10 ? rect.width : window.innerWidth;
    const cssH = rect.height > 10 ? rect.height : window.innerHeight;
    view.cssW = cssW; view.cssH = cssH; view.dpr = dpr;
    view.baseZoom = Math.min(Math.max(cssW / 960, cssH / 600), Math.max(0.45, cssW / 560));
    view.ui = clamp(Math.min(cssW / 1280, cssH / 720), 0.62, 1.9);
    view.viewW = cssW / view.baseZoom; view.viewH = cssH / view.baseZoom;
    const bw = Math.round(cssW * dpr), bh = Math.round(cssH * dpr);
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cam.snap = true;
  }
  // ======================================================================
  // 十、粒子、DOM 面板、测试钩子与主循环
  // ======================================================================
  function emitParticle(x, y, vx, vy, life, size, color, grav, square, line) {
    for (let n = 0; n < P_MAX; n++) {
      const idx = (pCursor + n) % P_MAX;
      const pt = particles[idx];
      if (pt.active) continue;
      pCursor = (idx + 1) % P_MAX;
      pt.active = true;
      pt.x = x; pt.y = y; pt.vx = vx; pt.vy = vy;
      pt.life = life; pt.max = life; pt.size = size; pt.color = color; pt.grav = grav;
      pt.square = !!square; pt.line = !!line; pt.rot = vrng() * TAU;
      return;
    }
  }

  function spawnKick(x, y, n) {
    for (let i = 0; i < n; i++) {
      const a = vrng() * TAU, s = 40 + vrng() * 95;
      emitParticle(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.26 + vrng() * 0.2, 2 + vrng() * 2, '#d9f99d', 60, false, false);
    }
  }

  function spawnConfetti(team) {
    const baseX = team === 0 ? FR - 6 : FIELD.x + 6;
    for (let i = 0; i < 70; i++) {
      const a = team === 0 ? Math.PI + (vrng() - 0.5) * 2.2 : (vrng() - 0.5) * 2.2;
      const s = 120 + vrng() * 360;
      emitParticle(baseX, CY + (vrng() - 0.5) * 180, Math.cos(a) * s, Math.sin(a) * s - 90,
        1.1 + vrng() * 0.9, 3 + vrng() * 3, CONFETTI[(vrng() * CONFETTI.length) | 0], 260, true, false);
    }
  }

  function resetParticles() {
    for (let i = 0; i < P_MAX; i++) particles[i].active = false;
    pCursor = 0;
    for (let i = 0; i < RING_MAX; i++) rings[i].active = false;
    ringCursor = 0;
  }

  function updateParticles(dt) {
    for (let i = 0; i < P_MAX; i++) {
      const pt = particles[i];
      if (!pt.active) continue;
      pt.life -= dt;
      if (pt.life <= 0) { pt.active = false; continue; }
      pt.vy += pt.grav * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 1 - 0.9 * dt;
      pt.rot += dt * 6;
    }
  }

  // ---- DOM ----
  let dom = null;

  function blurFocus() {
    const el = document.activeElement;
    if (el && el !== document.body && typeof el.blur === 'function') el.blur();
  }

  function showPanel(name) {
    for (const k in dom.panels) {
      if (k === name) dom.panels[k].classList.remove('hidden');
      else dom.panels[k].classList.add('hidden');
    }
    dom.overlay.classList.remove('hidden');
    blurFocus();
    padResetNav();
  }

  function hidePanels() {
    dom.overlay.classList.add('hidden');
    blurFocus();
    padResetNav();
  }

  // ---- 手柄：面板导航焦点（用 class 标记，不依赖浏览器 DOM 焦点，避免抢走键盘焦点）----
  function isMenuScreen() {
    const s = state.screen;
    return s === 'menu' || s === 'sound' || s === 'setup' || s === 'pause' || s === 'result' || s === 'champion' || s === 'versusEnd' || s === 'draw' || s === 'penEnd' || s === 'keys';
  }
  function activePanelEl() {
    if (!dom || !dom.panels) return null;
    for (const k in dom.panels) {
      const el = dom.panels[k];
      if (el && !el.classList.contains('hidden')) return el;
    }
    return null;
  }
  function padResetNav() {
    if (padSys.nav.focus && padSys.nav.focus.classList) padSys.nav.focus.classList.remove('pad-focus');
    padSys.nav.focus = null;
    padSys.nav.screen = '';
    padSys.nav.dir = '';
    padSys.nav.hold = 0;
  }
  function padFocusId() {
    const f = padSys.nav.focus;
    if (!f) return '';
    if (f.id) return f.id;
    if (f.dataset) {
      if (f.dataset.skill !== undefined) return 'skill-' + f.dataset.skill;
      if (f.dataset.action) return (f.dataset.group || '') + '-' + f.dataset.action;
      if (f.dataset.diff) return 'diff-' + f.dataset.diff;
      if (f.dataset.time) return 'time-' + f.dataset.time;
      if (f.dataset.target !== undefined) return 'target-' + f.dataset.target;
    }
    return (f.className || '').split(' ')[0] || 'button';
  }
  function padVisibleControls() {
    const panel = activePanelEl();
    if (!panel) return [];
    const els = panel.querySelectorAll('button, select, input[type="checkbox"], input[type="range"]');
    return Array.from(els).filter(function (el) { return !el.disabled && el.getClientRects().length; });
  }
  function padSetFocus(el) {
    if (padSys.nav.focus === el) return;
    if (padSys.nav.focus && padSys.nav.focus.classList) padSys.nav.focus.classList.remove('pad-focus');
    padSys.nav.focus = el;
    if (el) {
      el.classList.add('pad-focus');
      try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (err) { /* 忽略滚动失败 */ }
    }
  }
  function padNavSync() {
    if (!isMenuScreen() || !dom) { padResetNav(); return; }
    const cur = padSys.nav.focus;
    if (padSys.nav.screen === state.screen && cur && !cur.disabled && cur.getClientRects().length) return;
    padSys.nav.screen = state.screen;
    const list = padVisibleControls();
    const primary = list.find(function (el) { return el.matches('.btn.primary'); });
    padSetFocus(primary || list[0] || null);
  }
  function padNavMove(dir) {
    if (capture) return;
    padNavSync();
    const cur = padSys.nav.focus;
    if (!cur) return;
    if (cur.type === 'range' && (dir === 'left' || dir === 'right')) {
      cur.value = Number(cur.value) + (dir === 'left' ? -5 : 5);
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    // 技能网格独立滚动。把所有行按比例排在网格内，避免屏幕外的卡片与模式、开始按钮重叠。
    const grid = dom.skillGrid;
    const box = grid && grid.getBoundingClientRect();
    function center(el) {
      const r = el.getBoundingClientRect();
      let y = r.top + r.height / 2;
      if (el.parentElement === grid && grid.scrollHeight) {
        y = box.top + (y - box.top + grid.scrollTop) * box.height / grid.scrollHeight;
      }
      return { x: r.left + r.width / 2, y: y };
    }
    const from = center(cur);
    const horizontal = dir === 'left' || dir === 'right';
    const sign = dir === 'left' || dir === 'up' ? -1 : 1;
    let best = null, bestScore = Infinity;
    for (const el of padVisibleControls()) {
      if (el === cur) continue;
      const to = center(el);
      const dx = to.x - from.x, dy = to.y - from.y;
      const along = sign * (horizontal ? dx : dy);
      if (along < 4) continue;
      // 左右仅在同一行移动，上下先找相邻行，再选最近一列。键盘组各列的说明高度可能不同。
      const keyPair = cur.classList.contains('key-btn') && el.classList.contains('key-btn');
      if (horizontal && Math.abs(dy) > (keyPair ? 16 : 4)) continue;
      const score = horizontal ? along + Math.abs(dy) : along + Math.abs(dx) * (keyPair ? 0.5 : 0.01);
      if (score < bestScore) { bestScore = score; best = el; }
    }
    if (best) padSetFocus(best);
  }
  function padNavConfirm() {
    if (capture) {
      setKeysMsg('录制中：请按键盘键或鼠标左 / 中 / 右键完成绑定（Esc 取消）；手柄使用固定映射，可在下方「手柄」区调整布局 / 死区 / 灵敏度', true);
      return;
    }
    padNavSync();
    const f = padSys.nav.focus;
    if (f && document.contains(f) && !f.disabled) {
      if (f.tagName === 'SELECT' && f.options.length) {
        // 原生下拉弹层无法接收 Gamepad 输入，A 逐项循环并复用鼠标设置的保存逻辑。
        for (let i = 1; i <= f.options.length; i++) {
          const next = (f.selectedIndex + i) % f.options.length;
          if (f.options[next].disabled) continue;
          f.selectedIndex = next;
          f.dispatchEvent(new Event('change', { bubbles: true }));
          break;
        }
      } else {
        f.click();
      }
    } else {
      primaryAction();
    }
  }
  function padNavBack() {
    if (capture) { cancelCapture('已取消，按键未改动'); return; }
    const s = state.screen;
    if (s === 'setup') closeSetup();
    else if (s === 'keys') closeKeyPanel();
    else if (s === 'sound') closeSound();
    else if (s === 'pause') togglePause();
    else if (s === 'draw' || s === 'champion' || s === 'versusEnd' || s === 'penEnd') goMenu();
  }
  function padNavStart() {
    if (capture) return;
    const s = state.screen;
    if (s === 'playing') togglePause();
    else if (s === 'pause') togglePause();
    else if (s === 'keys') closeKeyPanel();
    else if (s === 'sound') closeSound();
    else if (s === 'menu') openSetup('solo');
    else if (s === 'setup') confirmSetupStart();
    else if (s === 'result' || s === 'champion' || s === 'versusEnd' || s === 'draw' || s === 'penEnd') primaryAction();
  }
  function padCardText(group) {
    const slot = padSlot(group);
    if (padSys.slots[slot] === null) return keySummaryLine(group);
    const m = padLabels(slot);
    const actions = m.pass + ' 传/切 · ' + m.shoot + ' / ' + m.trigger + ' 射门 · ' + m.skill + ' 疾跑/滑铲 · ' + m.special + ' 独特技能';
    if (group === 'solo') return '左摇杆移动，轻推慢走，推满全速。\n' + actions + '\n按住射门键蓄力，调整摇杆角度后松开射门。';
    return '手柄 #' + (padSys.slots[slot] + 1) + ' · ' + actions;
  }

  function padDeviceLabel(device) { return '#' + (device.index + 1) + ' ' + padShortName(device.id); }
  function refreshPadSelect(role) {
    const select = dom.padDevices[role], pref = padSys.cfg[role];
    const other = role === 'p1' ? 'p2' : 'p1';
    const current = padSys.devices.find(d => d.index === padSys.slots[padSlot(role)]);
    const auto = pref === 'auto' && current ? '自动 · ' + padDeviceLabel(current) : '自动分配';
    const options = [new Option(auto, 'auto')];
    for (const device of padSys.devices) {
      const swap = padSys.cfg[other] !== 'auto' && device.index === padSys.slots[padSlot(other)];
      const suffix = swap ? '（与 ' + other.toUpperCase() + ' 交换）' : device.priority === 1 ? '（需手动选择）' : '';
      const option = new Option(padDeviceLabel(device) + suffix, String(device.index));
      option.title = device.id;
      options.push(option);
    }
    options.push(new Option('仅键鼠', 'none'));
    if (typeof pref === 'object' && !current) {
      const offline = new Option('离线 · ' + padDeviceLabel(pref), 'offline');
      offline.disabled = true;
      options.push(offline);
    }
    select.replaceChildren(...options);
    select.value = typeof pref === 'string' ? pref : (current ? String(current.index) : 'offline');
    select.title = select.selectedOptions[0].textContent;
  }

  function refreshPadUI() {
    if (!dom) return;
    const cfg = padSys.cfg, conn = padSys.connected;
    document.body.classList.toggle('pad-connected', conn.length > 0);
    const layouts = padLabelSet(), m = layouts[cfg.layout];
    const parts = [];
    for (const player of ['p1', 'p2']) {
      const slot = padSlot(player);
      const gp = padSys.gps[padSys.slots[slot]];
      if (!gp) continue;
      const role = (slot === padSlot('solo') ? '单人 / ' : '') + player.toUpperCase();
      const duplicate = conn.some(other => other.index !== gp.index && other.id === gp.id);
      parts.push((duplicate ? padDeviceLabel(gp) : padShortName(gp.id)) + '（' + role + '）');
    }
    const active = parts.length > 0;
    if (conn.length > parts.length) parts.push((conn.length - parts.length) + ' 只待用');
    const offline = ['p1', 'p2'].filter(role => typeof cfg[role] === 'object' && padSys.slots[padSlot(role)] === null);
    let status = '未连接';
    if (conn.length) status = '已连接：' + parts.join(' · ');
    else if (padSys.unavailable) status = '此页面无法读取手柄，请使用支持 Gamepad 的浏览器并检查页面权限';
    else if (padSys.devices.length) status = '发现未确认的设备';
    if (offline.length) status += ' · ' + offline.join(' / ').toUpperCase() + ' 指定手柄离线';
    dom.padStatus.textContent = status;
    dom.padStatus.classList.toggle('on', conn.length > 0);
    dom.padMenuLine.textContent = active
      ? '手柄' + status + ' · 左摇杆 / 十字键 选择 · ' + m.confirm + ' 确认 · ' + m.back + ' 返回 · ' + m.pause + ' 暂停 / 确认'
      : '手柄：' + status + (padSys.unavailable ? '' : padSys.devices.length ? ' · 可在按键设置中选择设备' : '（连接 USB / 蓝牙手柄后，在当前页面按一下手柄按键）');
    for (const role of ['p1', 'p2']) refreshPadSelect(role);
    dom.padPlayer.disabled = !autoPads();
    dom.padMapNote.textContent = (autoPads() ? '双方自动时，单人跟随开赛手柄。' : '手动分配时，单人使用 P1 设置。指定手柄离线时保留位置。') +
      (active || padSys.editing !== null ? '摇杆移动焦点，' + m.confirm + ' 切换选项，' + m.back + ' 返回。' : '连接后按一下手柄按键，未自动识别的设备可在上方选择。');
    dom.padDeadzone.value = String(cfg.deadzone);
    dom.padSens.value = String(cfg.curve);
    for (const option of dom.padLayout.options) {
      const l = layouts[option.value];
      option.textContent = l.pass + ' 传 · ' + l.shoot + ' 射门 · ' + l.skill + ' 技能 · ' + l.special + ' 独特';
    }
    dom.padLayout.value = cfg.layout;
    dom.padPlayer.value = cfg.player;
    dom.padRumble.checked = cfg.rumble;
    for (const key of document.querySelectorAll('kbd[data-pad]')) key.textContent = m[key.dataset.pad];
    dom.cardSoloPad.textContent = padCardText('solo');
    dom.cardP1Pad.textContent = 'P1 ' + padCardText('p1');
    dom.cardP2Pad.textContent = 'P2 ' + padCardText('p2');
  }

  function diffName(id) {
    for (let i = 0; i < DIFFICULTIES.length; i++) if (DIFFICULTIES[i].id === id) return DIFFICULTIES[i].name;
    return '';
  }

  function refreshDiffUI() {
    if (!dom || !dom.diffBtns) return;
    let desc = '';
    for (let i = 0; i < DIFFICULTIES.length; i++) {
      const d = DIFFICULTIES[i];
      const on = d.id === state.difficulty;
      if (on) desc = d.desc;
      for (let g = 0; g < dom.diffBtns.length; g++) {
        const btn = dom.diffBtns[g];
        if (btn.dataset.diff === d.id) btn.classList.toggle('active', on);
      }
    }
    dom.diffDescs[0].textContent = desc;
    dom.diffDescs[1].textContent = desc;
    dom.diffTitle.textContent = state.mode === 'versus' ? '双人模式不受难度影响' : state.mode === 'penalty' ? '点球大战使用当前难度' : '';
  }

  function refreshVersusTimeUI() {
    if (!dom || !dom.timeBtns) return;
    let desc = '';
    for (let i = 0; i < VERSUS_TIMES.length; i++) {
      const t = VERSUS_TIMES[i];
      const on = t.sec === state.versusTime;
      if (on) desc = t.desc;
      for (let g = 0; g < dom.timeBtns.length; g++) {
        const btn = dom.timeBtns[g];
        if (Number(btn.dataset.time) === t.sec) btn.classList.toggle('active', on);
      }
    }
    if (dom.timeDesc) dom.timeDesc.textContent = desc;
  }

  function setVersusTime(sec) {
    let ok = false;
    for (let i = 0; i < VERSUS_TIMES.length; i++) if (VERSUS_TIMES[i].sec === sec) ok = true;
    if (!ok) return;
    state.versusTime = sec;
    state.formatPrefs.versus.format = 'standard';
    try { window.localStorage.setItem(TIME_KEY, String(sec)); } catch (err) { /* 忽略 */ }
    refreshVersusTimeUI();
  }

  function refreshFormatUI() {
    const prefs = state.formatPrefs[state.setupKind];
    const limits = FORMAT_LIMITS[prefs.format];
    for (const btn of dom.formatBtns) btn.setAttribute('aria-pressed', String(btn.dataset.format === prefs.format));
    dom.formatEditor.classList.toggle('hidden', !limits);
    dom.formatValue.disabled = !limits;
    if (!limits) {
      dom.formatDesc.textContent = state.setupKind === 'versus'
        ? '主菜单预设 ' + state.versusTime + ' 秒，平局可选点球或金球'
        : '按轮次计时，平局可选点球或金球';
      return;
    }
    dom.formatValue.max = limits.max;
    dom.formatValue.value = prefs[prefs.format];
    dom.formatValue.setAttribute('aria-label', limits.label + '（' + limits.unit + '）');
    dom.formatUnit.textContent = limits.unit;
    dom.formatMinus.setAttribute('aria-label', '减少 ' + limits.step + ' ' + limits.unit);
    dom.formatPlus.setAttribute('aria-label', '增加 ' + limits.step + ' ' + limits.unit);
    dom.formatDesc.textContent = prefs.format === 'race'
      ? '不限时，先达到目标者获胜（1–' + limits.max + ' 球）'
      : '每场 1–' + limits.max + ' 秒，平局可选点球或金球';
  }

  function adjustFormatValue(direction) {
    const prefs = state.formatPrefs[state.setupKind];
    const limits = FORMAT_LIMITS[prefs.format];
    prefs[prefs.format] = clamp(prefs[prefs.format] + direction * limits.step, 1, limits.max);
    refreshFormatUI();
  }

  // ---- 比赛模式 / 携带技能选择 ----
  function buildSkillCards() {
    if (!dom || !dom.skillGrid) return;
    dom.skillGrid.innerHTML = '';
    dom.skillCards = [];
    for (let k = 0; k < SKILL_COUNT; k++) {
      const d = SKILLS[k];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'skill-card';
      btn.dataset.skill = String(k);
      btn.setAttribute('aria-pressed', 'false');
      btn.style.setProperty('--sc-color', d.color);
      const ico = document.createElement('span'); ico.className = 'sc-icon'; ico.textContent = d.icon;
      btn.appendChild(ico);
      const head = document.createElement('span'); head.className = 'sc-head';
      const nm = document.createElement('b'); nm.textContent = d.name;
      const tg = document.createElement('i'); tg.textContent = d.tag;
      head.appendChild(nm); head.appendChild(tg);
      const sh = document.createElement('span'); sh.className = 'sc-short'; sh.textContent = d.short;
      const lm = document.createElement('em'); lm.className = 'sc-limit'; lm.textContent = d.limit;
      btn.appendChild(head); btn.appendChild(sh); btn.appendChild(lm);
      dom.skillGrid.appendChild(btn);
      dom.skillCards.push(btn);
    }
  }

  function refreshModeUI() {
    if (!dom) return;
    const on = state.skillMode;
    const vsKind = state.setupKind === 'versus';
    // 单人只需选 1 个技能；双人分别给 P1 / P2 选
    if (!vsKind && state.skillTarget !== 0) state.skillTarget = 0;
    if (vsKind && state.skillTarget === 0) state.skillTarget = 1;
    if (dom.setupEyebrow) dom.setupEyebrow.textContent = vsKind ? '双人对战 · 赛前设置' : '单人征程 · 赛前设置';
    if (dom.btnSetupStart) dom.btnSetupStart.firstChild.textContent = (vsKind ? '开始对战' : '开始征程') + ' ';
    if (dom.btnModeNormal) {
      dom.btnModeNormal.classList.toggle('active', !on);
      dom.btnModeNormal.setAttribute('aria-pressed', on ? 'false' : 'true');
    }
    if (dom.btnModeSkill) {
      dom.btnModeSkill.classList.toggle('active', on);
      dom.btnModeSkill.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (dom.modeDesc) dom.modeDesc.textContent = on
      ? '技能模式：疾跑 / 滑铲是所有人都会的基本技能，再为每队主控携带 1 个独特技能（共 16 选 1，只有主控能放，冷却按阵营记）'
      : '普通模式：只有疾跑 / 滑铲基本技能，不启用独特技能（独特技能键无效），纯足球对抗';
    if (dom.skillBox) dom.skillBox.classList.toggle('off', !on);
    if (dom.skillOffNote) dom.skillOffNote.classList.toggle('hidden', on);
    if (dom.skillTargets) dom.skillTargets.classList.toggle('hidden', !on || !vsKind);
    if (dom.skillGrid) dom.skillGrid.classList.toggle('hidden', !on);
    if (dom.skillPicked) dom.skillPicked.classList.toggle('hidden', !on);
    if (dom.skillTargetBtns) {
      for (let i = 0; i < dom.skillTargetBtns.length; i++) {
        const b = dom.skillTargetBtns[i];
        const t = Number(b.dataset.target);
        const act = t === state.skillTarget;
        b.classList.toggle('active', act);
        b.setAttribute('aria-pressed', act ? 'true' : 'false');
      }
    }
    if (dom.skillCards) {
      const cur = state.skillSel[state.skillTarget];
      for (let k = 0; k < dom.skillCards.length; k++) {
        const act = k === cur;
        dom.skillCards[k].classList.toggle('active', act);
        dom.skillCards[k].setAttribute('aria-pressed', act ? 'true' : 'false');
      }
    }
    if (dom.skillPicked) {
      const t = state.skillTarget;
      const who = t === 0 ? '单人征程' : t === 1 ? '双人 P1（蓝鲸 FC）' : '双人 P2（赤焰王朝）';
      const d = SKILLS[clamp(state.skillSel[t], 0, SKILL_COUNT - 1)];
      dom.skillPicked.textContent = who + ' 携带：' + d.name + ' · ' + d.short + '（' + d.limit + '）';
    }
  }

  function openSetup(kind) {
    if (state.screen !== 'menu') return;
    state.setupKind = kind === 'versus' ? 'versus' : 'solo';
    state.skillTarget = state.setupKind === 'versus' ? 1 : 0;
    state.screen = 'setup';
    clearInput();
    refreshFormatUI();
    refreshModeUI();
    showPanel('setup');
  }

  function closeSetup() {
    if (state.screen !== 'setup') return;
    state.screen = 'menu';
    clearInput();
    showPanel('menu');
  }

  function confirmSetupStart() {
    if (state.screen !== 'setup') return;
    if (!dom.formatValue.reportValidity()) return;
    if (state.setupKind === 'versus') startVersus();
    else newRun();
  }

  function setSkillMode(on) {
    state.skillMode = !!on;
    try { window.localStorage.setItem(SKILL_MODE_KEY, state.skillMode ? 'skill' : 'normal'); } catch (err) { /* 忽略 */ }
    refreshModeUI();
  }

  function selectSkillTarget(t) {
    if (t < 0 || t > 2) return;
    state.skillTarget = t;
    refreshModeUI();
  }

  function setSkillSel(idx) {
    if (idx < 0 || idx >= SKILL_COUNT) return;
    state.skillSel[state.skillTarget] = idx;
    const ids = [SKILLS[state.skillSel[0]].id, SKILLS[state.skillSel[1]].id, SKILLS[state.skillSel[2]].id];
    try { window.localStorage.setItem(SKILL_SEL_KEY, JSON.stringify(ids)); } catch (err) { /* 忽略 */ }
    refreshModeUI();
  }

  // ---- 按键设置面板 ----
  function keyMapOf(g) {
    const out = {};
    const acts = actionsOf(g);
    for (let i = 0; i < acts.length; i++) out[acts[i]] = keyCurrent(g, acts[i]);
    return out;
  }

  function keySummaryLine(g) {
    const c = keyCustom[g] || KEY_DEFAULT[g];
    return keyLabel(c.up) + ' / ' + keyLabel(c.down) + ' / ' + keyLabel(c.left) + ' / ' + keyLabel(c.right) +
      ' 移动 · ' + keyLabel(c.pass) + ' 传/切 · ' + keyLabel(c.shoot) + ' 射门 · ' + keyLabel(c.skill) + ' 疾跑/滑铲 · ' + keyLabel(c.special) + ' 独特技能';
  }

  function setKeysMsg(text, isErr) {
    if (!dom || !dom.keysMsg) return;
    dom.keysMsg.textContent = text;
    dom.keysMsg.classList.toggle('err', !!isErr);
  }

  function refreshKeysUI() {
    if (!dom) return;
    for (let i = 0; i < dom.keyBtns.length; i++) {
      const btn = dom.keyBtns[i];
      const g = btn.dataset.group, a = btn.dataset.action;
      const listening = !!capture && capture.group === g && capture.action === a;
      btn.classList.toggle('listening', listening);
      btn.classList.toggle('custom', !!keyCustom[g]);
      btn.textContent = listening ? '按新键…' : keyLabel(keyCurrent(g, a));
    }
    for (let i = 0; i < dom.keyGroups.length; i++) {
      dom.keyGroups[i].classList.toggle('custom', !!keyCustom[dom.keyGroups[i].dataset.group]);
    }
    if (dom.cardSoloKeys) dom.cardSoloKeys.textContent = keySummaryLine('solo');
    if (dom.cardP1Keys) dom.cardP1Keys.textContent = 'P1 ' + keySummaryLine('p1');
    if (dom.cardP2Keys) dom.cardP2Keys.textContent = 'P2 ' + keySummaryLine('p2');
  }

  function openKeyPanel() {
    if (state.screen !== 'menu') return;
    capture = null; clearInput();
    state.screen = 'keys';
    dom.padIdentify.textContent = padSys.devices.length ? '拨动摇杆辨认设备编号' : '';
    refreshKeysUI();
    setKeysMsg(KEY_MSG_DEFAULT, false);
    showPanel('keys');
  }

  function closeKeyPanel() {
    capture = null; clearInput();
    if (padSys.editing !== null && !padSys.slots.includes(padSys.editing)) {
      delete padSys.st[padSys.editing];
      setInputMode('keyboard');
    }
    padSys.editing = null;
    state.screen = 'menu';
    refreshKeysUI();
    refreshPadUI();
    showPanel('menu');
  }

  // ---- 结算 / 商店 / 平局 / 点球结算 ----
  function refreshShop() {
    if (!dom) return;
    const canShop = state.screen === 'result' && state.winner === 0;
    for (let k = 0; k < UP_COUNT; k++) {
      const lv = state.upgrades[k];
      const maxed = lv >= UP_MAX;
      const cost = maxed ? 0 : UPGRADES[k].costs[lv];
      const btn = dom.upBtns[k];
      btn.disabled = !canShop || maxed || state.coins < cost;
      if (maxed) btn.classList.add('maxed'); else btn.classList.remove('maxed');
      dom.upLvs[k].textContent = maxed ? '已满级' : ('Lv.' + lv + ' → ' + (lv + 1) + ' · ' + cost + ' 金币');
    }
  }

  function fillResult(win) {
    const cfg = state.cfg;
    dom.resEyebrow.textContent = cfg.label + ' · 完场 · ' + matchRuleText() + ' · 难度：' + diffName(state.difficulty) + (state.penNote ? ' · 点球决胜' : '') + ' · ' + modeSummaryText();
    dom.resTitle.textContent = win ? '胜利！' : '惜败';
    dom.resTitle.className = win ? 'win' : 'lose';
    dom.resScore.textContent = TEAM0 + ' ' + state.score[0] + ' : ' + state.score[1] + ' ' + cfg.opp;
    const extra = state.penNote ? ' ｜ ' + state.penNote : '';
    if (win) {
      dom.resCoins.textContent = '本场金币 +' + state.matchCoins + ' · 现在共有 ' + state.coins + ' 金币（第 ' + (state.round + 1) + '/' + ROUNDS_TOTAL + ' 轮）' + extra;
      dom.btnNext.textContent = '下一场 · ' + ROUNDS[state.round + 1].label + ' →';
      dom.btnNext.classList.remove('hidden');
      dom.btnRetry.classList.add('hidden');
      dom.btnReset.classList.add('hidden');
      dom.shop.classList.remove('hidden');
      state.primary = 'next';
    } else {
      dom.resCoins.textContent = '本场金币 +' + state.matchCoins + ' · 再战一场把奖金赢回来（第 ' + (state.round + 1) + '/' + ROUNDS_TOTAL + ' 轮）' + extra;
      dom.btnNext.classList.add('hidden');
      dom.btnRetry.classList.remove('hidden');
      dom.btnReset.classList.remove('hidden');
      dom.shop.classList.add('hidden');
      state.primary = 'retry';
    }
    refreshShop();
  }

  function fillChampion() {
    dom.champScore.textContent = '决赛  ' + TEAM0 + ' ' + state.score[0] + ' : ' + state.score[1] + ' ' + state.cfg.opp;
    dom.champEyebrow.textContent = '16 队锦标赛 · 四轮全胜 · ' + matchRuleText() + ' · 难度：' + diffName(state.difficulty) + (state.penNote ? ' · 决赛点球决胜' : '') + ' · ' + modeSummaryText();
    dom.champCoins.textContent = '金币结余 ' + state.coins + ' · 强化总等级 ' + totalUpgradeLv() + ' / ' + (UP_COUNT * UP_MAX) + (state.penNote ? ' ｜ ' + state.penNote : '');
  }

  function totalUpgradeLv() {
    let t = 0;
    for (let k = 0; k < UP_COUNT; k++) t += state.upgrades[k];
    return t;
  }

  function fillVersus() {
    const w = state.winner;
    dom.vsEyebrow.textContent = '双人对战 · 完场' + (state.penNote ? ' · 点球决胜' : '') + ' · ' + modeSummaryText();
    dom.vsTitle.textContent = w === 0 ? 'P1 · ' + TEAM0 + ' 获胜！' : 'P2 · ' + state.cfg.opp + ' 获胜！';
    dom.vsTitle.className = w === 0 ? 'win p1' : 'win p2';
    dom.vsScore.textContent = TEAM0 + ' ' + state.score[0] + ' : ' + state.score[1] + ' ' + state.cfg.opp;
    if (state.penNote) {
      dom.vsNote.textContent = state.penNote + ' · 常规时间 ' + state.score[0] + ' : ' + state.score[1] + ' · 本场 ' + state.cfg.time + ' 秒';
    } else {
      dom.vsNote.textContent = (state.golden ? '金球制胜 · ' : '') + 'P1 操控蓝鲸 FC（左，蓝），P2 操控赤焰王朝（右，红） · ' + matchRuleText();
    }
  }

  function fillDraw() {
    const vs = state.mode === 'versus';
    dom.drawEyebrow.textContent = (vs ? '双人对战' : state.cfg.label) + ' · 常规时间平局';
    dom.drawScore.textContent = (vs ? 'P1 ' : '') + TEAM0 + ' ' + state.score[0] + ' : ' + state.score[1] + ' ' + state.cfg.opp + (vs ? ' P2' : '');
    dom.drawDesc.textContent = vs
      ? '选「点球大战」踢五防五：P1 先连罚 5 球（P2 守门），再换 P2 连罚 5 球（P1 守门），战平进入突然死亡；或选「金球加时」继续场上对抗，下一球直接获胜。'
      : '选「点球大战」踢五防五：你先连罚 5 球（AI 守门），再换你连守 5 球（AI 主罚），战平进入突然死亡；或选「金球加时」继续场上对抗，下一球直接晋级。';
    dom.drawPenDesc.textContent = vs
      ? '踢五防五：P1 连罚 5 球 → P2 连罚 5 球 → 战平突然死亡，胜者直接赢下本场'
      : '踢五防五：你先罚 5 球 → 再守 5 球 → 战平突然死亡，胜者直接晋级';
  }

  function penResultLabel(res) {
    if (res === 1) return '进球';
    if (res === 2) return '扑出';
    if (res === 3) return '抱住';
    return '罚失';
  }

  function fillPenEnd() {
    const s = pen.stats;
    if (pen.kind === 'solo') {
      const win = pen.winner === 0;
      dom.penEndEyebrow.textContent = '点球大战 · 单人守门 · 难度：' + diffName(state.difficulty);
      dom.penEndTitle.textContent = win ? '神勇门将！' : '惜败……';
      dom.penEndTitle.className = win ? 'win' : 'lose';
      dom.penEndScore.textContent = '阻止进球 ' + pen.aiSaves + ' : ' + pen.aiGoals + ' AI 进球';
      dom.penStatALabel.textContent = '扑救';
      dom.penStatA.textContent = s.playerSaves + ' / ' + s.aiAtt;
      dom.penStatBLabel.textContent = '扑救率';
      dom.penStatB.textContent = (s.aiAtt > 0 ? Math.round(s.playerSaves / s.aiAtt * 100) : 0) + '%';
      dom.penStatCLabel.textContent = '直接抱住';
      dom.penStatC.textContent = s.catches + ' 次';
      dom.penStatDLabel.textContent = '扑出';
      dom.penStatD.textContent = s.parries + ' 次';
      let hist = '';
      for (let i = 0; i < pen.histCount; i++) {
        if (i > 0) hist += ' · ';
        hist += '第 ' + (pen.histRound[i] + 1) + ' 轮 ' + penResultLabel(pen.histResult[i]);
      }
      dom.penEndHistory.textContent = hist || '本局没有点球记录';
      dom.penEndNote.textContent = (s.misses > 0 ? 'AI 罚失 ' + s.misses + ' 次 · ' : '') + '点球大战不计入金币与强化';
    } else {
      const win = pen.winner === 0;
      dom.penEndEyebrow.textContent = '点球大战 · 双人踢五防五' + (pen.sudden ? ' · 突然死亡' : ' · 五轮制');
      dom.penEndTitle.textContent = win ? 'P1 · ' + TEAM0 + ' 获胜！' : 'P2 · ' + state.cfg.opp + ' 获胜！';
      dom.penEndTitle.className = win ? 'win p1' : 'win p2';
      dom.penEndScore.textContent = 'P1 ' + pen.goals[0] + ' : ' + pen.goals[1] + ' P2';
      dom.penStatALabel.textContent = 'P1 命中率';
      dom.penStatA.textContent = s.p1Goals + ' / ' + s.p1Att + (s.p1Att ? ' · ' + Math.round(s.p1Goals / s.p1Att * 100) + '%' : '');
      dom.penStatBLabel.textContent = 'P2 命中率';
      dom.penStatB.textContent = s.p2Goals + ' / ' + s.p2Att + (s.p2Att ? ' · ' + Math.round(s.p2Goals / s.p2Att * 100) + '%' : '');
      dom.penStatCLabel.textContent = 'P1 扑救';
      dom.penStatC.textContent = s.p1Saves + ' 次';
      dom.penStatDLabel.textContent = 'P2 扑救';
      dom.penStatD.textContent = s.p2Saves + ' 次';
      let hist = '';
      for (let i = 0; i < pen.histCount; i++) {
        if (i > 0) hist += ' · ';
        const r = pen.histRound[i];
        hist += (r >= 5 ? '加赛' + (r - 4) : '第' + (r + 1) + '轮') + ' ' + (pen.histShooter[i] === 0 ? 'P1' : 'P2') + ' ' + penResultLabel(pen.histResult[i]);
      }
      dom.penEndHistory.textContent = hist || '本局没有点球记录';
      dom.penEndNote.textContent = '踢五防五（P1 连罚 5 球、P2 连罚 5 球）+ 突然死亡 · 点球大战不计入金币与强化';
    }
  }

  function buyUpgrade(k) {
    if (state.screen !== 'result' || state.winner !== 0) return;
    const lv = state.upgrades[k];
    if (lv >= UP_MAX) return;
    const cost = UPGRADES[k].costs[lv];
    if (state.coins < cost) return;
    state.coins -= cost;
    state.upgrades[k] = lv + 1;
    dom.resCoins.textContent = '本场金币 +' + state.matchCoins + ' · 现在共有 ' + state.coins + ' 金币' + (state.penNote ? ' ｜ ' + state.penNote : '');
    refreshShop();
  }

  // ======================================================================
  // 十一、主循环、测试钩子与初始化
  // ======================================================================
  function step(dt) {
    pollGamepads(dt);
    state.elapsed += dt;
    if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 2.4);
    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 34);
    if (state.zoomPunch > 0) state.zoomPunch = Math.max(0, state.zoomPunch - dt * 0.22);
    if (state.eventT > 0) state.eventT -= dt;
    updateParticles(dt);
    updateRings(dt);
    if (state.screen === 'playing') {
      if (state.mode === 'penalty') stepPenalty(dt);
      else stepMatch(dt);
    }
    updateCamera(dt);
  }

  function frame(now) {
    if (!manualMode) {
      if (!lastTime) lastTime = now;
      const raw = (now - lastTime) / 1000;
      lastTime = now;
      const delta = Math.min(raw, MAX_FRAME);
      acc += delta;
      let steps = 0;
      while (acc >= STEP && steps < MAX_STEPS) {
        step(STEP);
        acc -= STEP;
        steps++;
      }
      if (steps >= MAX_STEPS) acc = 0;
    }
    if (Math.abs(canvas.clientWidth - view.cssW) > 0.5 || Math.abs(canvas.clientHeight - view.cssH) > 0.5) resizeCanvas();
    render();
    requestAnimationFrame(frame);
  }

  function snapshotPlayers() {
    return players.map(function (p) {
      return {
        i: p.i, team: p.team, role: p.role, gk: p.isGK, num: p.num,
        x: Math.round(p.x), y: Math.round(p.y),
        hasBall: ball.owner === p,
        react: Math.round(p.reactT * 100) / 100,
        diveState: p.diveState, diveDir: p.diveDir, downT: Math.round(p.downT * 100) / 100,
        skill: Math.round(basicProgress(p) * 1000) / 1000,
        basicCd: Math.round(p.basicCd * 100) / 100,
        dashT: Math.round(p.dashT * 100) / 100, slideT: Math.round(p.slideT * 100) / 100,
        stunT: Math.round(p.stunT * 100) / 100, slideHit: p.slideHit,
        slideDirX: Math.round(p.slideDirX * 100) / 100, slideDirY: Math.round(p.slideDirY * 100) / 100,
        dashDirX: Math.round(p.dashDirX * 100) / 100, dashDirY: Math.round(p.dashDirY * 100) / 100,
        tx: Math.round(p.tx), ty: Math.round(p.ty),
        face: p.face, kickT: Math.round(p.kickT * 100) / 100,
        frozenT: Math.round(p.frozenT * 100) / 100, slowT: Math.round(p.slowT * 100) / 100,
        slowMul: Math.round(p.slowMul * 100) / 100, chillT: Math.round(p.chillT * 100) / 100,
        freezeImmT: Math.round(p.freezeImmT * 100) / 100,
        silenceT: Math.round(p.silenceT * 100) / 100, goldT: Math.round(p.goldT * 100) / 100,
        camoT: Math.round(p.camoT * 100) / 100,
        bSpeedT: Math.round(p.bSpeedT * 100) / 100, bPowerT: Math.round(p.bPowerT * 100) / 100,
        bAccT: Math.round(p.bAccT * 100) / 100, bPassT: Math.round(p.bPassT * 100) / 100,
        bShieldT: Math.round(p.bShieldT * 100) / 100, bFrenzyT: Math.round(p.bFrenzyT * 100) / 100,
        bIronT: Math.round(p.bIronT * 100) / 100,
        active: !!p.active, isClone: !!p.isClone, cloneLife: Math.round(p.cloneLife * 100) / 100,
        cloneGotBall: !!p.cloneGotBall,
        charmT: Math.round(p.charmT * 100) / 100,
        ramT: Math.round(p.ramT * 100) / 100, ramDirX: Math.round(p.ramDirX * 100) / 100, ramDirY: Math.round(p.ramDirY * 100) / 100,
        ramMul: p.ramMul, ramChain: p.ramChain, ramChainT: Math.round(p.ramChainT * 100) / 100,
        frostIn: !!p.frostIn,
      };
    });
  }

  function buildSnapshot() {
    const gkH = gkHolder();
    const hist = [];
    for (let i = 0; i < pen.histCount; i++) {
      hist.push({ shooter: pen.histShooter[i], result: pen.histResult[i], round: pen.histRound[i], leg: pen.histLeg[i], caught: !!pen.histCaught[i] });
    }
    return {
      note: 'origin=top-left; x→right, y→down; world 1600x900, pitch x 100..1500, y 100..800, goal y 326..574; team0(蓝鲸FC) attacks right goal, team1 attacks left goal',
      screen: state.screen, mode: state.mode, phase: state.phase, golden: state.golden,
      paused: state.screen === 'pause', drawChoice: state.screen === 'draw',
      kickoff: state.kickoffTeam, versusTime: state.versusTime,
      matchFormat: state.cfg.format || 'standard', targetGoals: state.cfg.targetGoals || 0, matchTime: state.cfg.time,
      keys: {
        solo: keyMapOf('solo'), p1: keyMapOf('p1'), p2: keyMapOf('p2'), global: keyMapOf('global'),
        custom: { solo: !!keyCustom.solo, p1: !!keyCustom.p1, p2: !!keyCustom.p2, global: !!keyCustom.global },
      },
      pad: (function () {
        const info = padInfo();
        info.hints = { solo: keySummaryShort('solo'), p1: keySummaryShort('p1', true), p2: keySummaryShort('p2', true) };
        if (state.mode === 'penalty') info.hints.penalty = penaltyControlsHint();
        info.bodyPadMode = !!(document.body && document.body.classList.contains('pad-mode'));
        info.statusText = dom && dom.padStatus ? dom.padStatus.textContent : '';
        info.menuLine = dom && dom.padMenuLine ? dom.padMenuLine.textContent : '';
        return info;
      })(),
      round: state.round, roundsTotal: ROUNDS_TOTAL, roundName: state.cfg.label, opponent: state.cfg.opp,
      difficulty: state.difficulty, difficultyName: diffName(state.difficulty),
      ai: { speed: Math.round(state.cfg.aiSpeed * 1000) / 1000, gk: Math.round(state.cfg.gk * 1000) / 1000, gkReact: Math.round(state.cfg.gkReact * 1000) / 1000, penErr: state.cfg.penErr, penReact: Math.round((state.cfg.penReact || 0) * 10000) / 10000, penRead: state.cfg.penRead },
      timeLeft: Math.round(state.timeLeft * 100) / 100,
      score: [state.score[0], state.score[1]], winner: state.winner, primary: state.primary,
      coins: state.coins, matchCoins: state.matchCoins, upgrades: state.upgrades.slice(),
      control: state.controlIdx, control2: state.controlIdx2,
      skillMode: state.skillMode, skillSel: state.skillSel.slice(), skillTarget: state.skillTarget, setupKind: state.setupKind,
      camoColors: !!state.camoColors,
      // 迷彩球衣：是否隐藏了某方当前主控的光环（[主队主控, 客队主控 / 单人对方主控]）
      haloHidden: [!!haloHiddenForMain(players[state.controlIdx]), state.mode === 'versus' ? !!haloHiddenForMain(players[state.controlIdx2]) : !!haloHiddenForMain(enemyMainFor(0))],
      // 迷彩生效时敌方主控头顶角标（三角箭头）同样隐藏，与 haloHidden 同步
      arrowHidden: [!!haloHiddenForMain(players[state.controlIdx]), state.mode === 'versus' ? !!haloHiddenForMain(players[state.controlIdx2]) : !!haloHiddenForMain(enemyMainFor(0))],
      // 独特技能储存次数 / 上限 / 释放间隔（空间闪现间隔 1 秒、狂暴冲撞连击）
      skillCharges: [specialChargesOf(0), specialChargesOf(1)],
      skillMaxCharges: [maxChargesOfTeam(0), maxChargesOfTeam(1)],
      specialGap: [Math.round(state.specialGap[0] * 100) / 100, Math.round(state.specialGap[1] * 100) / 100],
      stopT: Math.round(state.stopT * 100) / 100, stopTeam: state.stopTeam,
      buffCdT: [Math.round(state.buffCdT[0] * 100) / 100, Math.round(state.buffCdT[1] * 100) / 100],
      orbT: Math.round(state.orbT * 100) / 100,
      orbInfo: {
        max: ORB_MAX, life: ORB_LIFE, first: ORB_FIRST, gapMin: ORB_MIN_GAP, gapMax: ORB_MAX_GAP,
        pickR: ORB_PICK_R, buffDur: BUFF_DUR, style: 'pixel', pixel: ORB_PIX, grid: ORB_GRID,
        drawRadius: Math.round((ORB_GRID * ORB_PIX) / 2),
      },
      lastGoalOwn: !!state.lastGoalOwn,
      orbs: (function () {
        const out = [];
        for (let i = 0; i < ORB_MAX; i++) {
          const o = orbs[i];
          if (!o.active) continue;
          out.push({
            x: Math.round(o.x), y: Math.round(o.y), type: BUFFS[o.type].id, icon: BUFFS[o.type].icon,
            life: Math.round(o.life * 100) / 100, style: 'pixel', r: Math.round((ORB_GRID * ORB_PIX) / 2),
          });
        }
        return out;
      })(),
      buffList: (function () {
        const out = [];
        for (let k = 0; k < BUFF_COUNT; k++) out.push({ id: BUFFS[k].id, name: BUFFS[k].name, icon: BUFFS[k].icon, short: BUFFS[k].short, team: !!BUFFS[k].team });
        return out;
      })(),
      cd: {
        basic: [Math.round(controlledPlayer(0).basicCd * 100) / 100, Math.round(controlledPlayer(1).basicCd * 100) / 100],
        special: [Math.round(state.cd.special[0] * 100) / 100, Math.round(state.cd.special[1] * 100) / 100],
      },
      basicCd: BASIC_CD,
      cdPanels: (function () {
        const out = [];
        if (typeof cooldownPanelRect === 'function') {
          const a = cooldownPanelRect(0, false);
          out.push({ team: a.team, side: a.side, x: Math.round(a.x), y: Math.round(a.y), w: Math.round(a.w), h: Math.round(a.h) });
          if (state.mode === 'versus') {
            const b = cooldownPanelRect(1, true);
            out.push({ team: b.team, side: b.side, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
          }
        }
        return out;
      })(),
      skillList: (function () {
        const out = [];
        for (let k = 0; k < SKILL_COUNT; k++) out.push({ id: SKILLS[k].id, name: SKILLS[k].name, cd: SKILLS[k].cd });
        return out;
      })(),
      skills: {
        solo: SKILLS[state.skillSel[0]].id, p1: SKILLS[state.skillSel[1]].id, p2: SKILLS[state.skillSel[2]].id,
        soloName: SKILLS[state.skillSel[0]].name, p1Name: SKILLS[state.skillSel[1]].name, p2Name: SKILLS[state.skillSel[2]].name,
        team0: skillIdForTeam(0), team1: skillIdForTeam(1),
      },
      walls: (function () {
        const out = [];
        for (let i = 0; i < WALL_MAX; i++) if (skillWalls[i].active) out.push({ x: Math.round(skillWalls[i].x), y: Math.round(skillWalls[i].y), nx: Math.round(skillWalls[i].nx * 1000) / 1000, ny: Math.round(skillWalls[i].ny * 1000) / 1000, mode: skillWalls[i].mode, life: Math.round(skillWalls[i].life * 100) / 100, hw: skillWalls[i].hw, owner: skillWalls[i].owner, team: skillWalls[i].team, blocks: skillWalls[i].blocks });
        return out;
      })(),
      zones: (function () {
        const out = [];
        for (let i = 0; i < ZONE_MAX; i++) if (frostZones[i].active) out.push({ x: Math.round(frostZones[i].x), y: Math.round(frostZones[i].y), r: frostZones[i].r, life: Math.round(frostZones[i].life * 100) / 100, team: frostZones[i].team, follow: frostZones[i].follow });
        return out;
      })(),
      missiles: (function () {
        const out = [];
        for (let i = 0; i < MISSILE_MAX; i++) if (missiles[i].active) out.push({ x: Math.round(missiles[i].x), y: Math.round(missiles[i].y), life: Math.round(missiles[i].life * 100) / 100, team: missiles[i].team, target: missiles[i].target, owner: missiles[i].owner, blastR: MISSILE_BLAST_R });
        return out;
      })(),
      vortices: (function () {
        const out = [];
        for (let i = 0; i < VORTEX_MAX; i++) if (vortices[i].active) out.push({ x: Math.round(vortices[i].x), y: Math.round(vortices[i].y), vx: Math.round(vortices[i].vx), vy: Math.round(vortices[i].vy), target: vortices[i].target, r: vortices[i].r, life: Math.round(vortices[i].life * 100) / 100, team: vortices[i].team });
        return out;
      })(),
      meteors: (function () {
        const out = [];
        for (let i = 0; i < METEOR_MAX; i++) if (meteors[i].active) out.push({ x: Math.round(meteors[i].x), y: Math.round(meteors[i].y), t: Math.round(meteors[i].t * 100) / 100, delay: meteors[i].delay, r: meteors[i].r, team: meteors[i].team });
        return out;
      })(),
      meteorZones: (function () {
        const out = [];
        for (let i = 0; i < METEOR_ZONE_MAX; i++) {
          const z = meteorZones[i];
          if (!z.active) continue;
          out.push({ x: Math.round(z.x), y: Math.round(z.y), r: z.r, life: Math.round(z.life * 100) / 100, max: z.max, pulsesLeft: z.pulsesLeft, nextTick: Math.round(z.nextTick * 100) / 100, team: z.team });
        }
        return out;
      })(),
      zaps: (function () {
        let n = 0;
        for (let i = 0; i < ZAP_MAX; i++) if (zaps[i].active) n++;
        return n;
      })(),
      homing: null,
      charging: state.charging, charge: Math.round(state.charge * 100) / 100,
      charging2: state.charging2, charge2: Math.round(state.charge2 * 100) / 100,
      penNote: state.penNote,
      stats: {
        saves: state.stats.saves, catches: state.stats.catches, parries: state.stats.parries, powerShots: state.stats.powerShots,
        dashes: state.stats.dashes, slides: state.stats.slides, slideSteals: state.stats.slideSteals,
        penalties: state.stats.penalties, skillCasts: state.stats.skillCasts,
        wallBlocks: state.stats.wallBlocks, wallBreaks: state.stats.wallBreaks, missilesHit: state.stats.missilesHit, clonesSpawned: state.stats.clonesSpawned,
        orbsTaken: state.stats.orbsTaken, ownGoals: state.stats.ownGoals,
      },
      pendingPenalty: state.pendingPenalty, aiFoulPlan: state.aiFoulPlan, aiFoulCd: Math.round(state.aiFoulCd * 100) / 100,
      penSoloHuman: state.penSoloHuman,
      eventText: state.eventText, eventT: Math.round(state.eventT * 100) / 100,
      foul: {
        active: foul.active, t: Math.round(foul.t * 100) / 100, whistleT: Math.round(foul.whistleT * 100) / 100,
        stage: foul.stage, x: Math.round(foul.x), y: Math.round(foul.y),
        spotX: Math.round(foul.spotX), spotY: Math.round(foul.spotY),
        refX: Math.round(foul.refX), refY: Math.round(foul.refY),
        refTx: Math.round(foul.refTx), refTy: Math.round(foul.refTy), face: foul.face,
        shooterTeam: foul.shooterTeam, offender: foul.offender, victim: foul.victim,
      },
      world: { w: WORLD.w, h: WORLD.h, field: { x: FIELD.x, y: FIELD.y, w: FIELD.w, h: FIELD.h }, cx: CX, cy: CY, goalHalf: GOAL_HALF, goalTop: GOAL_TOP, goalBottom: GOAL_BOT },
      cam: {
        x: Math.round(cam.x * 10) / 10, y: Math.round(cam.y * 10) / 10, tx: Math.round(cam.tx * 10) / 10, ty: Math.round(cam.ty * 10) / 10,
        zoom: Math.round(cam.zoom * 1000) / 1000, viewW: Math.round(view.viewW), viewH: Math.round(view.viewH),
      },
      view: {
        cssW: Math.round(view.cssW), cssH: Math.round(view.cssH), dpr: view.dpr, baseZoom: Math.round(view.baseZoom * 1000) / 1000, ui: Math.round(view.ui * 1000) / 1000,
        canvasW: canvas.width, canvasH: canvas.height,
      },
      gkHold: gkH ? gkH.i : -1, gkReleaseT: Math.round(state.gkReleaseT * 100) / 100,
      locked: !!(gkH && gkH.team !== 0), locked2: !!(gkH && gkH.team !== 1),
      fx: (function () {
        let pn = 0, rn = 0;
        for (let i = 0; i < P_MAX; i++) if (particles[i].active) pn++;
        for (let i = 0; i < RING_MAX; i++) if (rings[i].active) rn++;
        return { particles: pn, rings: rn };
      })(),
      ball: {
        x: Math.round(ball.x * 10) / 10, y: Math.round(ball.y * 10) / 10,
        vx: Math.round(ball.vx), vy: Math.round(ball.vy),
        owner: ball.owner ? ball.owner.i : -1, isShot: ball.isShot, lastTeam: ball.lastTeam,
        lastTouch: ball.lastTouch ? ball.lastTouch.i : -1, lastTouchTeam: ball.lastTouch ? ball.lastTouch.team : -1,
        passTo: ball.passTo,
        passSafe: !!ball.passSafe,
        power: Math.round(ball.power * 100) / 100, powerT: Math.round(ball.powerT * 100) / 100,
        powerStrike: !!ball.powerStrike,
        speed: Math.round(Math.sqrt(ball.speed2)), trailLen: ball.trailLen,
        homingT: Math.round(ball.homingT * 100) / 100,
      },
      players: snapshotPlayers(),
      penalty: {
        active: pen.active, context: pen.context, kind: pen.kind, phase: pen.phase,
        returnMode: pen.returnMode, matchShooter: pen.matchShooter,
        soloHuman: pen.soloHuman, aiKeeper: pen.aiKeeper, aiShooter: pen.aiShooter,
        aiReact: Math.round(pen.aiReact * 1000) / 1000, aiActed: pen.aiActed,
        aiReadY: Math.round(pen.aiReadY * 10) / 10, keeperStayT: Math.round(pen.keeperStayT * 100) / 100,
        round: pen.round, leg: pen.leg, shooterTeam: pen.shooterTeam, keeperTeam: pen.keeperTeam, sudden: pen.sudden,
        aiGoals: pen.aiGoals, aiSaves: pen.aiSaves, goals: [pen.goals[0], pen.goals[1]],
        attempts: [pen.attempts[0], pen.attempts[1]], saves: [pen.saves[0], pen.saves[1]],
        aimY: Math.round(pen.aimY * 10) / 10,
        running: pen.running, runT: Math.round(pen.runT * 100) / 100, runTime: PEN_RUN_TIME, spot: PEN_SPOT,
        runBack: PEN_RUN_BACK, runDist: PEN_RUN_DIST, runStartX: Math.round(pen.runStartX * 10) / 10,
        shotSpeed: PEN_SHOT_SPEED, shotPower: PEN_SHOT_POWER,
        aimLocked: pen.aimLockY !== null,
        lastResult: pen.lastResult, lastText: pen.lastText, lastSub: pen.lastSub, lastCaught: pen.lastCaught,
        winner: pen.winner, decided: pen.decided, aiTargetY: Math.round(pen.aiTargetY * 10) / 10,
        aiKickAt: Math.round(pen.aiKickAt * 100) / 100,
        stats: {
          p1Goals: pen.stats.p1Goals, p1Att: pen.stats.p1Att, p2Goals: pen.stats.p2Goals, p2Att: pen.stats.p2Att,
          p1Saves: pen.stats.p1Saves, p2Saves: pen.stats.p2Saves, aiGoals: pen.stats.aiGoals, aiAtt: pen.stats.aiAtt,
          playerSaves: pen.stats.playerSaves, catches: pen.stats.catches, parries: pen.stats.parries, misses: pen.stats.misses,
        },
        history: hist,
      },
    };
  }

  window.render_game_to_text = function () { return JSON.stringify(buildSnapshot()); };

  window.advanceTime = function (ms) {
    const n = Math.max(1, Math.round(ms / (1000 / 60)));
    for (let i = 0; i < n; i++) step(STEP);
    render();
  };

  window.__setManual = function (v) {
    manualMode = !!v;
    lastTime = 0; acc = 0;
  };

  // 调试 / 自动化测试用的最小钩子（不影响正常游玩）
  window.__debug = {
    setBall: function (x, y) {
      ball.mainPass = false;
      ball.owner = null; ball.vx = 0; ball.vy = 0; ball.isShot = false; ball.shotFresh = false; ball.passSafe = false;
      ball.x = x; ball.y = y; ball.speed2 = 0; ball.powerT = 0; ball.parryT = 0; ball.trailLen = 0;
      ball.passTo = -1;
    },
    setControl: function (i, x, y) {
      if (i < 0 || i > 3) return;
      state.controlIdx = i;
      const p = players[i];
      p.x = x; p.y = y; p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0; p.pickupCd = 0; p.dirX = 1; p.dirY = 0; p.face = 1;
      p.diveState = 0; p.downT = 0; p.reactT = 0; p.kickT = 0;
      p.dashT = 0; p.slideT = 0; p.stunT = 0; p.ramT = 0; p.charmT = 0;
      p.ramChain = 0; p.ramChainT = 0; p.ramMul = 1;
    },
    setControl2: function (i, x, y) {
      if (i < 0 || i > 3) return;
      state.controlIdx2 = TEAM_N + i;
      const p = players[TEAM_N + i];
      p.x = x; p.y = y; p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0; p.pickupCd = 0; p.dirX = -1; p.dirY = 0; p.face = -1;
      p.diveState = 0; p.downT = 0; p.reactT = 0; p.kickT = 0;
      p.dashT = 0; p.slideT = 0; p.stunT = 0; p.ramT = 0; p.charmT = 0;
      p.ramChain = 0; p.ramChainT = 0; p.ramMul = 1;
    },
    giveBall: function () {
      if (state.phase !== 'play' || state.screen !== 'playing' || state.mode === 'penalty') return;
      const p = players[state.controlIdx];
      takeBall(p, true);
      ball.x = p.x + p.dirX * 22; ball.y = p.y + p.dirY * 22;
    },
    giveTo: function (i) {
      if (state.phase !== 'play' || i < 0 || i >= TOTAL_PLAYERS) return;
      const p = players[i];
      if (!p.active) return;
      takeBall(p, true);
      ball.x = p.x + p.dirX * 22; ball.y = p.y + p.dirY * 22;
    },
    place: function (i, x, y, dx, dy) {
      if (i < 0 || i >= TOTAL_PLAYERS) return;
      const p = players[i];
      p.x = x; p.y = y; p.vx = 0; p.vy = 0; p.dvx = 0; p.dvy = 0; p.pickupCd = 0; p.kickT = 0;
      p.diveState = 0; p.downT = 0; p.reactT = 0; p.diveDir = 0;
      p.dashT = 0; p.slideT = 0; p.stunT = 0; p.slideHit = false; p.ramT = 0; p.charmT = 0;
      p.ramChain = 0; p.ramChainT = 0; p.ramMul = 1;
      if (typeof dx === 'number') { p.dirX = dx; p.dirY = typeof dy === 'number' ? dy : 0; if (Math.abs(dx) > 0.15) p.face = dx > 0 ? 1 : -1; }
    },
    setSkill: function (i, v) {
      if (i < 0 || i >= TEAM_SIZE) return;
      players[i].basicCd = (1 - clamp(v, 0, 1)) * BASIC_CD;
    },
    // —— 技能模式测试钩子 ——
    setMode: function (on) { state.skillMode = !!on; refreshModeUI(); },
    openSetup: function (kind) { if (state.screen === 'menu') openSetup(kind || 'solo'); },
    confirmSetup: function () { confirmSetupStart(); },
    closeSetup: function () { closeSetup(); },
    setSkillSel: function (target, idx) {
      if (target < 0 || target > 2 || idx < 0 || idx >= SKILL_COUNT) return;
      state.skillSel[target] = idx;
      refreshModeUI();
    },
    setTarget: function (t) { if (t >= 0 && t <= 2) { state.skillTarget = t; refreshModeUI(); } },
    castSkill: function (i, kind, dir) {
      const p = players[i];
      if (!p) return false;
      return trySkill(p, dir || {}, kind || 'special');
    },
    trySkill: function (i, kind, dir) {
      const p = players[i];
      if (!p) return false;
      return trySkill(p, dir || {}, kind || 'special');
    },
    setCd: function (team, kind, v) {
      if (team !== 0 && team !== 1) return;
      if (kind === 'basic') controlledPlayer(team).basicCd = Math.max(0, v || 0);
      else {
        state.cd.special[team] = Math.max(0, v || 0);
        if (!(v > 0)) { state.charges.special[team] = maxChargesOfTeam(team); state.specialGap[team] = 0; }
      }
    },
    spawnClone: function (team) {
      const p = players[team * TEAM_N + 3];
      return activateClone(p);
    },
    clearTemp: function () { clearFieldSkills(); clearCooldowns(); },
    restart: function () { restartMatch(); },
    setStatus: function (i, key, v) {
      const p = players[i];
      if (!p) return;
      if (key === 'slowMul' || key === 'slowT' || key === 'frozenT' || key === 'freezeImmT' || key === 'chillT' ||
        key === 'silenceT' || key === 'goldT' || key === 'camoT' || key === 'charmT' ||
        key === 'ramT' || key === 'stunT' || key === 'pickupCd' || key === 'tackleCd' || key === 'shieldT' ||
        key === 'bSpeedT' || key === 'bPowerT' || key === 'bAccT' || key === 'bPassT' ||
        key === 'bShieldT' || key === 'bFrenzyT' || key === 'bIronT' || key === 'cloneGotBall') p[key] = v;
    },
    // —— v3.1 增益球 / 时光停滞 / 乌龙球测试钩子 ——
    spawnOrb: function (typeIdx, x, y) {
      if (typeof typeIdx === 'string') {
        let found = -1;
        for (let k = 0; k < BUFF_COUNT; k++) if (BUFFS[k].id === typeIdx) found = k;
        typeIdx = found;
      }
      return spawnOrb(x, y, typeof typeIdx === 'number' ? typeIdx : undefined);
    },
    grantBuff: function (i, typeIdx) {
      const p = players[i];
      if (!p) return false;
      if (typeof typeIdx === 'string') {
        let found = -1;
        for (let k = 0; k < BUFF_COUNT; k++) if (BUFFS[k].id === typeIdx) found = k;
        typeIdx = found;
      }
      if (typeof typeIdx !== 'number' || typeIdx < 0) return false;
      return grantBuff(p, typeIdx);
    },
    setOrbTimer: function (t) { state.orbT = Math.max(0, +t || 0); },
    setLastTouch: function (i) {
      if (i < 0 || i >= TOTAL_PLAYERS) { ball.lastTouch = null; return; }
      ball.lastTouch = players[i]; ball.lastTeam = players[i].team;
    },
    speedMul: function (i) { const p = players[i]; return p ? Math.round(speedMulOf(p) * 1000) / 1000 : 0; },
    fieldSpeed: function (i) { const p = players[i]; return p ? Math.round(aiFieldSpeed(p) * 1000) / 1000 : 0; },
    isFrozen: function (i) { const p = players[i]; return p ? frozenByStop(p) : false; },
    isMain: function (i) { const p = players[i]; return p ? isMainPlayer(p) : false; },
    aiShootTest: function (i) {
      const p = players[i];
      if (!p || ball.owner !== p) return null;
      aiShoot(p);
      return { powerStrike: !!ball.powerStrike, isShot: !!ball.isShot, speed: Math.round(Math.sqrt(ball.speed2)) };
    },
    setBuffCd: function (team, t) { if (team === 0 || team === 1) state.buffCdT[team] = Math.max(0, +t || 0); },
    setStop: function (t) { state.stopT = Math.max(0, +t || 0); state.stopTeam = 0; },
    // —— 手柄测试钩子 ——
    padSetConfig: function (obj) { setPadConfig(obj); return padInfo(); },
    padResetConfig: function () { resetPadConfig(); return padInfo(); },
    padInfo: function () { return padInfo(); },
    padRumble: function (slot) { padRumble(slot === 1 ? 1 : 0, 0.5, 0.3, 100); return true; },
    padKeyHint: function (g, a) { return keyHintLabel(g || 'solo', a || 'shoot'); },
    forceGoal: function (team, own) { if (state.phase === 'play' && state.screen === 'playing') scoreGoal(team === 1 ? 1 : 0, !!own); },
    kickBall: function (vx, vy) {
      ball.mainPass = false;
      ball.owner = null; ball.vx = vx; ball.vy = vy; ball.speed2 = vx * vx + vy * vy;
      ball.isShot = false; ball.shotFresh = false; ball.powerT = 0; ball.parryT = 0; ball.passSafe = false;
      ball.passTo = -1;
    },
    setHoming: function (x, y, t) { ball.homingX = x; ball.homingY = y; ball.homingT = t; },
    setStun: function (i, t) {
      if (i < 0 || i >= TEAM_SIZE) return;
      players[i].stunT = Math.max(0, t || 0);
    },
    particleInfo: function () {
      let n = 0, square = 0, line = 0, dirt = 0, speedLine = 0;
      for (let i = 0; i < P_MAX; i++) {
        const pt = particles[i];
        if (!pt.active) continue;
        n++;
        if (pt.square) square++;
        if (pt.line) line++;
        if (pt.color === '#92400e' || pt.color === '#b45309' || pt.color === '#d97706') dirt++;
        if (pt.color === '#a5f3fc' || pt.color === '#e0f2fe') speedLine++;
      }
      return { n: n, square: square, line: line, dirt: dirt, speedLine: speedLine };
    },
    setScore: function (a, b) { state.score[0] = a; state.score[1] = b; },
    setTime: function (t) { state.timeLeft = t; },
    carrier: function () {
      const o = ball.owner;
      if (!o) return null;
      return { i: o.i, role: o.role, decideT: Math.round(o.decideT * 100) / 100, passCd: Math.round(o.passCd * 100) / 100, x: Math.round(o.x), y: Math.round(o.y) };
    },
    addCoins: function (n) { state.coins += n; refreshShop(); },
    setUpgrades: function (a) { for (let k = 0; k < UP_COUNT; k++) state.upgrades[k] = a[k] || 0; },
    skipKickoff: function () { if (state.screen === 'playing' && state.phase === 'kickoff') beginPlay(); },
    forceShot: function (i, targetY, charge, heavy) {
      if (state.screen !== 'playing' || state.mode === 'penalty' || state.phase !== 'play') return;
      const p = players[i];
      if (!p || p.isGK) return;
      ball.owner = null;
      ball.x = p.x + p.dirX * 24; ball.y = p.y + p.dirY * 24;
      ball.vx = 0; ball.vy = 0; ball.isShot = false; ball.shotFresh = false;
      shootBall(p, charge, targetY, 0, !!heavy);
    },
    setGkDive: function (i, dir, targetY) {
      const p = players[i];
      if (!p || !p.isGK) return;
      startGkDive(p, dir, targetY, 0.30, 0.62);
    },
    setRng: function (seed) { rngState = (seed >>> 0) || 1; },
    aiFoul: function (i) { state.aiFoulPlan = i; state.aiFoulCd = 0; },
    penAiKeeper: function (v) { pen.aiKeeper = !!v; },
    startPenalty: function (kind, context) { startPenalty(context || 'standalone', kind || 'solo'); },
    penSetAi: function (targetY, kickAt) { pen.aiTargetY = targetY; pen.aiKickAt = kickAt; pen.aiPicked = true; },
    penForceKick: function (targetY) { penKick(targetY); },
    penBallVel: function (vx, vy) {
      if (pen.phase !== 'penFlight') return;
      ball.vx = vx; ball.vy = vy; ball.speed2 = vx * vx + vy * vy;
    },
    penSetAim: function (y) { pen.aimLockY = clamp(y, GOAL_TOP + 14, GOAL_BOT - 14); pen.aimY = pen.aimLockY; },
    penAuto: function (v) { pen.auto = !!v; },
    penAdvance: function () { if (pen.phase === 'penResult') { pen.resultT = PEN_RESULT_HOLD; advancePenalty(); } },
    chooseGolden: function () { chooseGolden(); },
    choosePenalty: function () { chooseDrawPenalty(); },
    startMatch: function (round) { startMatch(round || 0); },
    startVersus: function () { startVersus(); },
    newRun: function () { newRun(); },
    goMenu: function () { goMenu(); },
    spriteInfo: function () {
      function diff(a, b) {
        if (!a || !b || a.width !== b.width || a.height !== b.height) return -1;
        const da = a.getContext('2d').getImageData(0, 0, a.width, a.height).data;
        const db = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
        let n = 0;
        for (let i = 0; i < da.length; i += 4) if (da[i] !== db[i] || da[i + 1] !== db[i + 1] || da[i + 2] !== db[i + 2] || da[i + 3] !== db[i + 3]) n++;
        return n;
      }
      const f = sprites[0] ? sprites[0].frames : [];
      return {
        count: sprites.length,
        frames: sprites.map(function (s) { return s ? s.frames.length : 0; }),
        dive: sprites.map(function (s) { return !!(s && s.dive); }),
        frameW: sprites[0] ? sprites[0].frames[0].width : 0,
        frameH: sprites[0] ? sprites[0].frames[0].height : 0,
        diveW: sprites[0] && sprites[0].dive ? sprites[0].dive.width : 0,
        diveH: sprites[0] && sprites[0].dive ? sprites[0].dive.height : 0,
        idleDiff: diff(f[0], f[1]),
        runDiffs: [diff(f[2], f[3]), diff(f[3], f[4]), diff(f[4], f[5]), diff(f[2], f[4])],
        kickDiffs: [diff(f[6], f[7]), diff(f[6], f[2])],
        gkDiffs: [diff(f[8], f[9]), diff(f[8], f[2])],
        ballFrames: ballFrames.length,
        ballW: ballFrames[0] ? ballFrames[0].width : 0,
        ballH: ballFrames[0] ? ballFrames[0].height : 0,
        ballDiffs: [diff(ballFrames[0], ballFrames[1]), diff(ballFrames[0], ballFrames[4])],
        kit0: { shirt: players[0].kit.shirt, shorts: players[0].kit.shorts, skin: players[0].kit.skin, hair: players[0].kit.hair },
        kit1: { shirt: players[5].kit.shirt, shorts: players[5].kit.shorts },
        kitGk0: { shirt: players[4].kit.shirt },
      };
    },
    snapshot: function () { return buildSnapshot(); },
  };

  // 短促的球场音效按事件合成。音频未获授权或不可用时，比赛照常运行。
  const SOUND_STORE = 'sc2.sound.v1';
  const sound = { volume: 60, mute: false, ui: true };
  let soundFrom = 'menu', audioCtx = null, audioOut = null, noiseBuffer = null;
  function unlockAudio() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || sound.mute || !sound.volume) return;
    try {
      if (!audioCtx) {
        audioCtx = new Audio();
        audioOut = audioCtx.createGain();
        audioOut.gain.value = sound.volume / 100;
        audioOut.connect(audioCtx.destination);
        noiseBuffer = audioCtx.createBuffer(1, Math.ceil(audioCtx.sampleRate * 0.32), audioCtx.sampleRate);
        const samples = noiseBuffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    } catch (_) { /* 部分浏览器限制自动播放 */ }
  }

  // 噪声经过带通滤波模拟擦地和触球，振荡器负责哨声与低频冲击。
  function pulse(type, startHz, endHz, duration, level, delay) {
    const t = audioCtx.currentTime + (delay || 0);
    const gain = audioCtx.createGain();
    const noise = type === 'noise';
    const src = noise ? audioCtx.createBufferSource() : audioCtx.createOscillator();
    const node = noise ? audioCtx.createBiquadFilter() : src;
    if (noise) {
      src.buffer = noiseBuffer;
      node.type = 'bandpass';
      src.connect(node);
    } else src.type = type;
    node.frequency.setValueAtTime(startHz, t);
    node.frequency.exponentialRampToValueAtTime(endHz, t + duration);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    node.connect(gain);
    gain.connect(audioOut);
    src.start(t);
    src.stop(t + duration + 0.005);
  }
  function playFx(id) {
    if (!audioCtx || !audioOut || sound.mute || !sound.volume || (id === 'ui' && !sound.ui)) return;
    try {
      switch (id) {
        case 'ui': pulse('sine', 820, 460, 0.065, 0.13); break;
        case 'whistle':
          pulse('sine', 2110, 2320, 0.36, 0.09);
          pulse('sine', 2160, 2380, 0.29, 0.055);
          break;
        case 'pass': case 'shot': case 'power':
          pulse('noise', 1600, 260, 0.095, id === 'pass' ? 0.19 : 0.42);
          pulse('sine', id === 'pass' ? 170 : 135, 48, id === 'pass' ? 0.13 : 0.23, id === 'pass' ? 0.31 : 0.56);
          if (id === 'power') pulse('noise', 470, 90, 0.31, 0.52, 0.035);
          break;
        case 'slide': pulse('noise', 3900, 560, 0.31, 0.28); break;
        case 'dash': pulse('noise', 420, 3400, 0.24, 0.39); break;
        case 'skill': pulse('triangle', 260, 1200, 0.23, 0.24); break;
        case 'goal':
          pulse('triangle', 330, 920, 0.29, 0.27);
          pulse('sine', 860, 1160, 0.54, 0.19, 0.14);
          break;
      }
    } catch (_) { /* 音频设备丢失时不中断比赛 */ }
  }

  function closeSound() {
    state.screen = soundFrom;
    showPanel(soundFrom);
  }
  function initSound() {
    const volume = document.getElementById('sound-volume');
    const mute = document.getElementById('sound-mute');
    const ui = document.getElementById('sound-ui');
    const output = document.getElementById('volume-label');
    const notice = document.getElementById('sound-note');
    try {
      const saved = JSON.parse(localStorage.getItem(SOUND_STORE) || '{}');
      if (Number.isFinite(saved.volume)) sound.volume = clamp(saved.volume, 0, 100);
      sound.mute = saved.mute === true;
      sound.ui = saved.ui !== false;
    } catch (_) { /* 沿用默认值 */ }
    volume.value = sound.volume;
    mute.checked = sound.mute;
    ui.checked = sound.ui;
    output.value = sound.volume + '%';
    function update() {
      sound.volume = Number(volume.value);
      sound.mute = mute.checked;
      sound.ui = ui.checked;
      output.value = sound.volume + '%';
      unlockAudio();
      if (audioOut) audioOut.gain.value = sound.mute ? 0 : sound.volume / 100;
      refreshNotice();
      try { localStorage.setItem(SOUND_STORE, JSON.stringify(sound)); } catch (_) { /* 仅本次生效 */ }
    }
    function refreshNotice() {
      if (!window.AudioContext && !window.webkitAudioContext) notice.textContent = '当前浏览器不支持音效，可继续静音游戏。';
      else if (sound.mute || !sound.volume) notice.textContent = sound.mute ? '已静音，取消勾选后可试听。' : '音量为零，调高音量后可试听。';
      else if (!audioCtx || audioCtx.state === 'suspended') notice.textContent = '点击页面或按键盘上的任意键启用声音。';
      else notice.textContent = '音量调整即时生效，设置保存在本机。';
    }
    function open() {
      soundFrom = state.screen;
      state.screen = 'sound';
      showPanel('sound');
      refreshNotice();
    }
    bind(window, 'pointerdown', unlockAudio, true);
    bind(window, 'keydown', unlockAudio, true);
    bind(document, 'click', function (e) {
      if (e.target.closest && e.target.closest('button:not(#sound-preview)')) playFx('ui');
    });
    bind(document.getElementById('btn-sound'), 'click', open);
    bind(document.getElementById('btn-pause-sound'), 'click', open);
    bind(volume, 'input', update);
    bind(mute, 'change', update);
    bind(ui, 'change', update);
    bind(document.getElementById('sound-preview'), 'click', function () { unlockAudio(); refreshNotice(); playFx('shot'); });
    bind(document.getElementById('sound-back'), 'click', closeSound);
  }

  // ---- 监听注册表：注册与摘除一一对应 ----
  const listeners = [];

  function bind(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    listeners.push({ target: target, type: type, fn: fn, opts: opts });
  }

  function unbindAll() {
    for (let i = 0; i < listeners.length; i++) {
      const l = listeners[i];
      l.target.removeEventListener(l.type, l.fn, l.opts);
    }
    listeners.length = 0;
  }

  window.__dispose = function () {
    unbindAll();
    if (audioCtx) audioCtx.close().catch(function () {});
    audioCtx = audioOut = noiseBuffer = null;
  };

  function init() {
    dom = {
      screen: document.getElementById('screen'),
      overlay: document.getElementById('overlay'),
      panels: {
        menu: document.getElementById('panel-menu'),
        sound: document.getElementById('panel-sound'),
        setup: document.getElementById('panel-setup'),
        pause: document.getElementById('panel-pause'),
        result: document.getElementById('panel-result'),
        champion: document.getElementById('panel-champion'),
        versus: document.getElementById('panel-versus'),
        draw: document.getElementById('panel-draw'),
        penEnd: document.getElementById('panel-pen-end'),
        keys: document.getElementById('panel-keys'),
      },
      btnStart: document.getElementById('btn-start'),
      btnVersus: document.getElementById('btn-versus'),
      setupEyebrow: document.getElementById('setup-eyebrow'),
      formatBtns: document.querySelectorAll('#format-row [data-format]'),
      formatEditor: document.getElementById('format-editor'),
      formatValue: document.getElementById('format-value'),
      formatUnit: document.getElementById('format-unit'),
      formatMinus: document.getElementById('format-minus'),
      formatPlus: document.getElementById('format-plus'),
      formatDesc: document.getElementById('format-desc'),
      btnSetupStart: document.getElementById('btn-setup-start'),
      btnSetupBack: document.getElementById('btn-setup-back'),
      btnPenSolo: document.getElementById('btn-pen-solo'),
      btnPenDuel: document.getElementById('btn-pen-duel'),
      btnResume: document.getElementById('btn-resume'),
      btnRestart: document.getElementById('btn-restart'),
      btnQuit: document.getElementById('btn-quit'),
      btnNext: document.getElementById('btn-next'),
      btnRetry: document.getElementById('btn-retry'),
      btnReset: document.getElementById('btn-reset'),
      btnAgain: document.getElementById('btn-again'),
      btnHome: document.getElementById('btn-home'),
      btnVsAgain: document.getElementById('btn-vs-again'),
      btnVsHome: document.getElementById('btn-vs-home'),
      vsEyebrow: document.getElementById('vs-eyebrow'),
      vsTitle: document.getElementById('vs-title'),
      vsScore: document.getElementById('vs-score'),
      vsNote: document.getElementById('vs-note'),
      drawEyebrow: document.getElementById('draw-eyebrow'),
      drawScore: document.getElementById('draw-score'),
      drawDesc: document.getElementById('draw-desc'),
      drawPenDesc: document.getElementById('draw-pen-desc'),
      btnDrawPen: document.getElementById('btn-draw-pen'),
      btnDrawGolden: document.getElementById('btn-draw-golden'),
      btnDrawQuit: document.getElementById('btn-draw-quit'),
      penEndEyebrow: document.getElementById('pen-end-eyebrow'),
      penEndTitle: document.getElementById('pen-end-title'),
      penEndScore: document.getElementById('pen-end-score'),
      penStatALabel: document.getElementById('pen-stat-a-label'),
      penStatA: document.getElementById('pen-stat-a'),
      penStatBLabel: document.getElementById('pen-stat-b-label'),
      penStatB: document.getElementById('pen-stat-b'),
      penStatCLabel: document.getElementById('pen-stat-c-label'),
      penStatC: document.getElementById('pen-stat-c'),
      penStatDLabel: document.getElementById('pen-stat-d-label'),
      penStatD: document.getElementById('pen-stat-d'),
      penEndHistory: document.getElementById('pen-end-history'),
      penEndNote: document.getElementById('pen-end-note'),
      btnPenAgain: document.getElementById('btn-pen-again'),
      btnPenHome: document.getElementById('btn-pen-home'),
      upBtns: [],
      upLvs: [],
      resEyebrow: document.getElementById('res-eyebrow'),
      resTitle: document.getElementById('res-title'),
      resScore: document.getElementById('res-score'),
      resCoins: document.getElementById('res-coins'),
      shop: document.getElementById('shop'),
      pauseInfo: document.getElementById('pause-info'),
      champEyebrow: document.getElementById('champ-eyebrow'),
      champScore: document.getElementById('champ-score'),
      champCoins: document.getElementById('champ-coins'),
      diffBtns: [],
      diffDescs: [document.getElementById('diff-desc'), document.getElementById('diff-desc-pause')],
      diffTitle: document.getElementById('diff-pause-note'),
      diffPauseRow: document.getElementById('diff-pause-row'),
      timeBtns: [],
      timeDesc: document.getElementById('time-desc'),
      btnModeNormal: document.getElementById('btn-mode-normal'),
      btnModeSkill: document.getElementById('btn-mode-skill'),
      modeDesc: document.getElementById('mode-desc'),
      skillBox: document.getElementById('skill-box'),
      skillGrid: document.getElementById('skill-grid'),
      skillPicked: document.getElementById('skill-picked'),
      skillOffNote: document.getElementById('skill-off-note'),
      skillTargets: document.getElementById('skill-targets'),
      skillTargetBtns: [],
      skillCards: [],
      btnKeys: document.getElementById('btn-keys'),
      btnKeysReset: document.getElementById('btn-keys-reset'),
      btnKeysBack: document.getElementById('btn-keys-back'),
      keysMsg: document.getElementById('keys-msg'),
      keyBtns: [],
      keyGroups: [],
      cardSoloKeys: document.getElementById('card-solo-keys'),
      cardP1Keys: document.getElementById('card-p1-keys'),
      cardP2Keys: document.getElementById('card-p2-keys'),
      cardSoloPad: document.getElementById('card-solo-pad'),
      cardP1Pad: document.getElementById('card-p1-pad'),
      cardP2Pad: document.getElementById('card-p2-pad'),
      padStatus: document.getElementById('pad-status'),
      padDevices: { p1: document.getElementById('pad-p1'), p2: document.getElementById('pad-p2') },
      padIdentify: document.getElementById('pad-identify'),
      padMapNote: document.getElementById('pad-map-note'),
      padDeadzone: document.getElementById('pad-deadzone'),
      padSens: document.getElementById('pad-sens'),
      padLayout: document.getElementById('pad-layout'),
      padPlayer: document.getElementById('pad-player'),
      padRumble: document.getElementById('pad-rumble'),
      padReset: document.getElementById('pad-reset'),
      padMenuLine: document.getElementById('pad-menu-line'),
    };
    const upNodes = document.querySelectorAll('#shop .up');
    for (let k = 0; k < upNodes.length; k++) {
      dom.upBtns.push(upNodes[k]);
      dom.upLvs.push(upNodes[k].querySelector('.up-lv'));
    }
    const diffNodes = document.querySelectorAll('.diff-btn');
    for (let k = 0; k < diffNodes.length; k++) dom.diffBtns.push(diffNodes[k]);
    const timeNodes = document.querySelectorAll('.time-btn');
    for (let k = 0; k < timeNodes.length; k++) dom.timeBtns.push(timeNodes[k]);
    const targetNodes = document.querySelectorAll('#skill-targets .target-btn');
    for (let k = 0; k < targetNodes.length; k++) dom.skillTargetBtns.push(targetNodes[k]);
    const keyBtnNodes = document.querySelectorAll('#keymap .key-btn');
    for (let k = 0; k < keyBtnNodes.length; k++) dom.keyBtns.push(keyBtnNodes[k]);
    const keyGroupNodes = document.querySelectorAll('#keymap .keygroup');
    for (let k = 0; k < keyGroupNodes.length; k++) dom.keyGroups.push(keyGroupNodes[k]);

    try {
      const saved = window.localStorage.getItem(DIFF_KEY);
      if (saved && diffName(saved)) state.difficulty = saved;
      const savedSec = Number(window.localStorage.getItem(TIME_KEY));
      for (let i = 0; i < VERSUS_TIMES.length; i++) if (VERSUS_TIMES[i].sec === savedSec) state.versusTime = savedSec;
      const savedMode = window.localStorage.getItem(SKILL_MODE_KEY);
      if (savedMode === 'normal') state.skillMode = false;
      else if (savedMode === 'skill') state.skillMode = true;
      const savedSel = window.localStorage.getItem(SKILL_SEL_KEY);
      if (savedSel) {
        const arr = JSON.parse(savedSel);
        if (arr && arr.length) {
          for (let i = 0; i < 3; i++) {
            const v = arr[i];
            if (typeof v === 'string' && SKILL_ID[v] !== undefined) state.skillSel[i] = SKILL_ID[v];
            else {
              const n = Math.floor(Number(v));
              if (n >= 0 && n < SKILL_COUNT) state.skillSel[i] = n;
            }
          }
        }
      }
    } catch (err) { /* 忽略 */ }
    loadKeys();
    loadPadCfg();
    state.cfg = makeCfg(0, state.difficulty);

    buildBallSprites();
    buildRefSprites();
    buildBackground();
    applyTeamColors();
    setupKickoff(0);
    resizeCanvas();
    buildSkillCards();
    refreshModeUI();
    refreshDiffUI();
    refreshVersusTimeUI();
    refreshKeysUI();
    refreshPadUI();

    bind(window, 'keydown', onKeyDown);
    bind(window, 'keyup', onKeyUp);
    bind(window, 'mousedown', onMouseDown);
    bind(window, 'mouseup', onMouseUp);
    bind(window, 'contextmenu', onContextMenu);
    bind(window, 'blur', onWindowBlur);
    bind(window, 'focus', function () { padSys.blurred = false; });
    bind(window, 'resize', resizeCanvas);
    bind(window, 'gamepadconnected', onPadConnected);
    bind(window, 'gamepaddisconnected', onPadDisconnected);
    bind(document, 'visibilitychange', onVisibility);
    bind(document, 'fullscreenchange', onFullscreenChange);

    bind(dom.btnStart, 'click', function () { openSetup('solo'); });
    bind(dom.btnVersus, 'click', function () { openSetup('versus'); });
    if (dom.btnSetupStart) bind(dom.btnSetupStart, 'click', function () { confirmSetupStart(); });
    if (dom.btnSetupBack) bind(dom.btnSetupBack, 'click', function () { closeSetup(); });
    bind(dom.btnPenSolo, 'click', function () { startPenalty('standalone', 'solo'); });
    bind(dom.btnPenDuel, 'click', function () { startPenalty('standalone', 'duel'); });
    bind(dom.btnResume, 'click', function () { if (state.screen === 'pause') togglePause(); });
    bind(dom.btnRestart, 'click', function () { if (state.screen === 'pause') restartMatch(); });
    bind(dom.btnQuit, 'click', function () { goMenu(); });
    bind(dom.btnNext, 'click', function () { if (state.screen === 'result' && state.primary === 'next') nextRound(); });
    bind(dom.btnRetry, 'click', function () { if (state.screen === 'result' && state.primary === 'retry') startMatch(state.round); });
    bind(dom.btnReset, 'click', function () { if (state.screen === 'result') newRun(); });
    bind(dom.btnAgain, 'click', function () { newRun(); });
    bind(dom.btnHome, 'click', function () { goMenu(); });
    bind(dom.btnVsAgain, 'click', function () { if (state.screen === 'versusEnd') startVersus(); });
    bind(dom.btnVsHome, 'click', function () { goMenu(); });
    bind(dom.btnDrawPen, 'click', function () { if (state.screen === 'draw') chooseDrawPenalty(); });
    bind(dom.btnDrawGolden, 'click', function () { if (state.screen === 'draw') chooseGolden(); });
    bind(dom.btnDrawQuit, 'click', function () { if (state.screen === 'draw') goMenu(); });
    bind(dom.btnPenAgain, 'click', function () { if (state.screen === 'penEnd') startPenalty(state.penContext, state.penKind); });
    bind(dom.btnPenHome, 'click', function () { if (state.screen === 'penEnd') goMenu(); });
    for (let k = 0; k < dom.upBtns.length; k++) {
      (function (kk) { bind(dom.upBtns[kk], 'click', function () { buyUpgrade(kk); }); })(k);
    }
    for (let k = 0; k < dom.diffBtns.length; k++) {
      (function (btn) {
        bind(btn, 'click', function () {
          if (state.screen === 'menu' || state.screen === 'pause') setDifficulty(btn.dataset.diff);
        });
      })(dom.diffBtns[k]);
    }
    for (let k = 0; k < dom.timeBtns.length; k++) {
      (function (btn) {
        bind(btn, 'click', function () { if (state.screen === 'menu') setVersusTime(Number(btn.dataset.time)); });
      })(dom.timeBtns[k]);
    }
    for (const btn of dom.formatBtns) {
      bind(btn, 'click', function () {
        state.formatPrefs[state.setupKind].format = btn.dataset.format;
        refreshFormatUI();
      });
    }
    bind(dom.formatValue, 'input', function () {
      const prefs = state.formatPrefs[state.setupKind];
      if (dom.formatValue.validity.valid) prefs[prefs.format] = dom.formatValue.valueAsNumber;
    });
    bind(dom.formatMinus, 'click', function () { adjustFormatValue(-1); });
    bind(dom.formatPlus, 'click', function () { adjustFormatValue(1); });
    if (dom.btnModeNormal) bind(dom.btnModeNormal, 'click', function () { if (state.screen === 'setup') setSkillMode(false); });
    if (dom.btnModeSkill) bind(dom.btnModeSkill, 'click', function () { if (state.screen === 'setup') setSkillMode(true); });
    for (let k = 0; k < dom.skillTargetBtns.length; k++) {
      (function (btn) {
        bind(btn, 'click', function () { if (state.screen === 'setup') selectSkillTarget(Number(btn.dataset.target)); });
      })(dom.skillTargetBtns[k]);
    }
    for (let k = 0; k < dom.skillCards.length; k++) {
      (function (btn) {
        bind(btn, 'click', function () { if (state.screen === 'setup' && state.skillMode) setSkillSel(Number(btn.dataset.skill)); });
      })(dom.skillCards[k]);
    }
    bind(dom.btnKeys, 'click', function () { openKeyPanel(); });
    bind(dom.btnKeysReset, 'click', function () { if (state.screen === 'keys') resetKeys(); });
    bind(dom.btnKeysBack, 'click', function () { if (state.screen === 'keys') closeKeyPanel(); });
    if (dom.padDeadzone) bind(dom.padDeadzone, 'change', function () { setPadConfig({ deadzone: Number(dom.padDeadzone.value) }); });
    if (dom.padSens) bind(dom.padSens, 'change', function () { setPadConfig({ curve: Number(dom.padSens.value) }); });
    if (dom.padLayout) bind(dom.padLayout, 'change', function () { setPadConfig({ layout: dom.padLayout.value }); });
    bind(dom.padPlayer, 'change', function () { setPadConfig({ player: dom.padPlayer.value }); });
    for (const role of ['p1', 'p2']) {
      bind(dom.padDevices[role], 'change', function () { selectPadDevice(role, dom.padDevices[role].value); });
    }
    if (dom.padRumble) bind(dom.padRumble, 'change', function () { setPadConfig({ rumble: !!dom.padRumble.checked }); });
    if (dom.padReset) bind(dom.padReset, 'click', function () { resetPadConfig(); });
    for (let k = 0; k < dom.keyBtns.length; k++) {
      (function (btn) {
        bind(btn, 'click', function () { if (state.screen === 'keys') startCapture(btn.dataset.group, btn.dataset.action); });
      })(dom.keyBtns[k]);
    }

    initSound();
    state.primary = 'start';
    showPanel('menu');
    requestAnimationFrame(frame);
  }

  init();
})();
