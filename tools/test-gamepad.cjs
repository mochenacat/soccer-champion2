'use strict';
// 手柄（Gamepad API）适配自动化测试（Edge headless + CDP）
// 覆盖：连接 / 断开检测、槽位分配（单人 / P1 / P2）、摇杆死区与灵敏度曲线 / 模拟量、
// 十字键、A / X / B / Y / Start 映射、B/X 射门布局切换、双人第二只手柄、
// 菜单空间导航（焦点移动 / A 确认 / B 返回 / Start 暂停）、按键提示随设备切换、
// 键盘 / 鼠标兼容、设置项持久化、震动回调、无脚本异常
const { connect, waitFor, gameUrl } = require('./cdp.cjs');

const URL = gameUrl();
let cdp;
let pass = 0, fail = 0;
const failures = [];

function ok(cond, msg, extra) {
  if (cond) { pass++; return true; }
  fail++;
  const line = msg + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '');
  failures.push(line);
  console.log('  FAIL ' + line);
  return false;
}

const ev = (expr) => cdp.evaluate(expr);
const adv = (ms) => cdp.evaluate('window.advanceTime(' + ms + ')');
async function snap() { return JSON.parse(await ev('window.render_game_to_text()')); }
async function reload() {
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(cdp, 'typeof window.__debug === "object" && !!window.__debug');
  await ev('window.__setManual(true); 1');
}

const KEYINFO = {
  ArrowUp: ['ArrowUp', 38],
  KeyW: ['w', 87], KeyA: ['a', 65], KeyS: ['s', 83], KeyD: ['d', 68],
  KeyJ: ['j', 74], KeyK: ['k', 75], KeyL: ['l', 76], KeyU: ['u', 85],
  KeyG: ['g', 71], KeyH: ['h', 72], Comma: [',', 188], Period: ['.', 190],
};
async function keyDown(code) {
  const k = KEYINFO[code];
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: code, key: k[0], windowsVirtualKeyCode: k[1] });
}
async function keyUp(code) {
  const k = KEYINFO[code];
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: code, key: k[0], windowsVirtualKeyCode: k[1] });
}

// ---- 模拟手柄：通过覆盖 navigator.getGamepads 注入，真实走 pollGamepads ----
// pads: [{ index, id, mapping, axes: [x,y], buttonCount, buttons: [0,2,...] }]（未列出的手柄视为断开）
async function setPads(pads) {
  await ev(`(function(){
    const arr = ${JSON.stringify(pads)}.map(function(o){
      const btns = [];
      const on = o.buttons || [];
      for (let i = 0; i < (o.buttonCount ?? 17); i++) { const p = on.indexOf(i) >= 0; btns.push({ pressed: p, value: p ? 1 : 0 }); }
      return {
        index: o.index, id: o.id || ('Test Pad #' + o.index + ' (STANDARD GAMEPAD)'), connected: o.connected !== false,
        mapping: o.mapping ?? 'standard', axes: (o.axes || [0, 0, 0, 0]).slice(), buttons: btns,
        vibrationActuator: { playEffect: function (t, p) { (window.__rumbleCalls = window.__rumbleCalls || []).push({ index: o.index, type: t, p: p }); return Promise.resolve(); } },
      };
    });
    window.__testPads = arr;
    if (!navigator.__padPatched) {
      navigator.getGamepads = function () { return window.__testPads || []; };
      navigator.__padPatched = true;
    }
    return arr.length;
  })()`);
}
async function checkPads(pads, ms = 32) {
  await setPads(pads); await adv(ms);
  return snap();
}
async function padEvent(type, index) {
  await ev(`(function () {
    const gp = window.__testPads.find(p => p.index === ${index});
    if (!gp) throw new Error('找不到模拟手柄 #${index}');
    const event = new Event(${JSON.stringify(type)});
    event.gamepad = { ...gp, connected: event.type === 'gamepadconnected' };
    window.dispatchEvent(event);
  })()`);
}
const PAD0 = 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)';
const PAD1 = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)';
async function onePad(axes, buttons) {
  await setPads([{ index: 0, id: PAD0, axes: axes || [0, 0], buttons: buttons || [] }]);
}

