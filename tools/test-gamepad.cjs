'use strict';
// v3.2 手柄（Gamepad API）适配自动化测试（Edge headless + CDP）
// 覆盖：连接 / 断开检测、槽位分配（单人 / P1 / P2）、摇杆死区与灵敏度曲线 / 模拟量、
// 十字键、A / X / B / Y / Start 映射、B/X 射门布局切换、双人第二只手柄、
// 菜单空间导航（焦点移动 / A 确认 / B 返回 / Start 暂停）、按键提示随设备切换、
// 键盘 / 鼠标兼容、设置项持久化、震动回调、无脚本异常
const { connect, waitFor } = require('./cdp.cjs');

const URL = 'http://127.0.0.1:8765/index.html?t=' + Date.now();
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
// pads: [{ index, id, axes: [x,y], buttons: [0,2,...] }]（未列出的手柄视为断开）
async function setPads(pads) {
  await ev(`(function(){
    const arr = ${JSON.stringify(pads)}.map(function(o){
      const btns = [];
      const on = o.buttons || [];
      for (let i = 0; i < 17; i++) { const p = on.indexOf(i) >= 0; btns.push({ pressed: p, value: p ? 1 : 0 }); }
      return {
        index: o.index, id: o.id || ('Test Pad #' + o.index + ' (STANDARD GAMEPAD)'), connected: o.connected !== false,
        mapping: 'standard', axes: (o.axes || [0, 0, 0, 0]).slice(), buttons: btns,
        vibrationActuator: { playEffect: function (t, p) { (window.__rumbleCalls = window.__rumbleCalls || []).push({ type: t, p: p }); return Promise.resolve(); } },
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
async function connectEvent() { await ev('window.dispatchEvent(new Event("gamepadconnected")); 1'); }
async function disconnectEvent() { await ev('window.dispatchEvent(new Event("gamepaddisconnected")); 1'); }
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
  cdp = await connect(9222);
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
  await connectEvent();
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
  await setPads([]);
  await disconnectEvent();
  await adv(32);
  s = await snap();
  ok(s.pad.connected.length === 0 && s.pad.slots[0] === null && s.pad.slots[1] === null, '断开后清空连接与槽位', { conn: s.pad.connected, slots: s.pad.slots });
  ok(s.pad.statusText.indexOf('未连接') >= 0, '断开后状态栏回到未连接', s.pad.statusText);
  ok(s.pad.navFocus === '', '断开后清除面板焦点', s.pad.navFocus);

  // ====================================================================
  console.log('== C. 死区 / 灵敏度 / 摇杆速度 ==');
  await ev('window.dispatchEvent(new Event("gamepadconnected")); 1');
  await onePad([0, 0], []);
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
  await ev('window.dispatchEvent(new Event("gamepadconnected")); 1');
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
  // 单人模式只认第一只手柄
  await startSolo('wall', 500, 460);
  await adv(32);
  await setPads([{ index: 0, id: PAD0, axes: [0, 0], buttons: [] }, { index: 1, id: PAD1, axes: [1, 0], buttons: [] }]);
  await adv(300);
  s = await snap();
  ok(Math.abs(s.players[0].x - 500) <= 2, '单人模式第二只手柄不控制球员', s.players[0].x);
  await setPads([{ index: 0, id: PAD0 }, { index: 1, id: PAD1 }]);
  await adv(32);

  // ====================================================================
  console.log('== G. 菜单导航：焦点移动 / A 确认 / B 返回 / Start 暂停 ==');
  await ev('(function(){ const d = window.__debug; d.goMenu(); return 1; })()');
  await adv(32);
  s = await snap();
  ok(s.screen === 'menu' && s.pad.navFocus === 'btn-start', '主菜单默认焦点在「开始征程」', { screen: s.screen, focus: s.pad.navFocus });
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
  await ev('window.__debug.padSetConfig({ deadzone: 0.4, curve: 1.6, layout: "b", rumble: false })');
  await reload();
  await ev('try{localStorage.setItem("__pad_keep", "1");}catch(e){} 1');
  s = await snap();
  ok(s.pad.cfg.deadzone === 0.4 && s.pad.cfg.curve === 1.6 && s.pad.cfg.layout === 'b' && s.pad.cfg.rumble === false, '刷新后手柄配置仍生效', s.pad.cfg);
  await ev('window.__debug.padResetConfig()');
  s = await snap();
  ok(s.pad.cfg.deadzone === 0.28 && s.pad.cfg.layout === 'x' && s.pad.cfg.rumble === true, '恢复默认后配置复位', s.pad.cfg);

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