// 开始一场干净的单人比赛：主控 0 号位在 (x,y)，其余队友在远端，敌人全部眩晕，球放远处避免误拾取
async function startSolo(skillId, x, y) {
  const idx = skillId ? await ev('(function(){ const s = JSON.parse(window.render_game_to_text()).skillList; for (let i = 0; i < s.length; i++) if (s[i].id === "' + skillId + '") return i; return 0; })()') : 0;
  await ev(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(0, ${idx});
    d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setControl(0, ${x == null ? 500 : x}, ${y == null ? 450 : y});
    d.setBall(1280, 700);
    d.place(1, 220, 760); d.place(2, 240, 720); d.place(3, 260, 700);
    d.place(4, 140, 450);
    for (let i = 5; i < 10; i++) d.place(i, 1450, 720);
    for (let i = 1; i < 10; i++) d.setStatus(i, 'stunT', 99);
    d.setStatus(0, 'stunT', 0);
    return 1;
  })()`);
}

(async () => {
  cdp = await connect();
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(cdp, 'typeof window.__debug === "object" && !!window.__debug');
  await ev('try{localStorage.clear();}catch(e){} window.__setManual(true); 1');
  await reload();
  cdp.events.length = 0;

  // ====================================================================
  console.log('== A. 默认配置 / 初始状态 ==');
  let s = await snap();
  ok(s.pad.connected.length === 0 && s.pad.slots[0] === null && s.pad.slots[1] === null, '未接手柄时槽位为空', s.pad.slots);
  ok(s.pad.cfg.deadzone === 0.28 && s.pad.cfg.curve === 1.25 && s.pad.cfg.layout === 'x' && s.pad.cfg.rumble === true,
    '默认配置：死区 0.28 / 灵敏度 1.25 / X 射门布局 / 震动开', s.pad.cfg);
  ok(s.pad.labels.pass === 'A' && s.pad.labels.shoot === 'X' && s.pad.labels.skill === 'B' && s.pad.labels.special === 'Y' && s.pad.labels.pause === 'Start',
    '默认映射：A 传 / X 射 / B 技能 / Y 独特 / Start 暂停', s.pad.labels);
  ok(s.pad.mode === 'keyboard' && s.pad.bodyPadMode === false, '初始为键盘提示模式', { mode: s.pad.mode, body: s.pad.bodyPadMode });
  ok(s.pad.hints.solo.indexOf('WASD') >= 0 && s.pad.hints.solo.indexOf('摇杆') < 0, '未用手柄时 HUD 提示为键盘键位', s.pad.hints.solo);
  ok(s.pad.usePad.solo === false && s.pad.usePad.p1 === false && s.pad.usePad.p2 === false, '未用手柄时三个提示组都走键盘', s.pad.usePad);
  ok(s.pad.statusText.indexOf('未连接') >= 0 && s.pad.menuLine.indexOf('未连接') >= 0, '菜单与按键面板显示「未连接」', [s.pad.statusText, s.pad.menuLine]);

  // ====================================================================
  console.log('== B. 连接 / 断开检测 ==');
  await onePad([0, 0], []);
  await padEvent('gamepadconnected', 0);
  await adv(32);
  s = await snap();
  ok(s.pad.connected.length === 1 && s.pad.connected[0].index === 0, 'gamepadconnected 后识别到手柄', s.pad.connected);
  ok(s.pad.connected[0].name === 'Xbox 360 Controller', '手柄名称去掉 (STANDARD GAMEPAD …) 后缀', s.pad.connected[0]);
  ok(s.pad.slots[0] === 0 && s.pad.slots[1] === null, '第一只手柄分配到槽位 0', s.pad.slots);
  ok(s.pad.statusText.indexOf('已连接') >= 0 && s.pad.statusText.indexOf('Xbox 360 Controller') >= 0, '按键面板状态栏显示已连接手柄名称', s.pad.statusText);
  ok(s.pad.menuLine.indexOf('手柄已连接') >= 0 && s.pad.menuLine.indexOf('Xbox 360 Controller') >= 0, '主菜单行显示已连接手柄', s.pad.menuLine);
  ok(s.pad.mode === 'keyboard', '仅连接未操作不切走键盘提示', s.pad.mode);
  // 首次操作（菜单十字键右移焦点）→ 切换到手柄提示
  await onePad([0, 0], [15]);
  await adv(32);
  ok((await ev('window.__debug.padInfo().mode')) === 'pad', '手柄输入后进入手柄提示模式');
  ok((await ev('document.body.classList.contains("pad-mode")')) === true, 'body 加上 pad-mode 类');
  await onePad([0, 0], []);
  await adv(32);
  // 断开
  await padEvent('gamepaddisconnected', 0);
  await setPads([]);
  await adv(32);
  s = await snap();
  ok(s.pad.connected.length === 0 && s.pad.slots[0] === null && s.pad.slots[1] === null, '断开后清空连接与槽位', { conn: s.pad.connected, slots: s.pad.slots });
  ok(s.pad.statusText.indexOf('未连接') >= 0, '断开后状态栏回到未连接', s.pad.statusText);
  ok(s.pad.navFocus === '', '断开后清除面板焦点', s.pad.navFocus);
  ok(!s.pad.bodyPadMode && s.pad.mode === 'keyboard', '最后一只手柄断开后恢复键鼠提示');
  await ev('const getPads = navigator.getGamepads; navigator.getGamepads = () => { throw new Error("denied"); }; 1');
  await adv(32);
  s = await snap();
  ok(s.pad.menuLine.includes('无法读取手柄') && !s.pad.bodyPadMode, '页面无手柄权限时提示原因并保留键鼠操作', s.pad.menuLine);
  await ev('navigator.getGamepads = getPads; 1');
  await setPads([{ index: 2, id: PAD1, buttons: [15] }]); await adv(32);
  s = await snap();
  ok(s.pad.menuLine.includes('× 确认 · ○ 返回') && s.pad.labels.pause === 'Options' &&
    await ev('document.querySelector("#btn-start .pad-only").textContent === "×"'),
    'PlayStation 手柄使用对应的菜单键帽', s.pad.menuLine);
  await setPads([]); await adv(32);

  // ====================================================================
  console.log('== C. 死区 / 灵敏度 / 摇杆速度 ==');
  await onePad([0, 0], []);
  await padEvent('gamepadconnected', 0);
  await adv(32);
  await startSolo('wall', 500, 460);
  // 死区内推杆不移动
  await onePad([0.2, 0], []);
  await adv(350);
  s = await snap();
  ok(Math.abs(s.players[0].x - 500) <= 1.5 && Math.abs(s.players[0].y - 460) <= 1.5, '死区内（0.2 < 0.28）不产生移动', [s.players[0].x, s.players[0].y]);
  // 死区外向右移动
  await onePad([0.8, 0], []);
  await adv(300);
  s = await snap();
  const x80 = s.players[0].x;
  ok(x80 > 540, '摇杆向右（0.8）主控向右移动', x80);
  ok((await snap()).pad.hints.solo.indexOf('摇杆') >= 0, '手柄操控时 HUD 提示切为手柄键位');
  // 圆形死区：斜向小推杆（|v|≈0.212）仍不移动
  await startSolo('wall', 500, 460);
  await onePad([0.15, 0.15], []);
  await adv(350);
  s = await snap();
  ok(Math.abs(s.players[0].x - 500) <= 1.5 && Math.abs(s.players[0].y - 460) <= 1.5, '斜向合成量在径向死区内不移动', [s.players[0].x, s.players[0].y]);
  // 十字键移动
  await onePad([0, 0], [15]);
  await adv(300);
  s = await snap();
  ok(s.players[0].x > 540, '十字键右（按钮 15）等价于向右移动', s.players[0].x);
  await onePad([0, 0], []);
  await adv(32);
  // 模拟量：满杆 vs 半杆（同时间位移对比）
  await startSolo('wall', 500, 460);
  await onePad([1, 0], []);
  await adv(500);
  const dxFull = (await snap()).players[0].x - 500;
  await startSolo('wall', 500, 460);
  await onePad([0.55, 0], []);
  await adv(500);
  const dxHalf = (await snap()).players[0].x - 500;
  ok(dxFull > 60 && dxHalf > 15 && dxHalf < dxFull * 0.9 && dxHalf > dxFull * 0.4, '半推摇杆明显慢于满推（模拟量速度缩放）', { dxFull, dxHalf });
  // 灵敏度曲线：低灵敏度（1.6）更慢，高灵敏度（1.0）更快
  await ev('window.__debug.padSetConfig({ curve: 1.6 })');
  await startSolo('wall', 500, 460);
  await onePad([0.55, 0], []);
  await adv(500);
  const dxLow = (await snap()).players[0].x - 500;
  await ev('window.__debug.padSetConfig({ curve: 1.0 })');
  await startSolo('wall', 500, 460);
  await onePad([0.55, 0], []);
  await adv(500);
  const dxHigh = (await snap()).players[0].x - 500;
  ok(dxLow < dxHalf && dxHalf < dxHigh, '灵敏度曲线生效：低 < 中 < 高', { dxLow, dxHalf, dxHigh });
  await ev('window.__debug.padSetConfig({ curve: 1.25 })');
  // 死区配置：调低死区（0.18）后 0.2 的推杆开始移动
  await ev('window.__debug.padSetConfig({ deadzone: 0.18 })');
  await startSolo('wall', 500, 460);
  await onePad([0.2, 0], []);
  await adv(350);
  const xDz = (await snap()).players[0].x;
  ok(xDz > 505, '调低死区到 0.18 后 0.2 推杆可移动', xDz);
  await ev('window.__debug.padSetConfig({ deadzone: 0.28 })');
  // 键盘速度仍为满速
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await keyDown('KeyD'); await adv(500); await keyUp('KeyD');
  const dxKb = (await snap()).players[0].x - 500;
  ok(Math.abs(dxKb - dxFull) < dxFull * 0.12, '键盘移动保持满速（不受摇杆模拟量影响）', { dxKb, dxFull });

  // 浅斜角能区分真实摇杆方向与八向取整，移动、技能、传球应使用同一方向。
  const shallow = [0.9, 0.3];
  await startSolo('wall', 500, 460);
  await onePad(shallow, []);
  await adv(300);
  s = await snap();
  const dxStick = s.players[0].x - 500, dyStick = s.players[0].y - 460;
  ok(dxStick > 35 && Math.abs(dyStick / dxStick - 1 / 3) < 0.04,
    '浅斜推杆保持约 3:1 的移动方向', { dxStick, dyStick });
  await ev('window.__debug.giveTo(0)');
  await onePad(shallow, [1]);
  await adv(32);
  const runner = (await snap()).players[0];
  ok(runner.dashT > 0 && Math.abs(runner.dashDirX - 0.95) < 0.02 && Math.abs(runner.dashDirY - 0.32) < 0.02,
    '疾跑沿摇杆单位向量起步', [runner.dashDirX, runner.dashDirY]);
  await onePad([0, 0], []);
  await adv(32);
  await startSolo('wall', 500, 460);
  await ev('window.__debug.place(1, 740, 460); window.__debug.place(2, 725, 535); window.__debug.giveTo(0)');
  await onePad(shallow, [0]);
  await adv(32);
  s = await snap();
  ok(!s.ball.isShot && s.ball.vx > 300 && s.ball.vy > 100, '浅斜推杆传给斜前方队友，跳过正前方队友', s.ball);
  await onePad([0, 0], []);
  await adv(32);

  // 门将沿门线走位可调速，扑救仍按所选方向飞身。
  await ev('window.__debug.startPenalty("solo")');
  await onePad([0, 0.55], []);
  await adv(250);
  s = await snap();
  const keeperHalf = s.players[4].y - s.world.cy;
  await onePad([0, 1], []);
  await adv(250);
  const keeperFull = (await snap()).players[4].y - s.players[4].y;
  ok(keeperHalf > 0 && keeperFull > 40 && keeperHalf < keeperFull * 0.9,
    '半推摇杆时门将沿门线小步走位，满推加快', { keeperHalf, keeperFull });
  await onePad([0, -1], [0]);
  await adv(48);
  s = await snap();
  ok(s.players[4].diveState === 1 && s.players[4].diveDir === -1, '单人守门向上推杆 + A 向上扑救', s.players[4]);
  await onePad([0, 0], []);
  await adv(32);
  await ev('window.__debug.startPenalty("solo")');
  await onePad([0, 1], [2]);
  await adv(48);
  s = await snap();
  ok(s.players[4].diveState === 1 && s.players[4].diveDir === 1, '单人守门向下推杆 + X 向下扑救', s.players[4]);

  // P1 用 RT 点按启动，先上后下，触球前才改向。P2 在同一帧向上扑救。
  await setPads([{ index: 0, id: PAD0 }, { index: 1, id: PAD1 }]);
  await adv(32);
  await ev('window.__debug.startPenalty("duel")');
  await setPads([{ index: 0, id: PAD0, axes: [0, -1], buttons: [7] }, { index: 1, id: PAD1 }]);
  await adv(48);
  await setPads([{ index: 0, id: PAD0, axes: [0, -1] }, { index: 1, id: PAD1 }]);
  await adv(550);
  s = await snap();
  ok(s.penalty.running && !s.penalty.aimLocked && s.players[9].diveState === 0 && s.players[9].y === s.world.cy,
    'P1 轻按 RT 开始助跑，不锁定方向、不带动 P2 门将', s.penalty);
  await setPads([{ index: 0, id: PAD0, axes: [0, 1] }, { index: 1, id: PAD1, axes: [0, -1], buttons: [0] }]);
  await adv(167);
  s = await snap();
  ok(s.penalty.phase === 'penFlight' && s.ball.vy > 200, 'P1 点球按触球瞬间的摇杆方向打下角', s.ball);
  ok(s.players[9].diveState === 1 && s.players[9].diveDir === -1, 'P2 点球守门独立向上扑救', s.players[9]);
  ok(s.pad.hints.penalty.includes('X / RT') && s.pad.hints.penalty.includes('× / □') && !s.pad.hints.penalty.includes('空格'),
    '点球提示分别显示 Xbox 射门和 PlayStation 扑救键', s.pad.hints.penalty);
  await ev('window.__debug.goMenu()');
  await onePad([0, 0], []);
  await adv(32);

  // ====================================================================
  console.log('== D. 游戏内映射：A 传球 / 切人、X 射门、B 技能、Y 独特 ==');
  // A 无球切人
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await ev('window.__debug.setBall(1280, 700)');
  const ctrlBefore = (await snap()).control;
  await onePad([0, 0], [0]);
  await adv(48);
  await onePad([0, 0], []);
  await adv(48);
  s = await snap();
  ok(s.control !== ctrlBefore, '无球按 A 切换主控球员', { before: ctrlBefore, after: s.control });
  // A 持球传球
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await ev('(function(){ const d = window.__debug; d.setStatus(1, "stunT", 0); d.place(1, 680, 460); d.giveTo(0); return 1; })()');
  await adv(48);
  await onePad([0, 0], [0]);
  await adv(80);
  await onePad([0, 0], []);
  s = await snap();
  ok(s.ball.owner !== 0 && s.ball.x > 520, '持球按 A 把球传给队友（球离脚）', { owner: s.ball.owner, bx: s.ball.x });
  // X 按住蓄力、松开射出
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await ev('window.__debug.giveTo(0)');
  await adv(32);
  await onePad([0, 0], [2]);
  await adv(320);
  s = await snap();
  ok(s.charging === true && s.charge > 0.25, '按住 X 进入蓄力', { charging: s.charging, charge: s.charge });
  await onePad([0, 0], []);
  await adv(96);
  s = await snap();
  ok(s.charging === false && s.ball.owner !== 0 && s.ball.isShot === true, '松开 X 射出（离开脚下并标记射门）', { owner: s.ball.owner, isShot: s.ball.isShot });

  // 蓄力时面朝上，松键这一帧才改方向，确保水平推杆不会沿用球员的旧朝向。
  for (const aim of [
    { name: '浅斜推杆连续瞄准', axes: shallow, y: 1 / Math.sqrt(10) },
    { name: '水平推杆打中路', axes: [1, 0], y: 0 },
    { name: '十字键右上打上角', axes: shallow, buttons: [12, 15], y: -1 },
    { name: '键盘右下打下角', axes: shallow, keys: ['KeyD', 'KeyS'], y: 1 },
  ]) {
    await startSolo('wall', 1250, 450);
    await ev('window.__debug.giveTo(0); window.__debug.setStatus(0, "bAccT", 3)');
    await onePad([0, -1], [2]); await adv(160);
    const charged = (await snap()).charging;
    for (const key of aim.keys || []) await keyDown(key);
    await onePad(aim.axes, aim.buttons); await adv(32);
    for (const key of aim.keys || []) await keyUp(key);
    const { ball, world } = await snap();
    // 根据实际出脚速度推算过门线的位置。近距离配合精准瞄射，将随机散布限制在容差内。
    const crossY = ball.y + (world.field.x + world.field.w - ball.x) * ball.vy / ball.vx;
    const targetY = world.cy + aim.y * (world.goalHalf - 16);
    ok(charged && ball.isShot && ball.vx > 0 && Math.abs(crossY - targetY) < 7,
      aim.name, { charged, crossY, targetY, ball });
  }
  await onePad(); await adv(32);
  // 快速点按 X 也能出脚（tap 路径）
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await ev('window.__debug.giveTo(0)');
  await adv(32);
  await onePad([0, 0], [2]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(96);
  s = await snap();
  ok(s.ball.owner !== 0, '快速点按 X 也能立即射门', s.ball.owner);
  // B 持球疾跑 / 无球滑铲
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await ev('window.__debug.giveTo(0)');
  await adv(32);
  await onePad([0, 0], [1]);
  await adv(32);
  s = await snap();
  ok(s.players[0].dashT > 0 && s.stats.dashes >= 1, '持球按 B 触发疾跑（dashT / dashes）', { dashT: s.players[0].dashT, dashes: s.stats.dashes });
  await onePad([0, 0], []);
  await adv(400);
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await adv(32);
  await onePad([0, 0], [1]);
  await adv(48);
  s = await snap();
  ok(s.players[0].slideT > 0 && s.stats.slides >= 1, '无球按 B 触发滑铲（slideT / slides）', { slideT: s.players[0].slideT, slides: s.stats.slides });
  await onePad([0, 0], []);
  await adv(32);
  // Y 释放独特技能（冰晶壁垒）
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await adv(32);
  await onePad([0, 0], [3]);
  await adv(48);
  s = await snap();
  ok(s.walls.length === 1 && s.cd.special[0] > 10, '按 Y 释放独特技能并进入冷却', { walls: s.walls.length, cd: s.cd.special });
  ok((await ev('(window.__rumbleCalls || []).length')) >= 1, '释放技能触发手柄震动回调', await ev('window.__rumbleCalls'));
  await onePad([0, 0], []);
  await adv(48);
  // 震动开关
  await ev('window.__rumbleCalls = []; window.__debug.padSetConfig({ rumble: false })');
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await adv(32);
  await onePad([0, 0], [3]);
  await adv(48);
  ok((await ev('(window.__rumbleCalls || []).length')) === 0, '关闭震动后不再调用震动回调', await ev('window.__rumbleCalls'));
  await onePad([0, 0], []);
  await ev('window.__debug.padSetConfig({ rumble: true })');

  // ====================================================================
  console.log('== E. 布局切换（X 射门 / B 射门）==');
  await ev('window.__debug.padSetConfig({ layout: "b" })');
  s = await snap();
  ok(s.pad.labels.shoot === 'B' && s.pad.labels.skill === 'X', '布局 b：B 射门 / X 技能', s.pad.labels);
  ok(await ev('document.getElementById("card-solo-pad").textContent.includes("B / RT 射门 · X 疾跑")'), '主菜单手柄卡片同步切换射门和技能键');
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await ev('window.__debug.giveTo(0)');
  await adv(32);
  await onePad([0, 0], [2]);   // X 现在是技能
  await adv(120);
  s = await snap();
  ok(s.charging === false && s.players[0].dashT > 0, '布局 b 下按 X 触发疾跑而不是蓄力', { charging: s.charging, dashT: s.players[0].dashT });
  await onePad([0, 0], []);
  await adv(32);
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await ev('window.__debug.giveTo(0)');
  await adv(32);
  await onePad([0, 0], [1]);   // B 现在是射门
  await adv(320);
  s = await snap();
  ok(s.charging === true && s.charge > 0.25, '布局 b 下按住 B 进入蓄力', { charging: s.charging, charge: s.charge });
  await onePad([0, 0], []);
  await adv(96);
  s = await snap();
  ok(s.ball.owner !== 0 && s.ball.isShot === true, '布局 b 下松开 B 完成射门', { owner: s.ball.owner, isShot: s.ball.isShot });
  await ev('window.__debug.padSetConfig({ layout: "x" })');
  s = await snap();
  ok(s.pad.labels.shoot === 'X', '恢复 X 射门布局', s.pad.labels);
  // HUD 提示随布局变化
  await startSolo('wall', 500, 460);
  await onePad([1, 0], []);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.pad.hints.solo.indexOf('X 射门') >= 0, 'HUD 手柄提示显示当前射门键 X', s.pad.hints.solo);

  // ====================================================================
  console.log('== F. 双人：第二只手柄控制 P2，与 P1 / 键盘互不干扰 ==');
  await setPads([{ index: 0, id: PAD0 }, { index: 1, id: PAD1 }]);
  await padEvent('gamepadconnected', 1);
  await adv(32);
  s = await snap();
  ok(s.pad.slots[0] === 0 && s.pad.slots[1] === 1 && s.pad.connected.length === 2, '两只手柄分配到槽位 0 / 1', s.pad.slots);
  ok(s.pad.statusText.indexOf('（P2）') >= 0, '状态栏标注第二只手柄给 P2', s.pad.statusText);
  await ev('(function(){ const d = window.__debug; d.setMode(true); d.startVersus(); d.skipKickoff(); d.clearTemp(); d.setControl(0, 480, 450); d.setControl2(0, 1000, 450); d.setBall(1280, 700); for (let i = 0; i < 10; i++) d.setStatus(i, "stunT", 99); d.setStatus(0, "stunT", 0); d.setStatus(5, "stunT", 0); return 1; })()');
  await adv(32);
  await setPads([{ index: 0, id: PAD0, axes: [0, 0], buttons: [] }, { index: 1, id: PAD1, axes: [-1, 0], buttons: [] }]);
  await adv(300);
  s = await snap();
  ok(s.players[5].x < 960 && Math.abs(s.players[0].x - 480) <= 2, 'P2 手柄左推只移动 P2 主控，不影响 P1', { p1: s.players[0].x, p2: s.players[5].x });
  ok(s.pad.usePad.p1 === true && s.pad.usePad.p2 === true, '双人手柄操控时 P1 / P2 提示都为手柄', s.pad.usePad);
  ok(s.pad.hints.p1.indexOf('摇杆') >= 0 && s.pad.hints.p2.indexOf('摇杆') >= 0, '双人 HUD 提示都用摇杆', [s.pad.hints.p1, s.pad.hints.p2]);
  // P2 射门
  await ev('window.__debug.giveTo(5)');
  await adv(32);
  await setPads([{ index: 0, id: PAD0, axes: [0, 0], buttons: [] }, { index: 1, id: PAD1, axes: [0, 0], buttons: [2] }]);
  await adv(320);
  s = await snap();
  ok(s.charging2 === true && s.charge2 > 0.25 && s.charging === false, 'P2 手柄按住 X 只为 P2 蓄力', { c1: s.charging, c2: s.charging2, q2: s.charge2 });
  await setPads([{ index: 0, id: PAD0 }, { index: 1, id: PAD1 }]);
  await adv(96);
  s = await snap();
  ok(s.ball.owner !== 5 && s.ball.isShot === true, 'P2 手柄松开 X 完成射门', { owner: s.ball.owner, isShot: s.ball.isShot });
  // 混用：P1 用键盘，P2 仍用手柄提示
  await keyDown('KeyD'); await adv(120); await keyUp('KeyD'); await adv(32);
  s = await snap();
  ok(s.pad.usePad.p1 === false && s.pad.usePad.p2 === true, 'P1 按键盘后只切回 P1 提示，P2 仍为手柄', s.pad.usePad);
  ok(s.pad.hints.p1.indexOf('摇杆') < 0 && s.pad.hints.p2.indexOf('摇杆') >= 0, '混用设备时 P1 / P2 提示分别切换', [s.pad.hints.p1, s.pad.hints.p2]);
  await setPads([{ index: 0, id: PAD0, axes: [1, 0] }, { index: 1, id: PAD1 }]);
  await adv(32);
  await setPads([{ index: 0, id: PAD0 }, { index: 1, id: PAD1 }]);
  await keyDown('ArrowUp'); await adv(48); await keyUp('ArrowUp');
  s = await snap();
  ok(s.pad.usePad.p1 && !s.pad.usePad.p2, '双人 P2 使用方向键不改变 P1 手柄提示', s.pad.usePad);

  // 用不连续的 index 模拟插拔。已连接的手柄不应因另一只拔出或新手柄 index 更小而换队。
  await ev('window.__debug.giveTo(5)');
  const heldP2 = { index: 1, id: PAD1, buttons: [2] };
  await setPads([{ index: 0, id: PAD0 }, heldP2]); await adv(140);
  const initialCharge = (await snap()).charge2;
  await keyDown('KeyD');
  const startX = (await snap()).players[0].x;
  await padEvent('gamepaddisconnected', 0);
  await setPads([heldP2]); await adv(170);
  s = await snap();
  ok(s.pad.slots[0] === null && s.pad.slots[1] === 1 && initialCharge > 0 && s.charge2 > initialCharge,
    '拔掉 P1 时 P2 保持原槽位与射门蓄力', [s.pad.slots, initialCharge, s.charge2]);
  ok(s.players[0].x > startX + 12, '拔掉手柄不打断键盘上按住的移动键', [startX, s.players[0].x]);
  await keyUp('KeyD');
  await setPads([heldP2, { index: 3, id: PAD0 }]); await adv(50);
  s = await snap();
  ok(s.pad.slots.join() === '3,1' && s.charging2 && s.pad.statusText.includes('Xbox 360 Controller（单人 / P1）'),
    '重连填入空位，状态栏和蓄力保持正确分工', s.pad);
  await setPads([{ index: 3, id: PAD0 }]); await adv(80);
  s = await snap();
  ok(!s.charging2 && !s.ball.isShot && s.ball.owner === 5, '断开蓄力手柄只取消蓄力，球不离脚', s.ball);
  const autoP1 = { index: 3, id: PAD0 }, autoP2 = { index: 0, id: PAD1 };
  s = await checkPads([autoP2, autoP1]);
  ok(s.pad.slots.join() === '3,0', '更小的 index 后接入时不占用已有槽位');

  // 暂停会清空蓄力，分两次重连才能分别检出射门和 Start 的误触。
  await ev('window.__debug.giveTo(0)');
  const beforeReconnect = await checkPads([autoP2]);
  s = await checkPads([autoP2, { ...autoP1, axes: [1, 0], buttons: [2] }], 120);
  ok(s.pad.slots.join() === '3,0' && !s.charging && s.ball.owner === 0, '自动分配的 P1 按住 X 重连不会蓄力');
  ok(s.players[0].x > beforeReconnect.players[0].x + 10, '屏蔽重连时按住的动作键不影响摇杆移动');
  s = await checkPads([autoP2, autoP1]);
  ok(s.ball.owner === 0 && !s.ball.isShot, '重连后首次松开 X 不会误射');
  s = await checkPads([autoP2, { ...autoP1, buttons: [2] }], 120);
  ok(s.charging && s.charge > 0, '重连后松开再按 X 能正常蓄力');

  // 两次轮询之间复用原编号和型号，设备列表从未出现空位，只能通过断开事件识别重连。
  await padEvent('gamepaddisconnected', autoP1.index);
  await setPads([autoP2, { ...autoP1, buttons: [2, 9] }]);
  await padEvent('gamepadconnected', autoP1.index);
  await adv(120);
  s = await snap();
  ok(s.screen === 'playing' && !s.charging && s.charge === 0 && s.ball.owner === 0 && s.pad.slots.join() === '3,0',
    '同编号快速重连取消原蓄力，按住 X 和 Start 不会误暂停或重新蓄力', [s.screen, s.charge, s.pad.slots]);
  s = await checkPads([autoP2, autoP1]);
  ok(s.screen === 'playing' && s.ball.owner === 0 && !s.ball.isShot, '同编号重连后松开 X 和 Start 不会误射');

  await checkPads([autoP2]);
  s = await checkPads([autoP2, { ...autoP1, buttons: [9] }], 120);
  ok(s.screen === 'playing' && !s.charging, '自动分配的 P1 按住 Start 重连不会暂停');
  await checkPads([autoP2, autoP1]);
  s = await checkPads([autoP2, { ...autoP1, buttons: [9] }]);
  ok(s.screen === 'pause', '重连后松开再按 Start 能正常暂停');
  await ev('document.getElementById("btn-resume").click()');
  await setPads([]); await adv(32);
  await onePad(); await adv(32);
  await ev('window.__debug.padSetConfig({ player: "p2" }); window.__rumbleCalls = []');
  await ev('window.__debug.startPenalty("duel")');
  await onePad([0, 1], [2]); await adv(48);
  s = await snap();
  ok(!s.penalty.running && s.players[9].diveDir === 1 && s.players[9].diveState === 1,
    '一只手柄分给 P2 后射门键只让 P2 扑救，不触发 P1 助跑', s.penalty);
  await ev('window.__debug.padRumble(0); window.__debug.padRumble(1)');
  ok(await ev('window.__rumbleCalls.length === 1 && window.__rumbleCalls[0].index === 0'), '震动跟随双人手柄分工');
  await onePad(); await adv(32);
  await ev('window.__debug.startVersus(); window.__debug.skipKickoff(); window.__debug.giveTo(5)');
  await onePad([0, 0], [7]); await adv(120);
  s = await snap();
  ok(!s.charging && s.charge2 > 0 && s.pad.usePad.p2, '一只手柄控制 P2 时 RT 仅给 P2 蓄力', s.pad.usePad);
  await onePad(); await adv(32);
  await startSolo('wall', 500, 460);
  await onePad([1, 0]); await adv(300);
  ok((await snap()).players[0].x > 540, '双人第一只手柄选择 P2 不改变单人分配');
  await ev('window.__debug.padResetConfig()');
  await onePad(); await adv(32);
  // 单人模式只认第一只手柄
  await startSolo('wall', 500, 460);
  await adv(32);
  await setPads([{ index: 0, id: PAD0, axes: [0, 0], buttons: [] }, { index: 1, id: PAD1, axes: [1, 0], buttons: [] }]);
  await adv(300);
  s = await snap();
  ok(Math.abs(s.players[0].x - 500) <= 2, '单人模式第二只手柄不控制球员', s.players[0].x);
  const heldSpare = { index: 1, id: PAD1, buttons: [0, 1, 2, 9] };
  await ev('window.__debug.giveTo(0)');
  await setPads([{ index: 0, id: PAD0 }, heldSpare]); await adv(48);
  ok((await snap()).screen === 'playing', '单人比赛不响应第二只手柄的暂停键');
  await setPads([heldSpare]); await adv(96);
  s = await snap();
  ok(s.screen === 'playing' && s.pad.slots[0] === 1 && s.ball.owner === 0 && !s.charging && s.cd.basic[0] === 0,
    '备用手柄接管单人时不继承旧动作', s.pad);
  await setPads([]); await adv(32);
  await setPads([{ index: 0, id: PAD0 }, { index: 1, id: PAD1 }]);
  await adv(32);

  console.log('== 跨界面长按、失焦和菜单防抖 ==');
  await startSolo('wall', 500, 460);
  await ev('window.__debug.giveTo(0)');
  await onePad([1, 0], [0, 1, 9]); await adv(420);
  s = await snap();
  ok(s.screen === 'pause' && s.pad.navFocus === 'btn-resume', '同时按方向、动作与 Start 只暂停一次，焦点不漂移', s.pad);
  await onePad(); await adv(32);
  await onePad([0, 0], [0]); await adv(160);
  s = await snap();
  ok(s.screen === 'playing' && s.ball.owner === 0, '按住 A 恢复比赛不误传球', s.ball);
  await onePad(); await adv(32);
  await onePad([0, 0], [9]); await adv(32);
  await onePad(); await adv(32);
  await onePad([0, 0], [1]); await adv(160);
  s = await snap();
  ok(s.screen === 'playing' && !s.cd.basic[0], '按住 B 恢复比赛不触发疾跑', s.cd);
  await onePad(); await adv(32);
  await onePad([0, 0], [1]); await adv(32);
  ok((await snap()).cd.basic[0] > 0, 'B 松开再按可以正常释放技能');
  await onePad(); await adv(32);
  await ev('window.dispatchEvent(new Event("blur"))');
  await onePad([0, 0], [9]); await adv(80);
  ok((await snap()).screen === 'pause', '失焦后手柄无法在后台恢复比赛');
  await ev('window.dispatchEvent(new Event("focus"))'); await adv(80);
  ok((await snap()).screen === 'pause', '重新聚焦时仍按住 Start 不会误恢复');
  await onePad(); await adv(32);
  await onePad([0, 0], [9]); await adv(32);
  ok((await snap()).screen === 'playing', '重新聚焦后松开再按 Start 正常继续');
  await onePad(); await adv(32);
  await ev('window.__debug.startPenalty("duel")');
  await onePad([0, 0], [2]); await adv(3300);
  s = await snap();
  ok(s.penalty.attempts[0] === 1 && s.penalty.phase === 'penReady' && !s.penalty.running, '长按射门不会自动踢下一脚点球', s.penalty);
  await onePad(); await adv(32);
  await ev('window.__debug.goMenu()'); await adv(32);
  for (const axes of [[0.71, 0.7], [0.7, 0.71], [0.71, 0.7]]) {
    await onePad(axes); await adv(48);
  }
  s = await snap();
  ok(s.pad.navFocus === 'btn-versus', '斜向摇杆在两轴之间抖动不会连续跳过按钮', s.pad.navFocus);
  await onePad(); await adv(32);

  // ====================================================================
  console.log('== 多设备：从菜单用第二只手柄开赛、移动、暂停及守门 ==');
  await setPads([]); await adv(32);
  const mic = { index: 0, id: 'DGM20 USB Microphone', mapping: '', axes: [], buttons: [0] };
  const xbox = { index: 1, id: '支持 Windows 的 XBOX 360 手柄' };
  await setPads([mic, xbox]);
  await adv(48);
  s = await snap();
  ok(s.pad.connected.length === 1 && s.pad.connected[0].index === 1 && s.pad.slots[0] === 1 && s.pad.slots[1] === null,
    '麦克风不占手柄槽位，Xbox 即使 index 为 1 也能成为首柄', s.pad);
  ok(s.screen === 'menu' && !s.pad.menuLine.includes('DGM20') && !s.pad.statusText.includes('DGM20'),
    '麦克风不会出现在连接提示或触发菜单确认', s.pad.menuLine);
  ok(s.pad.menuLine.includes('支持 Windows 的 XBOX 360 手柄（单人 / P1）') && !s.pad.menuLine.includes('P2'),
    '麦克风先连接时，实际手柄在主菜单显示为单人 / P1', s.pad.menuLine);

  // 部分浏览器只上报 USB 号码。即便用鼠标开赛，也不能让音频设备截走手柄输入。
  const unnamedMic = { index: 0, id: '352f-0105-USB Device', axes: [0, 1], buttons: [9] };
  await setPads([unnamedMic, xbox]); await adv(32);
  await ev('document.getElementById("btn-start").click(); document.getElementById("btn-setup-start").click()');
  await adv(1300);
  s = await snap();
  const beforeStick = s.players[s.control];
  // 取自 Windows XInput 的左摇杆采样，浏览器 Y 轴向下为正。
  await setPads([unnamedMic, { ...xbox, axes: [1, -6640 / 32767] }]); await adv(200);
  s = await snap();
  const afterStick = s.players[beforeStick.i];
  ok(s.screen === 'playing' && s.pad.slots[0] === 1 && afterStick.x > beforeStick.x + 20 && afterStick.y < beforeStick.y - 3,
    '只上报 USB 号码的麦克风不抢控制，左摇杆实测方向能移动开球球员', [beforeStick.x, beforeStick.y, afterStick.x, afterStick.y]);
  await ev('window.__debug.goMenu()');
  await setPads([]); await adv(32);
  const idlePad = { index: 0, id: PAD1 };
  async function secondInput(axes, buttons = [], ms = 32) {
    await setPads([idlePad, { ...xbox, axes, buttons }]); await adv(ms);
    await setPads([idlePad, xbox]); await adv(32);
    return snap();
  }
  s = await secondInput([1, 0]);
  ok(s.pad.navFocus === 'btn-versus', '第一只手柄闲置时第二只摇杆可移动菜单焦点', s.pad.navFocus);
  await secondInput([-1, 0]);
  s = await secondInput([0, 0], [0]);
  ok(s.screen === 'setup' && s.setupKind === 'solo', '第二只手柄 A 打开单人赛前设置', s.screen);
  s = await secondInput([0, 0], [9]);
  ok(s.screen === 'playing' && s.mode === 'solo' && s.phase === 'kickoff', '第二只手柄 Start 开始单人比赛', s.screen);
  ok(s.pad.soloSlot === 1 && s.pad.menuLine.includes('支持 Windows 的 XBOX 360 手柄（单人 / P2）'),
    '单人标记跟随开赛手柄，不改变双人分工', s.pad.menuLine);
  await adv(1300);
  s = await snap();
  const taker = s.players[s.control];
  ok(s.phase === 'play' && taker.role === 'FW' && s.ball.owner === taker.i, '正常等待开球后由前锋带球', s.control);
  s = await secondInput([0, -1], [], 250);
  const movedY = s.players[taker.i].y;
  ok(s.pad.usePad.solo && movedY < taker.y - 30, '操作菜单的第二只手柄能在开球后移动前锋', [taker.y, movedY]);
  s = await secondInput([0, 0], [9]);
  ok(s.screen === 'pause' && s.pad.navFocus === 'btn-resume', '第二只手柄能暂停单人比赛', s.screen);
  await secondInput([0, 0], [0]);
  s = await secondInput([0, 1], [], 270);
  ok(s.screen === 'playing' && s.players[taker.i].y > movedY + 20, '第二只手柄 A 继续比赛后仍能用摇杆转向', s.players[taker.i].y);

  await secondInput([0, 0], [9]);
  await secondInput([1, 0]); await secondInput([1, 0]);
  s = await secondInput([1, 0]);
  ok(s.pad.navFocus === 'btn-pause-sound', '第二只手柄可从暂停进入声音设置', s.pad.navFocus);
  s = await secondInput([0, 0], [0]);
  ok(s.screen === 'sound' && s.pad.navFocus === 'sound-back', '声音设置默认选中返回按钮', s.screen);
  for (let i = 0; i < 3; i++) s = await secondInput([0, -1]);
  const level = () => ev('document.getElementById("sound-volume").valueAsNumber');
  const initial = await level();
  await secondInput([-1, 0]);
  ok(s.pad.navFocus === 'sound-volume' && await level() === initial - 5, '摇杆左移降低音量', s.pad.navFocus);
  await secondInput([1, 0]);
  s = await secondInput([0, 0], [1]);
  ok(s.screen === 'pause' && await level() === initial, '恢复音量后 B 回到暂停，比赛未继续', s.screen);
  await secondInput([1, 0]); await secondInput([1, 0]);
  s = await secondInput([0, 0], [0]);
  ok(s.screen === 'menu' && s.pad.slots.join() === '0,1', '单人结束后双人手柄分配顺序不变', s.pad.slots);
  for (let i = 0; i < 4 && !s.pad.navFocus.startsWith('btn-pen-'); i++) s = await secondInput([0, -1]);
  if (s.pad.navFocus === 'btn-pen-duel') s = await secondInput([-1, 0]);
  s = await secondInput([0, 0], [0]);
  ok(s.mode === 'penalty' && s.penalty.aiShooter, '第二只手柄进入单人守门挑战', s.pad.navFocus);
  s = await secondInput([0, 1], [], 180);
  ok(s.players[4].y > s.world.cy + 20, '第二只手柄摇杆可控制门将沿门线移动', s.players[4].y);
  s = await secondInput([0, -1], [0]);
  ok(s.players[4].diveState === 1 && s.players[4].diveDir === -1, '第二只手柄上推并按 A 可向上扑救', s.players[4]);
  await secondInput([0, 0], [9]);
  await ev('document.getElementById("btn-quit").click()');
  await setPads([]); await adv(32);
  await onePad(); await adv(32);

  // ====================================================================
  console.log('== G. 菜单导航：焦点移动 / A 确认 / B 返回 / Start 暂停 ==');
  async function menuTap(button) {
    await onePad([0, 0], [button]); await adv(32);
    await onePad([0, 0], []); await adv(32);
    return ev('window.__debug.padInfo().navFocus');
  }
  // 控件会随窗口、字体换行，用方向键找行首 / 行尾，不依赖坐标或固定列数。
  async function rowEdge(focus, button) {
    for (let i = 0; i < 16; i++) {
      const next = await menuTap(button);
      if (next === focus) break;
      focus = next;
    }
    return focus;
  }
  await ev('(function(){ const d = window.__debug; d.goMenu(); return 1; })()');
  await adv(32);
  s = await snap();
  ok(s.screen === 'menu' && s.pad.navFocus === 'btn-start', '主菜单默认焦点在「开始征程」', { screen: s.screen, focus: s.pad.navFocus });
  ok(await ev('document.getElementById("panel-menu").scrollHeight <= document.getElementById("panel-menu").clientHeight + 1'),
    '1280×720 手柄主菜单完整显示，无需滚动');
  // 十字键右移 → btn-versus
  await onePad([0, 0], [15]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.pad.navFocus === 'btn-versus', '十字键右把焦点移到「双人对战」', s.pad.navFocus);
  // 再右移 → btn-keys
  await onePad([0, 0], [15]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.pad.navFocus === 'btn-keys', '再右移到「按键设置」', s.pad.navFocus);
  // A 打开按键设置
  await onePad([0, 0], [0]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'keys' && s.pad.navFocus === 'btn-keys-back', 'A 打开按键设置，默认焦点在「完成并返回」', { screen: s.screen, focus: s.pad.navFocus });
  // 按键面板里摇杆移动焦点
  await onePad([0, -1], []);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.pad.navFocus !== 'btn-keys-back', '摇杆上下移动按键面板焦点', s.pad.navFocus);
  let focus = await rowEdge(s.pad.navFocus, 14);
  for (let i = 0; i < 5 && focus !== 'pad-deadzone'; i++) focus = await rowEdge(await menuTap(12), 14);
  focus = await menuTap(12);
  ok(focus === 'pad-p1', '方向键可到达 P1 设备选择框', focus);
  await onePad([0, 0], [0]); await adv(400);
  await onePad(); await adv(32);
  ok(await ev('document.getElementById("pad-p1").value === "0"'), '长按 A 只切换一次，固定当前手柄');
  await menuTap(0);
  focus = await menuTap(15);
  ok(focus === 'pad-p2', '方向键可到达 P2 设备选择框', focus);
  await menuTap(0); await menuTap(0);
  s = await snap();
  ok(s.pad.slots.every(i => i === null) && s.pad.navFocus === 'pad-p2', '两位玩家都切换到仅键鼠后仍可在设置页使用手柄');
  ok(await ev('document.getElementById("pad-map-note").textContent.includes("A 切换选项，B 返回")'),
    '两人均选仅键鼠后仍提示如何用当前手柄退出设置');
  await menuTap(0); await menuTap(14); await menuTap(0);
  s = await snap();
  ok(s.pad.cfg.p1 === 'auto' && s.pad.cfg.p2 === 'auto' && s.pad.slots[0] === 0, '用手柄重新开启自动分配', s.pad.cfg);
  focus = await rowEdge(await menuTap(13), 14);
  for (const id of ['pad-deadzone', 'pad-sens', 'pad-layout', 'pad-player', 'pad-rumble']) {
    ok(focus === id, '方向键可到达 ' + id, focus);
    if (focus !== id) break;
    await menuTap(0);
    focus = await menuTap(15);
    if (focus === id) focus = await rowEdge(await menuTap(13), 14);
  }
  const changed = (await snap()).pad.cfg;
  ok(changed.deadzone === 0.4 && changed.curve === 1 && changed.layout === 'b' && changed.player === 'p2' && !changed.rumble,
    '纯手柄 A 切换四项下拉设置和震动开关', changed);
  ok(await ev('JSON.parse(localStorage.getItem("lvq2_gamepad_v1")).player') === 'p2', '手柄分配写入存储');
  ok(focus === 'pad-reset', '方向键可到达恢复手柄默认', focus);
  if (focus === 'pad-reset') await menuTap(0);
  const restored = (await snap()).pad.cfg;
  ok(restored.deadzone === 0.28 && restored.curve === 1.25 && restored.layout === 'x' && restored.player === 'p1' && restored.rumble,
    '手柄 A 恢复所有手柄设置', restored);
  // B 关闭面板
  await onePad([0, 0], [1]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'menu', 'B 从按键设置返回主菜单', s.screen);
  // 焦点回到主菜单默认
  ok(s.pad.navFocus === 'btn-start', '返回后焦点复位到主按钮', s.pad.navFocus);
  // A 打开单人赛前设置，B 返回
  await onePad([0, 0], [0]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'setup' && s.setupKind === 'solo' && s.pad.navFocus === 'btn-setup-start', 'A 进入单人赛前设置', { screen: s.screen, kind: s.setupKind, focus: s.pad.navFocus });
  const lastSkill = s.skillList.length - 1;
  focus = await rowEdge(await menuTap(12), 15);
  ok(focus === 'skill-' + lastSkill, '从开始按钮向上进入技能网格，向右可达最后一项', focus);
  ok(await ev(`(function () {
    const el = document.querySelector('#skill-grid .pad-focus');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })()`), '技能网格自动滚动，焦点未被裁切遮挡');
  if (focus === 'skill-' + lastSkill) await menuTap(0);
  s = await snap();
  ok(s.skillSel[0] === lastSkill && s.screen === 'setup', '手柄 A 切换单人赛前携带技能', s.skillSel);
  await onePad([0, 0], [1]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'menu', 'B 从赛前设置返回主菜单', s.screen);
  // 进入设置后 Start 开始比赛（等同回车）
  await onePad([0, 0], [0]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  await onePad([0, 0], [9]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'playing' && s.mode === 'solo' && s.phase === 'kickoff', '赛前设置按 Start 开始比赛', { screen: s.screen, phase: s.phase });
  // Start 暂停 / 再按继续；B 也能继续
  await onePad([0, 0], [9]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'pause' && s.pad.navFocus === 'btn-resume', '比赛中按 Start 暂停，焦点在「继续比赛」', { screen: s.screen, focus: s.pad.navFocus });
  await onePad([0, 0], [1]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'playing', '暂停时按 B 继续比赛', s.screen);
  // 暂停菜单焦点右移到重开并用 A 触发
  await onePad([0, 0], [9]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  await onePad([0, 0], [15]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'pause' && s.pad.navFocus === 'btn-restart', '暂停菜单右移到「重开本场」', { focus: s.pad.navFocus });
  await onePad([0, 0], [0]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'playing' && s.phase === 'kickoff' && s.timeLeft > 60, 'A 触发重开本场（回到开球阶段）', { screen: s.screen, phase: s.phase, time: s.timeLeft });
  // 录制键位时手柄按键不写入键盘映射，B 取消录制
  await ev('window.__debug.goMenu(); 1');
  await adv(32);
  await ev('document.getElementById("btn-keys").click(); 1');
  await adv(32);
  const keyCodeBefore = (await snap()).keys.solo.pass;
  await ev('document.querySelector("#keymap .key-btn[data-group=\\"solo\\"][data-action=\\"pass\\"]").click(); 1');
  await adv(32);
  await onePad([0, 0], [0]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  const captureMsg = await ev('document.getElementById("keys-msg").textContent');
  ok(captureMsg.indexOf('录制中') >= 0, '录制键位时按手柄 A 提示改用键盘 / 鼠标', captureMsg);
  ok((await snap()).keys.solo.pass === keyCodeBefore, '手柄按键不会改坏键盘映射', (await snap()).keys.solo.pass);
  await onePad([0, 0], [1]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  const capMsg2 = await ev('document.getElementById("keys-msg").textContent');
  ok(capMsg2.indexOf('已取消') >= 0, '录制中按 B 取消录制', capMsg2);
  await ev('window.__debug.goMenu(); 1');
  await adv(32);

  // ====================================================================
  console.log('== H. 按键提示切换（DOM / HUD）与设置持久化 ==');
  // 手柄模式 DOM 提示
  await startSolo('wall', 500, 460);
  await onePad([1, 0], []);
  await adv(32);
  let domInfo = await ev(`(function(){
    const kb = document.querySelector('#btn-start .kb-only'), pd = document.querySelector('#btn-start .pad-only');
    const cardKb = document.getElementById('card-solo-keys'), cardPd = document.getElementById('card-solo-pad');
    return {
      body: document.body.classList.contains('pad-mode'),
      kbDisplay: getComputedStyle(kb).display, pdDisplay: getComputedStyle(pd).display,
      cardKbDisplay: getComputedStyle(cardKb).display, cardPdDisplay: getComputedStyle(cardPd).display,
      cardKbText: cardKb.textContent, cardPdText: cardPd.textContent,
      padGroup: !!document.getElementById('pad-group'), padStatus: document.getElementById('pad-status').textContent,
    };
  })()`);
  ok(domInfo.body === true && domInfo.kbDisplay === 'none' && domInfo.pdDisplay !== 'none', '手柄模式隐藏键盘 Enter 提示、显示手柄 A 提示', domInfo);
  ok(domInfo.cardKbDisplay === 'none' && domInfo.cardPdDisplay !== 'none' && domInfo.cardPdText.indexOf('左摇杆') >= 0, '主菜单卡片切换为手柄操作说明', domInfo);
  ok(domInfo.padGroup === true && domInfo.padStatus.indexOf('已连接') >= 0, '按键面板含手柄设置区块与连接状态', domInfo.padStatus);
  // 按键盘 → 切回键盘提示
  await onePad([0, 0], []);
  await keyDown('KeyW'); await adv(48); await keyUp('KeyW'); await adv(32);
  s = await snap();
  domInfo = await ev(`(function(){
    const kb = document.querySelector('#btn-start .kb-only'), pd = document.querySelector('#btn-start .pad-only');
    return { body: document.body.classList.contains('pad-mode'), kbDisplay: getComputedStyle(kb).display, pdDisplay: getComputedStyle(pd).display };
  })()`);
  ok(s.pad.mode === 'keyboard' && s.pad.bodyPadMode === false && domInfo.body === false, '按键盘后切回键盘提示模式', { mode: s.pad.mode, body: domInfo.body });
  ok(domInfo.kbDisplay !== 'none' && domInfo.pdDisplay === 'none', '键盘模式恢复键盘键位提示、隐藏手柄提示', domInfo);
  ok(s.pad.hints.solo.indexOf('WASD') >= 0 && s.pad.usePad.solo === false, 'HUD 提示回到键盘键位', s.pad.hints.solo);
  // 键盘游戏操作仍然正常（与手柄共存）
  await startSolo('wall', 500, 460);
  await onePad([0, 0], []);
  await keyDown('KeyD'); await adv(300); await keyUp('KeyD'); await adv(32);
  s = await snap();
  ok(s.players[0].x > 540, '手柄已连接时键盘移动照常生效', s.players[0].x);
  await onePad([0, 0], [9]); // 手柄按 Start 暂停，再按键盘 Enter 恢复?
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'pause', '手柄 Start 暂停正常', s.screen);
  await onePad([0, 0], [9]);
  await adv(32);
  await onePad([0, 0], []);
  await adv(32);
  s = await snap();
  ok(s.screen === 'playing', '手柄 Start 继续正常', s.screen);
  // 设置项 UI 修改 → 配置生效并写入存储
  await ev('window.__debug.goMenu(); 1');
  await adv(32);
  await ev('document.getElementById("btn-keys").click(); 1');
  await adv(32);
  const cfgUi = await ev(`(function(){
    const dz = document.getElementById('pad-deadzone'), se = document.getElementById('pad-sens'), la = document.getElementById('pad-layout'), ru = document.getElementById('pad-rumble');
    dz.value = '0.4'; dz.dispatchEvent(new Event('change'));
    se.value = '1'; se.dispatchEvent(new Event('change'));
    la.value = 'b'; la.dispatchEvent(new Event('change'));
    ru.checked = false; ru.dispatchEvent(new Event('change'));
    let saved = null; try { saved = JSON.parse(localStorage.getItem('lvq2_gamepad_v1')); } catch (e) {}
    return { cfg: window.__debug.padInfo().cfg, saved: saved };
  })()`);
  ok(cfgUi.cfg.deadzone === 0.4 && cfgUi.cfg.curve === 1 && cfgUi.cfg.layout === 'b' && cfgUi.cfg.rumble === false, '手柄设置下拉框修改即时生效', cfgUi.cfg);
  ok(cfgUi.saved && cfgUi.saved.deadzone === 0.4 && cfgUi.saved.layout === 'b' && cfgUi.saved.rumble === false, '手柄配置写入 localStorage', cfgUi.saved);
  // 恢复默认按钮
  await ev('document.getElementById("pad-reset").click(); 1');
  s = await snap();
  ok(s.pad.cfg.deadzone === 0.28 && s.pad.cfg.curve === 1.25 && s.pad.cfg.layout === 'x' && s.pad.cfg.rumble === true, '「恢复手柄默认」还原默认配置', s.pad.cfg);
  // 刷新页面后配置保持
  await ev('window.__debug.padSetConfig({ deadzone: 0.4, curve: 1.6, layout: "b", player: "p2", rumble: false })');
  await reload();
  await ev('try{localStorage.setItem("__pad_keep", "1");}catch(e){} 1');
  s = await snap();
  ok(s.pad.cfg.deadzone === 0.4 && s.pad.cfg.curve === 1.6 && s.pad.cfg.layout === 'b' && s.pad.cfg.player === 'p2' && s.pad.cfg.rumble === false, '刷新后手柄配置仍生效', s.pad.cfg);
  await ev('window.__debug.padResetConfig()');
  s = await snap();
  ok(s.pad.cfg.deadzone === 0.28 && s.pad.cfg.layout === 'x' && s.pad.cfg.rumble === true, '恢复默认后配置复位', s.pad.cfg);

  // ====================================================================
  console.log('== H2. 设备筛选、手动分配、掉线和重连 ==');
  async function choosePad(player, value) {
    await ev(`(function () {
      const select = document.getElementById("pad-${player}");
      const option = Array.from(select.options).find(o => o.value === "${value}" && !o.disabled);
      if (select.disabled || !option) throw new Error("不可选的手柄选项 ${player} / ${value}");
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await adv(32);
    return snap();
  }
  const audio = { index: 0, id: 'USB Audio Controller (STANDARD GAMEPAD Vendor: 1234 Product: 5678)', buttons: [0, 9] };
  const noButtons = { index: 1, id: 'USB Sensor', axes: [1, 0], buttonCount: 0, mapping: '' };
  const unknown = { index: 2, id: 'Generic USB Device', axes: [0, 0], buttonCount: 4, mapping: '' };
  const legacy = { index: 0, id: 'USB Gamepad', mapping: '', axes: [0, 0], buttonCount: 8 };
  await checkPads([legacy]);
  s = await checkPads([legacy, xbox]);
  ok(s.pad.slots.join() === '1,0' && s.pad.soloSlot === 0, '尚未操作菜单时，标准映射优先于先接入的非标准手柄', s.pad.slots);
  s = await checkPads([audio, noButtons, unknown]);
  ok(s.screen === 'menu' && s.pad.slots.every(i => i === null), '音频设备、无按键设备及未知设备不会抢占自动槽位或触发确认', s.pad.slots);
  await ev('document.getElementById("btn-keys").click()'); await adv(32);
  ok(await ev(`['pad-p1','pad-p2'].every(id => {
    const el = document.getElementById(id), values = Array.from(el.options, o => o.value);
    return el.value === 'auto' && values.includes('none') && values.includes('2') && !values.includes('0') && !values.includes('1');
  })`), '两人均可选自动、仅键鼠和非标准设备，过滤带标准映射后缀的音频接口和无按键设备');
  s = await checkPads([audio, noButtons, { ...unknown, axes: [-1, 0] }]);
  ok(s.pad.slots.every(i => i === null) && await ev('document.getElementById("pad-identify").textContent.includes("#3")'),
    '拨动待确认设备可在设置中辨认编号，不会自动分配');
  await checkPads([audio, noButtons, unknown]);
  s = await choosePad('p1', 2);
  ok(s.pad.slots.join() === '2,' && await ev('document.getElementById("pad-player").disabled'),
    '未知非标准手柄允许手动指定，自动优先顺序暂不可用', s.pad.slots);
  await ev('document.getElementById("pad-reset").click()');
  const xb = { index: 0, id: PAD0 }, spare = { index: 1, id: '8BitDo Gamepad' }, ps = { index: 3, id: PAD1 };
  await checkPads([xb, ps]);
  await choosePad('p1', 0); await choosePad('p2', 3);
  await checkPads([{ ...xb, buttons: [3] }, ps]);
  await checkPads([xb, ps]);
  const unassigned = await choosePad('p1', 'none');
  s = await checkPads([{ ...xb, buttons: [12] }, ps]);
  ok(s.pad.slots.join() === ',3' && s.pad.navFocus !== unassigned.pad.navFocus && s.pad.labels.confirm === 'A' &&
    await ev(`document.getElementById('pad-map-note').textContent.includes('A 切换选项，B 返回') &&
      document.querySelector('kbd[data-pad="back"]').textContent === 'B' &&
      document.getElementById('pad-layout').selectedOptions[0].textContent.includes('X 射门')`),
    'Xbox 切到仅键鼠后仍能导航，设置页继续显示 Xbox 提示和布局', s.pad);
  await checkPads([xb, ps]);
  s = await checkPads([xb, { ...ps, buttons: [13] }]);
  ok(s.pad.slots.join() === ',3' && s.pad.labels.confirm === '×' &&
    await ev(`document.getElementById('pad-map-note').textContent.includes('× 切换选项，○ 返回') &&
      document.querySelector('kbd[data-pad="back"]').textContent === '○' &&
      document.getElementById('pad-layout').selectedOptions[0].textContent.includes('□ 射门')`),
    '已分配的 PlayStation 接手导航时同步切换提示和布局', s.pad);
  await checkPads([xb, ps]);
  await ev('document.getElementById("pad-reset").click()');
  await checkPads([xb, spare, ps]);
  await choosePad('p2', 0);
  s = await choosePad('p1', 3);
  ok(await ev(`(function () {
    const panel = document.getElementById("panel-keys");
    return panel.scrollHeight <= panel.clientHeight + 1 && panel.scrollWidth <= panel.clientWidth + 1;
  })()`), '1280×720 三只手柄接入时设置面板完整显示');
  ok(s.pad.slots.join() === '3,0', '可手动选第三只手柄给 P1、第一只给 P2', s.pad.slots);
  s = await choosePad('p2', 3);
  ok(s.pad.slots.join() === '0,3' && await ev('document.getElementById("pad-p1").value === "0"'),
    '选择另一人已绑定的手柄会互换，控件与实际槽位同步', s.pad.slots);
  await choosePad('p1', 3);
  await ev('document.getElementById("btn-keys-back").click()'); await adv(32);
  await checkPads([{ ...xb, buttons: [9] }, spare, ps]);
  await checkPads([xb, spare, ps]);
  s = await checkPads([{ ...xb, buttons: [9] }, spare, ps]);
  ok(s.screen === 'playing' && s.mode === 'solo' && s.pad.soloSlot === 0 && s.pad.slots[0] === 3,
    'P2 用 Start 开赛不会改写指定的单人 / P1 手柄', [s.screen, s.pad.soloSlot, s.pad.slots]);
  await checkPads([xb, spare, ps]);
  await startSolo('wall', 500, 460);
  s = await checkPads([{ ...xb, axes: [-1, 0] }, { ...spare, buttons: [9] }, { ...ps, axes: [1, 0] }], 300);
  ok(s.screen === 'playing' && s.players[0].x > 540, '单人只接受指定 P1 的移动，备用手柄不能暂停', s.players[0].x);
  await checkPads([xb, spare, ps]);
  await ev(`(function () {
    const d = window.__debug;
    d.startVersus(); d.skipKickoff(); d.clearTemp(); d.setBall(1280, 700);
    d.setControl(0, 480, 450); d.setControl2(0, 1000, 450);
    for (let i = 0; i < 10; i++) d.setStatus(i, "stunT", i === 0 || i === 5 ? 0 : 99);
    window.__rumbleCalls = []; d.padRumble(0); d.padRumble(1);
  })()`);
  ok(await ev('window.__rumbleCalls.map(c => c.index).join() === "3,0"'), 'P1、P2 的震动跟随手动指定的设备');
  s = await checkPads([{ ...xb, axes: [-1, 0] }, { ...spare, buttons: [9] }, { ...ps, axes: [1, 0] }], 300);
  ok(s.screen === 'playing' && s.players[0].x > 520 && s.players[5].x < 960, '双人各自控制指定球员，备用手柄不能暂停', [s.players[0].x, s.players[5].x]);
  await checkPads([xb, spare, ps]);
  await ev('window.__debug.giveTo(0)');
  s = await checkPads([xb, spare, { ...ps, buttons: [2] }], 140);
  ok(s.charging && s.charge > 0, '指定的 P1 能独立蓄力');
  s = await checkPads([xb, spare]);
  ok(!s.charging && s.ball.owner === 0 && s.pad.slots.join() === ',0', '指定的 P1 断线时取消蓄力，备用设备不顶替');
  s = await checkPads([xb, spare, { ...ps, buttons: [2, 9] }], 120);
  ok(!s.charging && s.screen === 'playing' && s.pad.slots.join() === '3,0', '重连指定手柄时忽略已按住的射门和暂停');
  await checkPads([xb, spare, ps]);
  await ev('window.__debug.startPenalty("duel")');
  s = await checkPads([{ ...xb, axes: [0, -1], buttons: [0] }, spare, ps], 48);
  ok(!s.penalty.running && s.players[9].diveDir === -1 && s.players[9].diveState === 1, '双人点球按指定 P2 手柄方向扑救');
  await ev('window.__debug.goMenu()');
  s = await checkPads([xb, spare, { index: 3, id: 'Replacement Controller' }]);
  ok(s.pad.slots[0] === null && s.pad.slots[1] === 0 && await ev(`(function () {
    const current = document.getElementById('pad-p1').selectedOptions[0];
    return current.disabled && current.textContent.includes('离线');
  })()`), '新设备复用原编号时不能顶替离线的 P1，P2 保持分工', s.pad.slots);
  await reload();
  s = await checkPads([{ ...ps, index: 0 }, spare, { ...xb, index: 2 }]);
  ok(s.pad.slots.join() === '0,2' && await ev('document.getElementById("pad-p1").value === "0" && document.getElementById("pad-p2").value === "2"'),
    '刷新后两只不同型号手柄换了编号，仍能按设备恢复分配', s.pad.slots);
  await ev('document.getElementById("btn-keys").click()'); await adv(32);
  await ev('document.getElementById("pad-reset").click()');
  const twin = { index: 1, id: PAD0 };
  await checkPads([xb, twin]);
  ok(await ev(`(function () {
    const opts = Array.from(document.getElementById("pad-p1").options).filter(o => ['0', '1'].includes(o.value));
    return opts.length === 2 && opts[0].textContent !== opts[1].textContent;
  })()`), '相同型号手柄在下拉框里可以区分');
  await choosePad('p1', 0); await choosePad('p2', 1);
  s = await checkPads([twin]);
  ok(s.pad.slots[0] === null && s.pad.slots[1] === 1, '两只同名手柄拔掉 P1 后，仍在线的 P2 不会被调走', s.pad.slots);
  await reload();
  s = await checkPads([twin]);
  ok(s.pad.slots.join() === ',1', '刷新后不把唯一在线的同名 P2 误认成 P1', s.pad.slots);
  await ev('document.getElementById("btn-keys").click()'); await adv(32);
  await checkPads([xb, twin]);
  s = await choosePad('p1', 'none');
  ok(s.pad.slots[0] === null && s.pad.slots[1] === 1, 'P1 仅键鼠时空位不会被自动填入', s.pad.slots);
  s = await choosePad('p2', 'none');
  ok(s.pad.slots.every(i => i === null), '双人均可关闭手柄分配', s.pad.slots);
  await ev('document.getElementById("pad-reset").click()'); await adv(32);
  s = await snap();
  ok(s.pad.slots.join() === '0,1' && await ev(`['pad-p1','pad-p2'].every(id => document.getElementById(id).value === 'auto') &&
    !document.getElementById('pad-player').disabled`), '恢复手柄默认后重新自动分配并启用自动优先顺序', s.pad.slots);
  await ev('document.getElementById("btn-keys-back").click()');
  await setPads([]); await adv(32);

  // ====================================================================
  console.log('== I. 原有输入回归（键盘 / 鼠标改键、暂停键）==');
  // 键盘 Enter 主菜单流程仍可用
  await ev('window.__setManual(true); 1');
  await ev('document.getElementById("btn-start").click(); 1');
  await adv(32);
  s = await snap();
  ok(s.screen === 'setup', '点击「开始征程」进入赛前设置不受手柄改动影响', s.screen);
  await ev('document.getElementById("btn-setup-back").click(); 1');
  await adv(32);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 });
  await adv(32);
  s = await snap();
  ok(s.screen === 'setup', '键盘 Enter 仍从主菜单进入赛前设置', s.screen);

  // ====================================================================
  console.log('\n===== 结果：通过 ' + pass + ' / 失败 ' + fail + ' =====');
  const ex = [];
  for (const e of cdp.events) {
    if (e.method === 'Runtime.exceptionThrown') ex.push(JSON.stringify(e.params.exceptionDetails).slice(0, 300));
    if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') ex.push(JSON.stringify(e.params.args).slice(0, 300));
  }
  ok(ex.length === 0, '运行期间无脚本异常 / console error', ex.slice(0, 5));
  if (failures.length) { console.log('失败明细：\n' + failures.map(function (f) { return ' - ' + f; }).join('\n')); }
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  cdp.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); cdp && cdp.close(); process.exit(2); });
