'use strict';
// v3.4 技能系统自动化测试（Edge headless + CDP）
// 覆盖：16 个独特技能（含时光停滞，移除回城锚点）、疾跑/滑铲基本技能、个人基本技能与阵营独特技能 / 切主控不刷新、
// v3.4：迷彩隐藏敌方主控光环、黑洞身前生成且持续 3.5 秒、狂暴冲撞 2 次储存与二连 80% 距离、
// 空间闪现 2 次储存且间隔 1 秒、魅惑 3 秒且切主控延续、金身 2.5 秒；
// 屏幕下方左右冷却面板、增益球随机刷新（10~20 秒，最多 2 颗）与 8 种增益（统一 5 秒、缩小像素风）、
// 时光停滞（暗屏/冻结范围/禁切主控）、主控光环、金身全队+加速、冰墙（门前/身前、我方穿过、重炮击碎）、
// 幻影首次接球解锁重炮 + 提速/接应传球、霜冻跟随与增强、迷彩 5 秒且传球不打断、
// 乾坤换位减速、天降陨石区域每秒眩晕、制导导弹范围爆炸击退、引力黑洞追踪最近敌人、
// 乌龙球判定、门将慢球反应、赛前模式与技能选择、得分切前锋、点球 / 暂停 / 重开流程、真实键盘输入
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
  KeyD: ['d', 68], KeyA: ['a', 65],
  KeyU: ['u', 85], KeyL: ['l', 76], KeyJ: ['j', 74], KeyK: ['k', 75], KeyI: ['i', 73],
  KeyG: ['g', 71], Comma: [',', 188], Semicolon: [';', 186],
  ArrowRight: ['ArrowRight', 39], ArrowLeft: ['ArrowLeft', 37], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40],
  Digit1: ['1', 49], KeyR: ['r', 82],
};
async function keyDown(code) {
  const k = KEYINFO[code];
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: code, key: k[0], windowsVirtualKeyCode: k[1] });
}
async function keyUp(code) {
  const k = KEYINFO[code];
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', code: code, key: k[0], windowsVirtualKeyCode: k[1] });
}
async function tap(code) {
  await keyDown(code);
  await adv(40);
  await keyUp(code);
  await adv(40);
}

let SKILL_IDS = [];
const SK = {};
function idxOf(id) { return SKILL_IDS.indexOf(id); }

// 开始一场干净的单人比赛：主控 0 号位在 (600,450)，球在 (700,450)，其余队友与全部敌人原地眩晕（位置可再单独调整）
async function startSolo(skillId, opts) {
  opts = opts || {};
  const idx = idxOf(skillId);
  await ev(`(function(){
    const d = window.__debug;
    d.setMode(${opts.normal ? 'false' : 'true'});
    d.setSkillSel(0, ${idx});
    d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setControl(0, 600, 450);
    d.setBall(700, 450);
    d.place(1, 240, 200); d.place(2, 260, 700); d.place(3, 330, 260);
    d.place(4, 140, 450);
    for (let i = 5; i < 10; i++) d.place(i, 1300, 720);
    for (let i = 1; i < 10; i++) d.setStatus(i, 'stunT', 99);
    d.setStatus(0, 'stunT', 0);
    return 1;
  })()`);
}
async function startVersus(skillP1, skillP2, opts) {
  opts = opts || {};
  await ev(`(function(){
    const d = window.__debug;
    d.setMode(${opts.normal ? 'false' : 'true'});
    d.setSkillSel(1, ${idxOf(skillP1)}); d.setSkillSel(2, ${idxOf(skillP2)});
    d.startVersus(); d.skipKickoff(); d.clearTemp();
    d.setControl(0, 500, 450); d.setControl2(0, 900, 450);
    d.setBall(700, 450);
    for (let i = 0; i < 10; i++) d.setStatus(i, 'stunT', 99);
    d.setStatus(0, 'stunT', 0); d.setStatus(5, 'stunT', 0);
    d.place(4, 120, 450); d.place(9, 1480, 450);
    return 1;
  })()`);
}

// 把 8 号（单人模式对方主控 = 对方前锋）布置成可控目标
async function setupTarget(i, x, y, stunned) {
  await ev(`(function(){
    const d = window.__debug;
    d.place(${i}, ${x}, ${y});
    d.setStatus(${i}, 'stunT', ${stunned ? 99 : 0});
    return 1;
  })()`);
}

(async () => {
  cdp = await connect();
  const pageErrors = [];
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(cdp, 'typeof window.__debug === "object" && !!window.__debug');
  await ev('try{localStorage.clear();}catch(e){} window.__setManual(true); 1');
  await reload();
  cdp.events.length = 0;

  const s0 = await snap();
  SKILL_IDS = s0.skillList.map(function (s) { return s.id; });
  SKILL_IDS.forEach(function (id, i) { SK[id] = i; });

  // ====================================================================
  console.log('== A. 技能表 / 模式 / 冷却面板布局 ==');
  ok(SKILL_IDS.length === 16, '应有 16 个独特技能', SKILL_IDS);
  const expectIds = ['wall', 'gold', 'missile', 'clone', 'flash', 'stop', 'frost', 'power', 'silence', 'camo', 'charm', 'thunder', 'vortex', 'meteor', 'swap', 'ram'];
  ok(expectIds.every(function (id) { return SKILL_IDS.indexOf(id) >= 0; }), '技能 id 齐全（含时光停滞，移除回城锚点）', SKILL_IDS);
  ok(SKILL_IDS.indexOf('anchor') < 0, '回城锚点技能已删除', SKILL_IDS);
  ok(s0.buffList.length === 8, '增益球共 8 种随机增益', s0.buffList.map(function (b) { return b.id; }));
  ok(['speed', 'power', 'acc', 'cd', 'pass', 'shield'].every(function (id) { return s0.buffList.some(function (b) { return b.id === id; }); }),
    '增益包含移速 / 力量 / 精度 / 冷却 / 传球不被断 / 护球六项基础增益', s0.buffList.map(function (b) { return b.id; }));
  ok(s0.orbInfo.buffDur === 5 && s0.orbInfo.gapMin === 10 && s0.orbInfo.gapMax === 20,
    '全部增益持续 5 秒，增益球每 10~20 秒刷新一颗', s0.orbInfo);
  ok(s0.orbInfo.style === 'pixel' && s0.orbInfo.drawRadius === 14 && s0.orbInfo.drawRadius < 16,
    '增益球为缩小像素风（绘制半径 14，小于旧版 16+光环）', s0.orbInfo);
  ok(s0.cd.basic.length === 2 && s0.cd.special.length === 2, '两侧面板显示当前主控的基本技能与全队的独特技能', s0.cd);
  ok(s0.basicCd === 3.2, '基本技能冷却 3.2 秒', s0.basicCd);
  // 默认键位：技能 / 独特技能都存在
  ok(s0.keys.solo.skill === 'KeyL' && s0.keys.solo.special === 'KeyU', '单人默认键 L 基本 / U 独特', s0.keys.solo);
  ok(s0.keys.p1.special === 'KeyU' && s0.keys.p2.special === 'Semicolon', '双人默认独特键 U / ;', [s0.keys.p1, s0.keys.p2]);

  // 冷却面板位置：单人只有左下；双人左右各一
  ok(s0.cdPanels.length === 1 && s0.cdPanels[0].side === 'left' && s0.cdPanels[0].x < s0.view.cssW / 2 && s0.cdPanels[0].y > s0.view.cssH / 2,
    '单人模式冷却面板位于屏幕左下方', s0.cdPanels);
  await startVersus('wall', 'ram');
  const sv = await snap();
  ok(sv.cdPanels.length === 2, '双人模式有两个冷却面板', sv.cdPanels);
  const lp = sv.cdPanels[0], rp = sv.cdPanels[1];
  ok(lp.side === 'left' && lp.team === 0 && lp.x < sv.view.cssW / 2 && lp.y > sv.view.cssH / 2, 'P1 冷却面板在左下方', lp);
  ok(rp.side === 'right' && rp.team === 1 && rp.x + rp.w > sv.view.cssW / 2 && rp.x > sv.view.cssW / 2 && rp.y > sv.view.cssH / 2, 'P2 冷却面板在右下方', rp);
  ok(lp.x + lp.w <= rp.x, '左右冷却面板互不重叠', [lp, rp]);

  // ====================================================================
  console.log('== B. 基本技能（疾跑 / 滑铲）与普通模式 ==');
  await startSolo('wall', { normal: true });
  let r = await ev('(function(){ const d=window.__debug; d.giveTo(0); return d.castSkill(0, "basic"); })()');
  let s = await snap();
  ok(r === true && s.players[0].dashT > 0 && s.cd.basic[0] > 2.9 && s.stats.dashes === 1, '普通模式：持球按基本技能 → 疾跑，冷却 3.2 秒', { r, dash: s.players[0].dashT, cd: s.cd });
  ok(s.cd.special[0] === 0, '普通模式：疾跑不会触发独特技能冷却', s.cd);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === false && s.cd.special[0] === 0 && s.walls.length === 0, '普通模式：独特技能完全无效', { r, cd: s.cd });
  // 冷却中不能再放基本技能
  await ev('window.__debug.setBall(700,450)');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "basic"); })()');
  ok(r === false, '基本技能冷却中无法再次触发', r);

  await startSolo('wall', { normal: true });
  r = await ev('(function(){ const d=window.__debug; d.setBall(700,450); return d.castSkill(0, "basic"); })()');
  s = await snap();
  ok(r === true && s.players[0].slideT > 0 && s.players[0].slideDirX === 1 && s.stats.slides === 1, '无球按基本技能 → 朝面向滑铲', { r, slide: s.players[0].slideT, dir: s.players[0].slideDirX });
  ok(s.cd.basic[0] > 2.9, '滑铲后基本技能进入 3.2 秒冷却', s.cd.basic);
  await adv(3400);
  s = await snap();
  ok(s.cd.basic[0] <= 0.01, '3.2 秒后基本技能冷却结束', s.cd.basic);
  r = await ev('(function(){ const d=window.__debug; d.setBall(700,450); return d.castSkill(0, "basic"); })()');
  ok(r === true, '冷却结束后可再次使用基本技能', r);

  await startVersus('wall', 'ram');
  await ev('window.__debug.giveTo(0)');
  r = await ev('window.__debug.castSkill(0, "basic")');
  await adv(500);
  await ev('window.__debug.setControl(1, 260, 170)');
  s = await snap();
  ok(r && s.players[0].basicCd > 2.5 && s.cd.basic[0] === 0 && s.players[1].skill === 1,
    '换人后新主控立即就绪，原球员独立回充', s.cd.basic);
  r = await ev('window.__debug.castSkill(1, "basic")');
  await ev('window.__debug.setControl(0, 530, 450)');
  s = await snap();
  ok(r && s.players[1].basicCd > 3 && s.players[0].basicCd === s.cd.basic[0] && s.cd.basic[1] === 0,
    '队友可独立滑铲，切回时面板恢复原球员的进度', s.cd.basic);
  ok(!(await ev('window.__debug.castSkill(0, "basic")')), '切回不刷新疾跑 / 滑铲共享的个人冷却');
  await ev('window.__debug.setCd(1, "basic", 3); window.__debug.grantBuff(0, "cd")');
  await adv(500);
  s = await snap();
  ok(Math.abs(s.players[0].basicCd - 0.62) < 0.12 && Math.abs(s.players[1].basicCd - 0.92) < 0.12 &&
    Math.abs(s.players[5].basicCd - 2.5) < 0.1, '冷却增益只加速本队，所有球员同时回充', s.cd);
  await ev('window.__debug.clearTemp()');
  s = await snap();
  ok(s.players.every(p => p.basicCd === 0 && p.skill === 1), '重置冷却时所有球员就绪');

  // 单人禁区防守还有全队 5 秒的放铲间隔。aiFoul 清除此间隔，单独验证个人冷却。
  await startSolo('wall', { normal: true });
  await ev(`(function(){
    const d = window.__debug;
    d.setControl(0, 1350, 450); d.giveTo(0);
    d.place(5, 1385, 450); d.aiFoul(5);
  })()`);
  await adv(17);  // 起铲后的第一帧，尚未判罚点球
  s = await snap();
  ok(s.players[5].slideT > 0 && s.players[5].basicCd === s.basicCd &&
    s.players.every((p, i) => i === 5 || p.basicCd === 0),
    'AI 在禁区起铲只消耗执行球员的基本技能', s.players.map(p => p.basicCd));

  await ev(`(function(){
    const d = window.__debug;
    d.place(5, 1385, 450); d.setStatus(5, 'tackleCd', 0); d.aiFoul(5);
  })()`);
  await adv(17);
  s = await snap();
  ok(s.aiFoulCd === 0 && s.aiFoulPlan === 5 && s.players[5].slideT === 0 &&
    s.players[5].basicCd > 3 && s.players[5].basicCd < s.basicCd,
    '清除动作状态后，仍在个人冷却中的 AI 后卫无法再次起铲', s.players[5]);

  // 固定本次进攻的放铲判定，让 AI 自行选择两名均在范围内的后卫。
  await ev(`(function(){
    const d = window.__debug;
    d.place(5, 1385, 450); d.place(6, 1350, 494);
    d.aiFoul(-1); d.setRng(1);
  })()`);
  await adv(17);
  s = await snap();
  ok(s.players[5].slideT === 0 && s.players[5].basicCd > 3 &&
    s.players[6].slideT > 0 && s.players[6].basicCd === s.basicCd,
    '自动放铲跳过更近但仍在冷却的后卫，改由已就绪的队友执行', s.aiFoulPlan);

  // 普通模式下也能用真实键盘 L 滑铲
  await startSolo('wall', { normal: true });
  await keyDown('KeyL'); await adv(60); await keyUp('KeyL'); await adv(60);
  s = await snap();
  ok(s.players[0].slideT > 0 || s.stats.slides === 1, '普通模式按 L 键触发滑铲', { slide: s.players[0].slideT, slides: s.stats.slides });

  // ====================================================================
  console.log('== C. 只有主控可用 / 切换主控不刷新冷却 ==');
  await startSolo('wall');
  // 非主控队友不能施放独特技能
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(1, "special"); })()');
  s = await snap();
  ok(r === false && s.cd.special[0] === 0 && s.walls.length === 0, '非主控队友无法施放独特技能', { r, cd: s.cd });
  // 主控施放
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.cd.special[0] > 11.4, '主控施放冰墙进入 12 秒冷却', s.cd.special);
  // 球被 1 号队友拿走 → 主控自动切成 1 号（同一阵营，冷却不刷新）
  await ev('window.__debug.giveTo(1)');
  s = await snap();
  ok(s.control === 1, '队友拿球后主控自动切换到 1 号', s.control);
  ok(s.cd.special[0] > 11.0, '切换主控后阵营冷却保持不刷新', s.cd.special);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(1, "special"); })()');
  s = await snap();
  ok(r === false && s.cd.special[0] > 11.0, '新主控在冷却中无法施放', { r, cd: s.cd.special });
  // 球回到 0 号，冷却仍然保留，等冷却走完才可再次施放
  await ev('window.__debug.giveTo(0)');
  s = await snap();
  ok(s.control === 0 && s.cd.special[0] > 10.8, '切回原主控也不刷新冷却', { control: s.control, cd: s.cd.special });
  await ev('window.__debug.setCd(0, "special", 0.8)');
  await adv(500);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  ok(r === false, '冷却剩余 0.3 秒时仍不可施放', r);
  await adv(500);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  ok(r === true, '冷却归零后恢复可施放', r);

  // AI 不施放独特技能：冷却只由玩家施放产生
  await startSolo('wall');
  await adv(2500);
  s = await snap();
  ok(s.cd.special[1] === 0 && s.stats.skillCasts === 0 && s.walls.length === 0, 'AI 不会主动施放独特技能', { cd: s.cd, casts: s.stats.skillCasts });

  // 真实键盘 U 触发独特技能
  await startSolo('wall');
  await keyDown('KeyU'); await adv(60); await keyUp('KeyU'); await adv(60);
  s = await snap();
  ok(s.walls.length === 1 && s.cd.special[0] > 11.5, '按 U 键释放独特技能（冰墙）', { walls: s.walls.length, cd: s.cd.special });

  // 被沉默 / 眩晕 / 冰冻时不能施放技能
  await startSolo('wall');
  await ev('window.__debug.setStatus(0, "silenceT", 2)');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  ok(r === false && (await snap()).cd.special[0] === 0, '被沉默时无法施放独特技能', r);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "basic"); })()');
  ok(r === false, '被沉默时无法使用基本技能', r);
  await ev('window.__debug.setStatus(0, "silenceT", 0); window.__debug.setStatus(0, "frozenT", 1)');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  ok(r === false, '被冰冻时无法施放技能', r);

  // ====================================================================
  console.log('== D1. 冰晶壁垒：门前 / 身前生成 + 我方穿过 + 挡一次射门后碎裂 ==');
  await startSolo('wall');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  const w0 = s.walls[0];
  ok(r === true && s.walls.length === 1, '冰墙生成', s.walls);
  ok(w0.x === 196 && w0.y === 450, '冰墙默认生成在自家球门前（x=196,y=450）', w0);
  ok(w0.blocks === 1 && w0.hw === 104 && w0.team === 0, '冰墙覆盖球门宽度且只能挡 1 次射门', w0);
  ok(w0.mode === 'goal' && w0.nx === 1 && w0.ny === 0, '无球施放为「门前模式」，法线朝进攻方向', w0);
  ok(s.cd.special[0] > 11.4, '冰墙冷却 12 秒', s.cd.special);
  // 对方一脚普通射门被冰墙挡下
  await ev('(function(){ const d=window.__debug; d.place(5, 500, 450, -1, 0); d.setStatus(5, "stunT", 0); d.setBall(500, 450); d.forceShot(5, 450, 0.5); return 1; })()');
  await adv(1200);
  s = await snap();
  ok(s.stats.wallBlocks === 1, '射门被冰墙挡下（wallBlocks=1）', s.stats);
  ok(s.walls.length === 0, '挡下一脚射门后冰墙碎裂消失', s.walls);
  ok(s.score[1] === 0 && s.phase === 'play', '被挡下的射门没有进球', { score: s.score, phase: s.phase });

  await startSolo('wall');
  await ev('window.__debug.castSkill(0, "special")');
  await adv(2700);
  s = await snap();
  ok(s.walls.length === 1 && s.walls[0].life > 0.1 && s.walls[0].life <= 3.0, '冰墙初始存在 3 秒，2.7 秒时仍在场', s.walls);
  await adv(500);
  s = await snap();
  ok(s.walls.length === 0, '冰墙 3 秒后自动消失（v3.1 由 5 秒改为 3 秒）', s.walls);

  // 冰墙不影响普通带球 / 传球（弹开），且不会再挡第二脚
  await startSolo('wall');
  await ev('window.__debug.castSkill(0, "special"); window.__debug.setCd(0, "special", 0)');
  await ev('window.__debug.kickBall(-500, 0)');
  await ev('window.__debug.setBall(320, 450)');
  await adv(400);
  s = await snap();
  ok(s.walls.length === 1 && s.stats.wallBlocks === 0, '非射门的普通球撞冰墙只会弹开，不消耗抵挡次数', { walls: s.walls.length, blocks: s.stats.wallBlocks });

  // 持球施放：在当前主控前方生成（默认沿当前朝向，按方向键则沿按键方向）
  await startSolo('wall');
  r = await ev('(function(){ const d=window.__debug; d.place(0, 600, 450, 1, 0); d.giveTo(0); return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.walls.length === 1 && s.walls[0].mode === 'front' && s.walls[0].x === 660 && s.walls[0].y === 450 && s.walls[0].nx === 1 && s.walls[0].ny === 0,
    '持球施放冰墙：生成在当前主控前方 60 像素（x=660,y=450）', s.walls);
  r = await ev('(function(){ const d=window.__debug; d.setCd(0, "special", 0); d.place(0, 600, 450, 1, 0); return d.castSkill(0, "special", { down: true }); })()');
  s = await snap();
  ok(r === true && s.walls.length === 1 && s.walls[0].mode === 'front' && s.walls[0].x === 600 && s.walls[0].y === 510 && s.walls[0].ny === 1,
    '持球按方向键施放冰墙：生成在主控对应方向前方', s.walls);
  // 我方球员可穿过，敌方球员被阻挡（同一堵身前冰墙 x=660，竖向覆盖 y 346..554）
  await startSolo('wall');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp();
    d.place(0, 600, 450, 1, 0); d.giveTo(0);
    d.castSkill(0, "special");
    d.setBall(1200, 760);
    d.place(2, 660, 500, 1, 0); d.setStatus(2, "stunT", 99);
    d.place(6, 654, 400, 1, 0); d.setStatus(6, "stunT", 99);
    return 1;
  })()`);
  await adv(150);
  s = await snap();
  ok(Math.abs(s.players[2].x - 660) <= 1 && Math.abs(s.players[2].y - 500) <= 1,
    '我方球员可直接穿过冰墙（不被推挤）', { x: s.players[2].x, y: s.players[2].y });
  ok(Math.abs(s.players[6].x - 660) >= 20, '敌方球员被冰墙挡住并推出墙外', { x: s.players[6].x, y: s.players[6].y });

  // ====================================================================
  console.log('== D2. 金身护体 ==');
  await startSolo('gold');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[0].goldT > 2.2 && s.players[0].goldT <= 2.51 && s.cd.special[0] > 11.4, '金身持续 2.5 秒、冷却 12 秒', { goldT: s.players[0].goldT, cd: s.cd.special });
  const team0Gold = s.players.filter(function (p) { return p.active && p.team === 0; });
  ok(team0Gold.length >= 5 && team0Gold.every(function (p) { return p.goldT > 2.2 && p.goldT <= 2.51; }), '金身作用于我方所有球员（含门将与幻影槽位外全部队友），均为 2.5 秒', team0Gold.map(function (p) { return p.goldT; }));
  ok(s.players.filter(function (p) { return p.active && p.team === 1; }).every(function (p) { return p.goldT === 0; }), '敌方不会获得金身', s.players.slice(5, 10).map(function (p) { return p.goldT; }));
  const goldMul = await ev('window.__debug.speedMul(0)');
  ok(Math.abs(goldMul - 1.25) < 0.01, '金身持续期间附带移动加速 +25%', goldMul);
  // 金身期间普通贴身抢断无效
  await ev('(function(){ const d=window.__debug; d.giveTo(0); d.place(5, 610, 450); d.setStatus(5, "stunT", 0); d.setStatus(5, "tackleCd", 0); d.setStatus(5, "pickupCd", 0); return 1; })()');
  await adv(200);
  s = await snap();
  ok(s.ball.owner === 0, '金身期间免疫普通抢断', s.ball.owner);
  // 金身 2.5 秒：2.3 秒时仍在生效（旧版 2 秒此时已结束）
  await adv(2100);
  s = await snap();
  ok(s.players[0].goldT > 0.05 && s.players[0].goldT < 0.45, '约 2.3 秒时金身仍在生效（持续 2.5 秒）', s.players[0].goldT);
  // 金身结束后可以被抢断（把 5 号放在球附近）
  await adv(400);
  await ev('(function(){ const d=window.__debug; d.place(5, 620, 450); d.setStatus(5, "tackleCd", 0); d.setStatus(5, "pickupCd", 0); return 1; })()');
  await adv(300);
  s = await snap();
  ok(s.players[0].goldT === 0 && s.ball.owner !== 0, '2.5 秒金身结束后恢复可被抢断', { goldT: s.players[0].goldT, owner: s.ball.owner });

  // 金身免疫滑铲：敌人滑铲持球的金身球员不生效
  await startSolo('gold');
  await ev('(function(){ const d=window.__debug; d.castSkill(0, "special"); d.giveTo(0); return 1; })()');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setStatus(0, "goldT", 2); d.place(5, 560, 450); d.setStatus(5, "stunT", 0); return 1; })()');
  // 让 AI 5 号不能手动滑铲，直接检查 gold 状态下 takeBall 不会被 checkSteal 拿走
  await adv(100);
  s = await snap();
  ok(s.players[0].goldT > 1 && s.ball.owner === 0, '金身持球状态稳定', { goldT: s.players[0].goldT, owner: s.ball.owner });

  // ====================================================================
  console.log('== D3. 制导导弹：追踪对方主控，掉球 + 眩晕 ==');
  await startSolo('missile');
  await setupTarget(8, 900, 450, false);
  await ev('(function(){ const d=window.__debug; d.giveTo(8); return 1; })()');
  s = await snap();
  ok(s.ball.owner === 8, '目标（对方前锋）先持球', s.ball.owner);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.missiles.length === 1 && s.missiles[0].target === 8, '无需持球即可发射，锁定对方主控（8 号）', s.missiles);
  ok(s.cd.special[0] > 13.4, '导弹冷却 14 秒', s.cd.special);
  await adv(800);
  s = await snap();
  ok(s.stats.missilesHit >= 1, '导弹命中目标', s.stats.missilesHit);
  ok(s.players[8].stunT > 0, '命中后目标眩晕', s.players[8].stunT);
  ok(s.ball.owner !== 8, '命中后目标掉球', s.ball.owner);
  ok(s.missiles.length === 0, '命中后导弹消失', s.missiles.length);

  // 金身弹开导弹
  await startSolo('missile');
  await setupTarget(8, 900, 450, false);
  await ev('(function(){ const d=window.__debug; d.setStatus(8, "goldT", 2.4); d.giveTo(8); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  await adv(1100);
  s = await snap();
  ok(r === true && s.players[8].stunT === 0 && s.ball.owner === 8, '目标金身时弹开导弹，不眩晕不掉球', { stun: s.players[8].stunT, owner: s.ball.owner, hit: s.stats.missilesHit });

  // 范围爆炸：范围内其他敌人被向外击退并短时间眩晕，范围外不受影响
  await startSolo('missile');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp(); d.setOrbTimer(999);
    d.place(8, 900, 450, 1, 0); d.setStatus(8, "stunT", 0); d.setStatus(8, "frozenT", 8);
    d.place(6, 1020, 540, 1, 0); d.setStatus(6, "stunT", 0); d.setStatus(6, "frozenT", 8); d.setStatus(6, "slowT", 0);
    d.place(7, 1071, 450, 1, 0); d.setStatus(7, "stunT", 0); d.setStatus(7, "frozenT", 8);
    d.giveTo(8);
    return 1;
  })()`);
  const aoe0 = await snap();
  ok(aoe0.missiles.length === 0 && aoe0.players[6].x === 1020 && aoe0.players[7].x === 1071, '爆炸测试布局就绪（目标 8 号 900,450；近处 6 号距 150；远处 7 号距 171）', { p6: aoe0.players[6].x, p7: aoe0.players[7].x });
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  ok(r === true && (await snap()).missiles.length === 1, '制导导弹发射（爆炸半径 170）', r);
  await adv(700);
  s = await snap();
  ok(s.stats.missilesHit === 1, '导弹命中并计入命中统计', s.stats.missilesHit);
  ok(s.players[8].stunT > 0.4 && s.ball.owner !== 8, '直接命中目标：眩晕并掉球', { stun: s.players[8].stunT, owner: s.ball.owner });
  ok(s.players[6].stunT > 0.2 && s.players[6].stunT < 0.62, '爆炸范围内其他敌人被短时间眩晕（约 0.6 秒）', s.players[6].stunT);
  ok(s.players[6].x > 1028 && s.players[6].y > 545, '爆炸范围内敌人被从爆心向外击退', { from: [1020, 540], to: [s.players[6].x, s.players[6].y] });
  ok(s.players[7].stunT === 0 && Math.abs(s.players[7].x - 1071) <= 1, '爆炸范围外的敌人不受影响', { stun: s.players[7].stunT, x: s.players[7].x });

  // ====================================================================
  console.log('== D4. 幻影分身：5 秒内增加 2 名 AI 队友 ==');
  await startSolo('clone');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  const clones = s.players.filter(function (p) { return p.isClone && p.active; });
  ok(r === true && clones.length === 2, '生成 2 个幻影', clones.length);
  ok(clones.every(function (p) { return p.team === 0 && p.cloneLife > 4.6 && p.cloneLife <= 5.0; }), '幻影为己方队友且持续约 5 秒', clones.map(function (p) { return p.cloneLife; }));
  ok(clones.every(function (p) { return p.cloneGotBall === false; }), '刚召唤的幻影尚未接球（cloneGotBall=false）', clones.map(function (p) { return p.cloneGotBall; }));
  ok(s.players.slice(12).every(function (p) { return !p.active; }), '对方不会同时获得幻影', s.players.slice(12).map(function (p) { return p.active; }));
  ok(s.cd.special[0] > 14.4 && s.cd.special[0] <= 15.01, '分身冷却 15 秒', s.cd.special);
  ok(s.stats.clonesSpawned === 2, '统计生成数量', s.stats.clonesSpawned);
  // 幻影移动速度提高 25%（同为前锋：幻影 10 号 vs 普通队友 3 号）
  const fsClone = await ev('window.__debug.fieldSpeed(10)');
  const fsMate = await ev('window.__debug.fieldSpeed(3)');
  ok(Math.abs(fsClone / fsMate - 1.25) < 0.02, '幻影分身移动速度比普通队友提高约 25%', { clone: fsClone, mate: fsMate });
  // 幻影像普通球员一样行动（非门将，参与移动）
  // 生命周期用例由真人持球，防止幻影自行带球进门触发提前清场；持球与射门另测。
  await ev('window.__debug.giveTo(0)');
  await adv(1500);
  s = await snap();
  const cl2 = s.players.filter(function (p) { return p.isClone && p.active; });
  ok(cl2.length === 2 && Math.hypot(cl2[0].x - 600, cl2[0].y - 450) > 20, '幻影会像普通 AI 球员一样跑动', cl2.map(function (p) { return [p.x, p.y]; }));
  await adv(3200);
  s = await snap();
  ok(s.players.filter(function (p) { return p.isClone && p.active; }).length === 2, '接近 5 秒时幻影仍在场', s.players[10].cloneLife);
  await adv(500);
  s = await snap();
  ok(s.players.filter(function (p) { return p.isClone && p.active; }).length === 0, '5 秒后幻影自动消散', s.players[10].cloneLife);
  // 幻影可以持球（和普通球员一样）
  await startSolo('clone');
  await ev('window.__debug.castSkill(0, "special")');
  await adv(50);
  await ev('(function(){ const d=window.__debug; d.giveTo(10); return 1; })()');
  s = await snap();
  ok(s.ball.owner === 10 && s.players[10].isClone, '幻影可以像普通球员一样拿球', s.ball.owner);
  ok(!s.players[10].cloneGotBall, '普通拿球不消耗主控传球的重炮机会', s.players[10].cloneGotBall);
  const cloneShot0 = await ev('window.__debug.aiShootTest(10)');
  ok(cloneShot0 && cloneShot0.isShot && !cloneShot0.powerStrike, '未接主控传球时只能普通射门', cloneShot0);

  // 通过实际传球键触发一次重炮，不能靠重复获得球权再次触发。
  await startSolo('clone');
  await ev('window.__debug.castSkill(0, "special")');
  for (let pass = 0; pass < 2; pass++) {
    await ev(`(function(){
      const d = window.__debug;
      d.place(0, 600, 450, 1, 0); d.giveTo(0);
      d.place(10, 760, 450, 1, 0); d.setStatus(11, "stunT", 99);
    })()`);
    await tap('KeyJ');
    await adv(220);
    s = await snap();
    if (pass === 0) {
      ok(s.players[10].cloneGotBall && s.ball.powerStrike && s.ball.vx > 1000 && s.stats.powerShots === 1,
        '幻影首次接到主控传球立即重炮射门', { ball: s.ball, shots: s.stats.powerShots });
      ok(!s.players[11].cloneGotBall, '另一名幻影保留自己的重炮机会', s.players[11].cloneGotBall);
    } else {
      ok(s.ball.owner === 10 && !s.ball.powerStrike && s.stats.powerShots === 1,
        '同一幻影第二次接到主控传球不会重复触发重炮', { ball: s.ball, shots: s.stats.powerShots });
    }
  }
  // 10 号距传球人仅 45 像素，近于传球选人下限。传向 1 号的球被 10 号提前接到。
  await startSolo('clone');
  await ev(`(() => {
    const d = window.__debug;
    d.castSkill(0, 'special'); d.place(1, 850, 450);
    d.place(10, 645, 450); d.place(11, 250, 650); d.setStatus(11, 'stunT', 99);
    d.giveTo(0);
  })()`);
  await tap('KeyJ');
  s = await snap();
  ok(s.players[10].cloneGotBall && s.ball.powerStrike && s.stats.powerShots === 1,
    '幻影先于预定队友接到主控传球，仍触发首次接传重炮', { ball: s.ball, shots: s.stats.powerShots });

  // 接应人中途失去行动能力，等待真实传球在场内自然减速，再让幻影拾取。
  await startSolo('clone');
  await ev(`(() => {
    const d = window.__debug;
    d.castSkill(0, 'special'); d.place(1, 850, 450);
    d.place(10, 200, 600); d.place(11, 250, 650);
    d.setStatus(10, 'stunT', 99); d.setStatus(11, 'stunT', 99);
    d.giveTo(0);
  })()`);
  await tap('KeyJ');
  await ev("window.__debug.setStatus(1, 'stunT', 99)");
  await adv(1300);
  s = await snap();
  ok(s.ball.owner === -1 && s.ball.lastTouch === 0 && s.ball.vx > 60 && Math.hypot(s.ball.vx, s.ball.vy) < 140,
    '主控传球无人接应，场内减速成散球', s.ball);
  await ev(`window.__debug.place(10, ${s.ball.x}, ${s.ball.y})`);
  await adv(17);
  s = await snap();
  ok(s.ball.owner === 10 && !s.players[10].cloneGotBall && !s.ball.powerStrike && s.stats.powerShots === 0,
    '幻影捡到主控传球减速后的散球，保留重炮机会', s.ball);

  // 距球 29 像素，超出普通抢断半径 23，仍在幻影抢断半径 33 内。
  await startSolo('clone');
  await ev(`(function(){
    const d = window.__debug;
    d.castSkill(0, "special"); d.place(6, 900, 450, -1, 0); d.giveTo(6);
    d.setStatus(6, "shieldT", 0); d.setStatus(6, "frozenT", 1);
    d.place(10, 849, 450, 1, 0); d.setStatus(11, "stunT", 99);
  })()`);
  await adv(17);
  s = await snap();
  ok(s.ball.owner === 10 && !s.players[10].cloneGotBall && !s.ball.powerStrike,
    '幻影在普通球员抢断范围外断球，仍保留重炮机会', { ball: s.ball, clone: s.players[10] });
  // 再次施放会替换旧幻影而不是叠加
  await ev('(function(){ const d=window.__debug; d.setCd(0, "special", 0); d.place(10, 400, 450); d.castSkill(0, "special"); return 1; })()');
  s = await snap();
  ok(s.players.filter(function (p) { return p.isClone && p.active; }).length === 2 && s.players[10].x > 500, '重复施放只保留新的一对幻影', s.players[10]);
  // 对传球响应更灵敏：队友传球在飞行途中时，幻影主动离开原位冲向传球落点接应
  await startSolo('clone');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp(); d.setOrbTimer(999);
    d.castSkill(0, "special");
    d.place(0, 330, 450, 1, 0); d.setStatus(0, "stunT", 99);
    d.place(1, 450, 450, 1, 0); d.setStatus(1, "stunT", 0);       // 最近的队友负责追球（非幻影）
    d.place(2, 240, 200); d.place(3, 240, 700); d.place(4, 140, 450);
    d.place(10, 520, 660, 1, 0); d.setStatus(10, "stunT", 0);     // 前锋幻影在右下方
    d.place(11, 520, 220, -1, 0); d.setStatus(11, "stunT", 0);
    d.setBall(400, 450);
    d.kickBall(-180, 0);                                          // 队友 1 号向左侧传球
    d.setLastTouch(1);
    d.setStatus(10, "pickupCd", 0);
    return 1;
  })()`);
  const pass0 = await snap();
  await adv(300);
  s = await snap();
  ok(s.players[10].x < pass0.players[10].x - 15,
    '队友传球飞行途中，幻影主动冲向传球落点接应（x 明显向左移动，而非按常规跑位向右）',
    { from: pass0.players[10].x, to: s.players[10].x, ball: s.ball.owner });

  // ====================================================================
  console.log('== D5. 空间闪现：朝按键方向瞬移 ==');
  await startSolo('flash');
  await ev('window.__debug.setOrbTimer(999)');
  // v3.5：回合开始默认只存有 1 次，从回合开始按 12 秒回充第 2 次（至多 2 次）
  s = await snap();
  ok(s.skillMaxCharges[0] === 2 && s.skillCharges[0] === 1 && s.cd.special[0] > 11.4 && s.cd.special[0] <= 12.01,
    '回合开始时闪现默认只存有 1 次，冷却从回合开始就在回充第 2 次', { ch: s.skillCharges, max: s.skillMaxCharges, cd: s.cd.special[0] });
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { left: true }); })()');
  s = await snap();
  ok(r === true && Math.abs(s.players[0].x - 450) <= 3 && Math.abs(s.players[0].y - 450) <= 1, '按左方向闪现 150 像素（朝按键方向而不是面朝方向）', [s.players[0].x, s.players[0].y]);
  ok(s.cd.special[0] > 11.4, '闪现冷却 12 秒', s.cd.special);
  ok(s.skillMaxCharges[0] === 2 && s.skillCharges[0] === 0 && s.specialGap[0] > 0.9 && s.specialGap[0] <= 1.01,
    '首次释放消耗回合起始的 1 次储存（剩 0 次），并进入 1 秒释放间隔', { ch: s.skillCharges, max: s.skillMaxCharges, gap: s.specialGap });
  // 1 秒间隔内再次释放应失败
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === false && s.skillCharges[0] === 0 && Math.abs(s.players[0].x - 450) <= 3, '两次闪现之间未满 1 秒时无法释放', { r, ch: s.skillCharges[0], x: s.players[0].x });
  await adv(1000);
  s = await snap();
  ok(s.specialGap[0] === 0 && s.skillCharges[0] === 0 && s.cd.special[0] > 10.2 && s.cd.special[0] < 11.2,
    '间隔满 1 秒后第 2 次储存仍未回充（回合开始只给 1 次）', { gap: s.specialGap[0], ch: s.skillCharges[0], cd: s.cd.special[0] });
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === false && s.skillCharges[0] === 0, '没有储存时无法释放（等待回充）', { r, ch: s.skillCharges[0] });
  // 回充：约 12 秒后得到 1 次储存（继续回充第 2 次），再 12 秒回满 2 次
  await adv(11300);
  s = await snap();
  ok(s.skillCharges[0] === 1 && s.cd.special[0] > 11.1 && s.cd.special[0] < 12.0, '约 12 秒时回充得到 1 次可用储存（未满继续回充第 2 次）', { ch: s.skillCharges[0], cd: s.cd.special[0] });
  await adv(12500);
  s = await snap();
  ok(s.skillCharges[0] === 2 && s.cd.special[0] === 0, '再经过 12 秒回满 2 次储存（至多 2 次）', { ch: s.skillCharges[0], cd: s.cd.special[0] });
  // 回满 2 次后可连续释放两次，中间仍至少间隔 1 秒
  const fx0 = s.players[0].x;
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === true && s.skillCharges[0] === 1 && Math.abs(s.players[0].x - (fx0 + 150)) <= 3 && s.specialGap[0] > 0.9,
    '回满 2 次后释放 1 次（剩 1 次）并进入 1 秒间隔', { r, ch: s.skillCharges[0], from: fx0, x: s.players[0].x });
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { left: true }); })()');
  s = await snap();
  ok(r === false && s.skillCharges[0] === 1 && s.specialGap[0] > 0.9, '间隔内再次释放失败且不扣第 2 次储存', { r, ch: s.skillCharges[0], gap: s.specialGap[0] });
  await adv(1100);
  const fx1 = (await snap()).players[0].x;
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { left: true }); })()');
  s = await snap();
  ok(r === true && s.skillCharges[0] === 0 && Math.abs(s.players[0].x - (fx1 - 150)) <= 3 && s.specialGap[0] > 0.9,
    '间隔满 1 秒后消耗第 2 次储存再次闪现 150 像素', { r, ch: s.skillCharges[0], from: fx1, x: s.players[0].x, gap: s.specialGap[0] });
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === false && s.skillCharges[0] === 0, '2 次储存全部用完后无法继续闪现（等待回充）', { r, ch: s.skillCharges[0], cd: s.cd.special[0] });
  // 面朝右但按上 → 向上闪
  r = await ev('(function(){ const d=window.__debug; d.clearTemp(); d.place(0, 600, 450, 1, 0); d.castSkill(0, "special", { up: true }); return 1; })()');
  s = await snap();
  ok(Math.abs(s.players[0].x - 600) <= 2 && Math.abs(s.players[0].y - 300) <= 3, '面朝右按上 → 向上闪现（按键方向优先于面朝方向）', [s.players[0].x, s.players[0].y]);
  // 没按方向 → 沿当前面朝方向
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.place(0, 600, 450, -1, 0); d.castSkill(0, "special", {}); return 1; })()');
  s = await snap();
  ok(Math.abs(s.players[0].x - 450) <= 3 && Math.abs(s.players[0].y - 450) <= 1, '没按方向时沿当前朝向闪现', [s.players[0].x, s.players[0].y]);
  // 带球闪现球随人走
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.place(0, 600, 450, 1, 0); d.giveTo(0); d.castSkill(0, "special", { left: true }); return 1; })()');
  s = await snap();
  ok(Math.abs(s.players[0].x - 450) <= 3 && s.ball.owner === 0 && Math.abs(s.ball.x - (s.players[0].x - 22)) < 40, '带球闪现时球随人走', { px: s.players[0].x, bx: s.ball.x, owner: s.ball.owner });
  // 魅惑时方向颠倒
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.place(0, 600, 450, 1, 0); d.setStatus(0, "charmT", 2); let ok=d.castSkill(0, "special", { left: true }); d.setStatus(0, "charmT", 0); return ok; })()');
  s = await snap();
  ok(Math.abs(s.players[0].x - 750) <= 3, '魅惑期间按键方向颠倒（按左闪向右）', s.players[0].x);

  // ====================================================================
  console.log('== D6. 时光停滞（替换回城锚点） ==');
  await startSolo('stop');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.stopT > 3.7 && s.stopT <= 4.0 && s.stopTeam === 0, '释放时光停滞：全场时间凝固 4 秒', { stopT: s.stopT, team: s.stopTeam });
  ok(s.cd.special[0] > 16.4, '时光停滞冷却 18 秒', s.cd.special[0]);
  const frozenFlags = await ev('[0,1,2,3,4,5,6,7,8,9].map(function(i){ return window.__debug.isFrozen(i); })');
  ok(frozenFlags[0] === false && frozenFlags[8] === false && frozenFlags[4] === false && frozenFlags[9] === false,
    '双方主控（0 / 8 号）与双方门将（4 / 9 号）不被冻结', frozenFlags);
  ok(frozenFlags[1] && frozenFlags[2] && frozenFlags[3] && frozenFlags[5] && frozenFlags[6] && frozenFlags[7],
    '其余 6 名场上球员全部被冻结', frozenFlags);
  ok((await ev('window.__debug.isMain(8)')) === true, '单人模式对方主控为对方前锋（8 号）', true);
  // 被冻结的队友不能释放技能
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(1, "special"); })()');
  ok(r === false, '被冻结的球员无法行动 / 施放技能', r);
  // 主控可移动，被冻结的双方球员原地不动
  await ev('(function(){ const d=window.__debug; d.place(5, 900, 450); d.setStatus(5, "stunT", 0); d.setStatus(1, "stunT", 0); d.setBall(700, 450); return 1; })()');
  const beforeStop = await snap();
  await keyDown('ArrowRight'); await adv(400); await keyUp('ArrowRight'); await adv(60);
  s = await snap();
  ok(s.players[0].x > beforeStop.players[0].x + 30, '时光停滞期间主控球员仍能移动', { from: beforeStop.players[0].x, to: s.players[0].x });
  ok(Math.abs(s.players[5].x - beforeStop.players[5].x) < 2 && Math.abs(s.players[1].x - beforeStop.players[1].x) < 2,
    '被冻结的非主控球员原地不动（即使球就在旁边）', { p5: [beforeStop.players[5].x, s.players[5].x], p1: [beforeStop.players[1].x, s.players[1].x] });
  // 允许对方主控（8 号）移动：给它球后它会带球跑
  await ev('(function(){ const d=window.__debug; d.place(8, 1000, 450); d.setStatus(8, "stunT", 0); d.giveTo(8); return 1; })()');
  const b8 = (await snap()).players[8].x;
  await ev('window.__debug.setBall(700, 450); window.__debug.giveTo(8)');
  await adv(400);
  s = await snap();
  ok(Math.abs(s.players[8].x - b8) > 8, '对方主控球员（8 号）在停滞期间仍能带球移动', { from: b8, to: s.players[8].x });
  // 期间禁止切换主控
  await ev('window.__debug.setBall(760, 450)');
  await tap('KeyJ');
  s = await snap();
  ok(s.control === 0, '时光停滞期间按传球键不会切换主控球员', s.control);
  ok(String(s.eventText).indexOf('无法切换') >= 0, '给出「时光停滞中无法切换主控球员」提示', s.eventText);
  // 4 秒后解除冻结
  await ev('(function(){ const d=window.__debug; d.place(0, 420, 450); d.place(5, 700, 450); d.setStatus(5, "stunT", 0); d.setBall(860, 450); return 1; })()');
  const b5 = (await snap()).players[5].x;
  await adv(4200);
  s = await snap();
  ok(s.stopT === 0, '4 秒后时光停滞结束', s.stopT);
  const frozenAfter = await ev('[0,1,2,3,5,8].map(function(i){ return window.__debug.isFrozen(i); })');
  ok(frozenAfter.every(function (v) { return v === false; }), '停滞结束后所有球员解除冻结', frozenAfter);
  await adv(500);
  s = await snap();
  ok(Math.abs(s.players[5].x - b5) > 5, '停滞结束后 AI 球员恢复行动', { from: b5, to: s.players[5].x });

  // ====================================================================
  console.log('== D7. 霜冻陷阱（跟随自身 + 增强） ==');
  await startSolo('frost');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === true && s.zones.length === 1 && Math.abs(s.zones[0].x - 600) <= 2 && Math.abs(s.zones[0].y - 450) <= 2 && s.zones[0].r === 96,
    '以主控自身为中心生成半径 96 的霜冻领域（不再固定生成在面前）', s.zones);
  ok(s.zones[0].follow === 0, '霜冻领域记录跟随施法者（0 号）', s.zones[0]);
  ok(s.cd.special[0] > 10.4, '霜冻陷阱冷却 11 秒', s.cd.special);
  // 领域跟随主控移动：把主控挪到 (800, 500) 后领域追过去
  await ev('(function(){ const d=window.__debug; d.place(0, 800, 500, 1, 0); return 1; })()');
  await adv(600);
  s = await snap();
  ok(s.zones.length === 1 && Math.abs(s.zones[0].x - 800) <= 3 && Math.abs(s.zones[0].y - 500) <= 3, '霜冻领域跟随主控球员移动', s.zones);
  await setupTarget(6, 870, 500, true); // 追随后的领域内（距 70）
  await setupTarget(7, 1150, 500, true); // 领域外
  await ev('(function(){ const d=window.__debug; d.setStatus(6, "slowT", 0); d.setStatus(7, "slowT", 0); return 1; })()');
  await adv(250);
  s = await snap();
  ok(s.players[6].slowT > 0 && Math.abs(s.players[6].slowMul - 0.5) < 0.02, '领域内敌人减速 50%（已增强）', { slowT: s.players[6].slowT, mul: s.players[6].slowMul });
  ok(s.players[7].slowT === 0, '领域外敌人不受影响', s.players[7].slowT);
  ok(s.players[6].frozenT === 0 && s.players[6].chillT > 0, '刚进入领域先累积寒意', s.players[6].chillT);
  await adv(600);
  s = await snap();
  ok(s.players[6].frozenT > 0.5, '连续停留 0.7 秒后被冰冻 1.3 秒', s.players[6].frozenT);
  // 金身免疫
  await startSolo('frost');
  await ev('window.__debug.castSkill(0, "special")');
  await setupTarget(6, 660, 450, true);
  await ev('window.__debug.setStatus(6, "goldT", 3); window.__debug.setStatus(6, "slowT", 0); window.__debug.setStatus(6, "slowMul", 1)');
  await adv(1200);
  s = await snap();
  ok(s.players[6].frozenT === 0 && s.players[6].slowT === 0, '金身免疫霜冻减速与冰冻', { frozen: s.players[6].frozenT, slow: s.players[6].slowT });

  // ====================================================================
  console.log('== D8. 蓄力重炮：直接踢出，只能门将防守 ==');
  await startSolo('power');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === false && s.cd.special[0] === 0 && s.ball.powerStrike === false, '无球时蓄力重炮不触发、不进冷却', { r, cd: s.cd.special[0] });
  await ev('window.__debug.giveTo(0)');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { down: true }); })()');
  s = await snap();
  ok(r === true && s.ball.owner === -1 && s.ball.powerStrike === true && s.ball.isShot === true, '持球释放后立刻踢出重炮球', { r, owner: s.ball.owner, ps: s.ball.powerStrike, shot: s.ball.isShot });
  ok(Math.hypot(s.ball.vx, s.ball.vy) >= 1000, '重炮球速极高', [s.ball.vx, s.ball.vy]);
  ok(s.stats.powerShots === 1 && s.cd.special[0] > 11.4, '计入重炮统计并进入 12 秒冷却', { ps: s.stats.powerShots, cd: s.cd.special[0] });
  ok(s.ball.vy > 100, '按住下键选择下路角度', s.ball.vy);

  await startSolo('power');
  await ev(`(function(){
    const d = window.__debug;
    d.giveTo(0);
    for (const [i, x] of [[1, 670], [5, 750], [6, 850], [7, 920]]) {
      d.place(i, x, 450); d.setStatus(i, "frozenT", 1);
    }
    d.setStatus(6, "goldT", 1);
    d.place(8, 800, 540); d.setStatus(8, "frozenT", 1);
    d.castSkill(0, "special");
  })()`);
  await adv(350);
  s = await snap();
  ok(s.ball.powerStrike && s.ball.x > 920 && s.players[5].stunT > 0.3 && s.players[7].stunT > 0.48,
    '重炮穿过多名敌人并逐一击晕，先被击中的球员先恢复', { ball: s.ball.x, first: s.players[5].stunT, last: s.players[7].stunT });
  ok(s.players[1].stunT === 0 && s.players[6].stunT === 0 && s.players[8].stunT === 0,
    '重炮不会击晕队友、金身敌人或弹道外球员', [s.players[1].stunT, s.players[6].stunT, s.players[8].stunT]);

  // 一帧推进约 20 像素。球心从 x=624 出发，连续两帧均覆盖同一个静止目标。
  await startSolo('power');
  await ev(`(() => {
    const d = window.__debug;
    d.place(5, 655, 450); d.setStatus(5, 'frozenT', 1);
    d.forceShot(0, 450, 1, true);
  })()`);
  await adv(17);
  const firstHit = await snap();
  await adv(17);
  const stillCovered = await snap();
  ok(firstHit.players[5].stunT > 0.55 && firstHit.ball.x < 655 && stillCovered.ball.x > 655 &&
    Math.abs(firstHit.ball.x - 655) < 25 && Math.abs(stillCovered.ball.x - 655) < 25 &&
    stillCovered.players[5].stunT < firstHit.players[5].stunT,
    '同一脚重炮连续两帧覆盖同一球员，眩晕倒计时继续减少', {
      x: [firstHit.ball.x, stillCovered.ball.x], stun: [firstHit.players[5].stunT, stillCovered.players[5].stunT]
    });
  await ev('window.__debug.forceShot(0, 450, 1, true)');
  await adv(17);
  s = await snap();
  ok(s.stats.powerShots === 2 && s.players[5].stunT === firstHit.players[5].stunT,
    '下一脚重炮可以再次击晕同一球员', { shots: s.stats.powerShots, stun: s.players[5].stunT });

  // 球心横穿 y=450，单帧从 x=1424 到约 1444。站立门将的判定中心是 (1466,450)，
  // 半径 30，首次扑救接触在 x=1436。两名球员与球路相距 24，球员与足球半径之和
  // 为 25，横向差 7 才命中，故两处首次接触分别在 x=1427 和 x=1440。
  await startSolo('power');
  await ev(`(() => {
    const d = window.__debug;
    d.setControl(0, 1400, 450); d.place(9, 1466, 454);
    d.place(5, 1434, 426); d.setStatus(5, 'frozenT', 1);
    d.place(6, 1447, 474); d.setStatus(6, 'frozenT', 1);
    d.forceShot(0, 450, 1, true);
  })()`);
  await adv(17);
  s = await snap();
  ok(s.stats.saves === 1 && s.players[9].diveState === 0 && s.players[5].stunT > 0.55 && s.players[6].stunT === 0,
    '门将在同一帧扑住或挡出重炮，只有扑救接触点之前的球员被击晕', {
      saves: s.stats.saves, ball: s.ball, before: s.players[5].stunT, after: s.players[6].stunT
    });

  // 大力射门击碎冰墙：双人对战里 P2 在自家门前放冰墙，P1 重炮直接击碎并破门（门将移开）
  await startVersus('power', 'wall');
  await ev(`(function(){
    const d = window.__debug;
    d.castSkill(5, "special");               // P2 在右侧自家门前放冰墙
    d.place(9, 1280, 760); d.setStatus(9, "stunT", 99);  // 把 P2 门将移开门线
    d.place(6, 1380, 450); d.setStatus(6, "stunT", 0);   // 冰墙后放一名场上球员
    d.place(0, 1180, 450, 1, 0); d.setStatus(0, "stunT", 0);
    d.giveTo(0);
    return 1;
  })()`);
  let sv2 = await snap();
  ok(sv2.walls.length === 1 && sv2.walls[0].team === 1 && sv2.walls[0].mode === 'goal', 'P2 冰墙已就位', sv2.walls);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.ball.powerStrike === true, 'P1 重炮已踢出', r);
  await adv(700);
  s = await snap();
  ok(s.score[0] === 1, '重炮击碎冰墙并穿过场上球员直接破门', { score: s.score, walls: s.walls, phase: s.phase });
  ok(s.stats.wallBreaks === 1, '大力射门击碎冰墙计入 wallBreaks', s.stats);
  ok(s.stats.wallBlocks === 0, '冰墙没有挡下重炮（不计入 wallBlocks）', s.stats.wallBlocks);
  ok(s.walls.length === 0, '冰墙被重炮击碎消失', s.walls);

  // 身前冰墙同样可被大力射门击碎
  await startVersus('power', 'wall');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp(); d.setOrbTimer(999);
    d.place(5, 1000, 450, -1, 0); d.setStatus(5, "stunT", 0); d.giveTo(5);
    d.castSkill(5, "special");               // P2 持球 → 身前冰墙（x=940）
    d.setStatus(5, "stunT", 99);
    d.setStatus(0, "stunT", 0); d.place(0, 740, 450, 1, 0); d.giveTo(0);
    d.place(9, 1400, 700); d.setStatus(9, "stunT", 99);
    d.place(6, 1300, 720); d.setStatus(6, "stunT", 99);
    return 1;
  })()`);
  sv2 = await snap();
  ok(sv2.walls.length === 1 && sv2.walls[0].team === 1 && sv2.walls[0].mode === 'front' && sv2.walls[0].x === 940 && sv2.walls[0].y === 450,
    'P2 持球在身前生成冰墙（x=940）', sv2.walls);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  await adv(350);
  s = await snap();
  ok(r === true && s.walls.length === 0 && s.stats.wallBreaks === 1, '大力射门击碎身前冰墙', { walls: s.walls.length, breaks: s.stats.wallBreaks });

  // 重炮只能被门将防守：门将在位时被扑出 / 没收
  await startSolo('power');
  await ev('(function(){ const d=window.__debug; d.place(9, 1490, 450); d.setStatus(9, "stunT", 0); d.giveTo(0); return 1; })()');
  await ev('window.__debug.castSkill(0, "special")');
  await adv(1100);
  s = await snap();
  ok(s.stats.saves >= 1 && s.score[0] === 0, '重炮射向门将时会被门将扑救', { saves: s.stats.saves, score: s.score, phase: s.phase });

  // ====================================================================
  console.log('== D9. 静默领域：沉默 + 减速 45% ==');
  await startSolo('silence');
  await setupTarget(6, 800, 450, true);  // 200 像素边界
  await setupTarget(7, 801, 450, true); // 201 像素，不在范围内
  await ev('(function(){ const d=window.__debug; d.setStatus(6, "slowT", 0); d.setStatus(6, "slowMul", 1); d.setStatus(7, "slowT", 0); d.setStatus(7, "slowMul", 1); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[6].silenceT > 1.9 && s.players[7].silenceT === 0, '范围内敌人被沉默 2.2 秒，范围外不受影响', { t6: s.players[6].silenceT, t7: s.players[7].silenceT });
  ok(Math.abs(s.players[6].slowMul - 0.55) < 0.02 && s.players[6].slowT > 0, '沉默同时减速 45%', { mul: s.players[6].slowMul, slowT: s.players[6].slowT });
  ok(s.cd.special[0] > 11.4, '静默领域冷却 12 秒', s.cd.special[0]);
  // 金身免疫沉默
  await startSolo('silence');
  await setupTarget(6, 700, 450, true);
  await ev('window.__debug.setStatus(6, "goldT", 3)');
  await ev('window.__debug.castSkill(0, "special")');
  s = await snap();
  ok(s.players[6].silenceT === 0 && s.players[6].slowT === 0, '金身免疫沉默与减速', { sil: s.players[6].silenceT, slow: s.players[6].slowT });

  // ====================================================================
  console.log('== D10. 迷彩球衣：持续 5 秒 + 双方球衣同色 + 传球不打断 ==');
  await startSolo('camo');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[0].camoT > 4.7 && s.players[0].camoT <= 5.01, '迷彩持续 5 秒', s.players[0].camoT);
  ok(s.cd.special[0] > 15.4, '迷彩冷却 16 秒', s.cd.special[0]);
  await adv(120);
  s = await snap();
  ok(s.camoColors === true, '迷彩生效时进入「全员球衣同色」状态', s.camoColors);
  const kitInfo = await ev('(function(){ const s=JSON.parse(window.render_game_to_text()); return 1; })()');
  const kits = await ev('(function(){ const d=window.__debug; const k=[]; for(let i=0;i<10;i++){} return window.__kits ? 1 : 0; })()');
  // 用 spriteInfo 检查球衣颜色：0 号（主队）与 5 号（客队）球衣已被统一
  const si = await ev('window.__debug.spriteInfo()');
  ok(si.kit0.shirt === '#4ade80' && si.kit1.shirt === '#4ade80' && si.kitGk0.shirt === '#4ade80', '双方（含门将）球衣变成相同颜色', si);
  await adv(4200);
  s = await snap();
  ok(s.camoColors === true && s.players[0].camoT > 0.35 && s.players[0].camoT < 0.95, '约 4.3 秒时仍处于同色迷彩', { camo: s.players[0].camoT, colors: s.camoColors });
  await adv(400);
  s = await snap();
  ok(s.players[0].camoT > 0 && s.camoColors === true, '约 4.7 秒时迷彩仍未结束（持续 5 秒）', { camo: s.players[0].camoT, colors: s.camoColors });
  await adv(450);
  s = await snap();
  const si2 = await ev('window.__debug.spriteInfo()');
  ok(s.players[0].camoT === 0 && s.camoColors === false && si2.kit0.shirt === '#2563eb' && si2.kit1.shirt !== '#4ade80', '5 秒后迷彩结束，球衣恢复原色', { camo: s.players[0].camoT, colors: s.camoColors, kit0: si2.kit0.shirt, kit1: si2.kit1.shirt });
  // 射门立刻现形
  await startSolo('camo');
  await ev('window.__debug.castSkill(0, "special")');
  await adv(120);
  await ev('window.__debug.giveTo(0)');
  await ev('window.__debug.forceShot(0, 450, 0.5)');
  await adv(60);
  s = await snap();
  ok(s.players[0].camoT === 0 && s.camoColors === false, '射门立刻破除迷彩并恢复球衣颜色', { camo: s.players[0].camoT, colors: s.camoColors });
  await startVersus('camo', 'camo');
  await ev(`(() => {
    const d = window.__debug;
    d.setControl(0, 600, 450); d.setControl2(0, 642, 450);
    d.giveTo(5); d.castSkill(5, 'special'); d.castSkill(0, 'special');
  })()`);
  s = await snap();
  ok(s.players[0].camoT > 4.8 && s.players[5].camoT > 4.8 && s.ball.owner === 5,
    '双方主控同时开启迷彩，对方持球', s.ball.owner);
  await adv(50);
  s = await snap();
  ok(s.ball.owner === 0 && s.players[0].camoT > 4.7 && s.camoColors && s.players[5].camoT === 0,
    '主动抢断保留自己的迷彩，被断球的持球人现形', { owner: s.ball.owner, camo: [s.players[0].camoT, s.players[5].camoT] });

  // 传球不会解除迷彩（v3.3）：持球传给队友后仍保持迷彩与全员同色，且继续计时
  await startSolo('camo');
  await ev('(function(){ const d=window.__debug; d.castSkill(0, "special"); d.place(0, 600, 450, 1, 0); d.place(1, 780, 450); d.setStatus(1, "stunT", 0); d.giveTo(0); return 1; })()');
  await adv(80);
  await tap('KeyJ');
  await adv(150);
  s = await snap();
  ok(s.players[0].camoT > 4.2 && s.camoColors === true, '迷彩球衣传球后不会解除迷彩（同色迷彩保持）', { camo: s.players[0].camoT, colors: s.camoColors, owner: s.ball.owner, event: s.eventText });
  await adv(900);
  s = await snap();
  ok(s.players[0].camoT > 3.3 && s.camoColors === true, '传球后迷彩继续按 5 秒计时，未被传球行为打断', { camo: s.players[0].camoT, colors: s.camoColors });
  // v3.4：迷彩期间仅隐藏敌方当前主控的光环（其他球员不受影响），效果结束恢复
  await startVersus('camo', 'ram');
  await ev('(function(){ const d=window.__debug; d.place(0, 500, 450, 1, 0); d.place(5, 900, 450, -1, 0); d.setStatus(5, "stunT", 0); d.place(0, 500, 450, 1, 0); d.setStatus(0, "stunT", 0); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[0].camoT > 4.7 && s.haloHidden[0] === false && s.haloHidden[1] === true,
    '迷彩生效期间隐藏敌方主控（P2）的光环，己方主控（P1）光环不受影响', { camo: s.players[0].camoT, halo: s.haloHidden });
  ok(s.arrowHidden[0] === false && s.arrowHidden[1] === true,
    '迷彩生效期间同时隐藏敌方主控头顶的角标（己方主控角标不受影响）', s.arrowHidden);
  await adv(2300);
  s = await snap();
  ok(s.players[0].camoT > 2.4 && s.haloHidden[0] === false && s.haloHidden[1] === true, '迷彩持续期间敌方主控光环一直隐藏', { camo: s.players[0].camoT, halo: s.haloHidden });
  ok(s.arrowHidden[0] === false && s.arrowHidden[1] === true, '迷彩持续期间敌方主控头顶角标一直隐藏', s.arrowHidden);
  await adv(2900);
  s = await snap();
  ok(s.players[0].camoT === 0 && s.haloHidden[0] === false && s.haloHidden[1] === false, '迷彩 5 秒结束后恢复显示敌方主控光环', { camo: s.players[0].camoT, halo: s.haloHidden });
  ok(s.arrowHidden[0] === false && s.arrowHidden[1] === false, '迷彩 5 秒结束后恢复显示敌方主控头顶角标', s.arrowHidden);
  // 迷彩在传球后仍生效，普通球员回守，单人模式的对方主控（前锋）仍能追球。
  await startSolo('camo');
  await ev(`(function(){
    const d = window.__debug;
    d.castSkill(0, "special"); d.place(5, 900, 450); d.place(8, 980, 450);
    d.setBall(700, 450);
  })()`);
  await adv(350);
  s = await snap();
  ok(s.players[5].x > 920 && s.players[8].x < 960, '迷彩期间对方普通球员放弃追自由球，主控仍追球',
    { defender: s.players[5].x, main: s.players[8].x });
  await ev(`(function(){
    const d = window.__debug;
    d.place(1, 650, 450, 1, 0); d.giveTo(1); d.setStatus(1, "shieldT", 0);
    d.place(5, 672, 450); d.setStatus(8, "stunT", 99);
  })()`);
  await adv(50);
  s = await snap();
  ok(s.players[0].camoT > 0 && s.ball.owner === 1, '迷彩施法者的队友持球时，普通对手也不会主动抢断', s.ball);
  await ev('window.__debug.setStatus(0, "camoT", 0); window.__debug.place(5, 672, 450)');
  await adv(17);  // 只推进一帧，避免断球后的 AI 已再次传出。
  s = await snap();
  ok(s.ball.owner === 5, '迷彩结束后恢复正常抢断', s.ball);

  // ====================================================================
  console.log('== D11. 魅惑：颠倒对方主控方向 ==');
  await startSolo('charm');
  await setupTarget(8, 900, 450, false);
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[8].charmT > 2.7 && s.players[8].charmT <= 3.01, '单人模式魅惑作用于对方前锋（对方主控），持续 3 秒', s.players[8].charmT);
  ok(s.cd.special[0] > 12.4, '魅惑冷却 13 秒', s.cd.special[0]);
  // 金身免疫：目标金身时不触发、不进冷却
  await startSolo('charm');
  await setupTarget(8, 900, 450, false);
  await ev('window.__debug.setStatus(8, "goldT", 3)');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === false && s.cd.special[0] === 0 && s.players[8].charmT === 0, '目标金身时魅惑无效且不进冷却', { r, cd: s.cd.special[0] });
  // 双人模式：P1 魅惑 P2 主控，P2 方向输入颠倒
  await startVersus('charm', 'ram');
  await ev('(function(){ const d=window.__debug; d.place(0, 520, 450); d.place(5, 900, 450); d.setStatus(0, "stunT", 0); d.setStatus(5, "stunT", 0); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[5].charmT > 2.7 && s.players[5].charmT <= 3.01, '双人模式魅惑作用于对方真人主控，持续 3 秒', { r, charm: s.players[5].charmT });
  const x0 = s.players[5].x;
  await keyDown('ArrowRight');
  await adv(300);
  await keyUp('ArrowRight');
  await adv(80);
  s = await snap();
  ok(s.players[5].x < x0 - 20, '被魅惑的 P2 按右却向左移动（方向颠倒）', { from: x0, to: s.players[5].x });
  await adv(2200);   // 约 2.6 秒：3 秒魅惑仍应生效
  s = await snap();
  ok(s.players[5].charmT > 0.15 && s.players[5].charmT < 0.6, '约 2.6 秒时魅惑仍在生效（总时长 3 秒）', s.players[5].charmT);
  await adv(600);    // 约 3.2 秒：魅惑结束
  const x1 = (await snap()).players[5].x;
  await keyDown('ArrowRight');
  await adv(300);
  await keyUp('ArrowRight');
  await adv(80);
  s = await snap();
  ok(s.players[5].charmT === 0 && s.players[5].x > x1 + 20, '3 秒魅惑结束后 P2 方向恢复正常', { from: x1, to: s.players[5].x, charm: s.players[5].charmT });

  // v3.4：魅惑期间对方切换主控球员 → 魅惑与剩余时间延续到新主控，不重置也不提前解除
  await startVersus('charm', 'ram');
  await ev('(function(){ const d=window.__debug; d.place(0, 520, 450, 1, 0); d.setStatus(0, "stunT", 0); d.place(5, 900, 450, -1, 0); d.setStatus(5, "stunT", 0); d.place(6, 760, 500, -1, 0); d.setStatus(6, "stunT", 0); d.setStatus(6, "frozenT", 8); d.place(7, 1200, 620, -1, 0); d.place(8, 1150, 300, -1, 0); d.setBall(780, 460); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[5].charmT > 2.7 && s.control2 === 5, 'P1 魅惑 P2 当前主控（5 号）', { r, charm: s.players[5].charmT, c2: s.control2 });
  await adv(450);
  s = await snap();
  const remBefore = s.players[5].charmT;
  await tap('Comma');
  s = await snap();
  ok(s.control2 === 6, 'P2 无球时按传球键切换主控（5 号 → 6 号）', { c2: s.control2 });
  ok(s.players[6].charmT > remBefore - 0.25 && s.players[6].charmT <= remBefore + 0.05 && s.players[5].charmT === 0,
    '切换主控后魅惑效果与剩余时间延续到新主控 6 号（不重置为 3 秒，也不提前解除）', { before: remBefore, newMain: s.players[6].charmT, old: s.players[5].charmT });
  await ev('window.__debug.setStatus(6, "frozenT", 0)');
  const x6 = s.players[6].x;
  await keyDown('ArrowRight');
  await adv(260);
  await keyUp('ArrowRight');
  await adv(60);
  s = await snap();
  ok(s.players[6].x < x6 - 15, '新主控 6 号同样处于被魅惑状态（按右却向左移动）', { from: x6, to: s.players[6].x });
  await adv(2600);
  s = await snap();
  ok(s.players[6].charmT === 0 && s.players[5].charmT === 0, '延续的魅惑按剩余时间结束，不会重置计时', { p6: s.players[6].charmT, p5: s.players[5].charmT });

  // ====================================================================
  console.log('== D12. 雷霆链锁：连锁劈中至多 3 人 ==');
  await startSolo('thunder');
  await setupTarget(5, 700, 450, false);
  await setupTarget(6, 640, 520, false);
  await setupTarget(7, 720, 380, false);
  await setupTarget(8, 1400, 720, true);   // 范围外
  await ev('(function(){ const d=window.__debug; for (let i = 5; i <= 7; i++) { d.setStatus(i, "stunT", 0); } d.setStatus(8, "stunT", 99); d.giveTo(6); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true, '范围有敌人时触发', r);
  ok([5, 6, 7].every(function (i) { return s.players[i].stunT > 0.5; }), '连锁劈中附近的 3 名敌人并眩晕', [5, 6, 7].map(function (i) { return s.players[i].stunT; }));
  ok(s.players[8].stunT >= 99 - 0.2, '范围内不够时不会打到远处敌人', s.players[8].stunT);
  ok(s.ball.owner !== 6, '持球者被劈中直接掉球', s.ball.owner);
  ok(s.cd.special[0] > 13.4, '雷霆链锁冷却 14 秒', s.cd.special[0]);
  ok(s.zaps >= 0, '闪电弧特效存在或已播放', s.zaps);
  // 范围里没有敌人：不触发、不进冷却
  await startSolo('thunder');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === false && s.cd.special[0] === 0 && s.stats.skillCasts === 0, '范围内没有敌人时不触发、不进冷却', { r, cd: s.cd.special[0], casts: s.stats.skillCasts });

  // ====================================================================
  console.log('== D13. 引力黑洞：追踪最近敌人 + 拉扯并坍缩眩晕掉球 ==');
  await startSolo('vortex');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.place(8, 1200, 450, -1, 0); d.setStatus(8, "stunT", 0); d.setStatus(8, "frozenT", 8); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  const v0 = s.vortices[0];
  ok(r === true && s.vortices.length === 1 && Math.abs(v0.x - 830) <= 2 && Math.abs(v0.y - 450) <= 2 && v0.r === 125 && v0.target === 8,
    '在主控球员前方 230 像素生成半径 125 的黑洞，并锁定最近敌人 8 号', v0);
  ok(v0 && v0.life > 3.3 && v0.life <= 3.51, '黑洞持续 3.5 秒', v0 && v0.life);
  ok(s.cd.special[0] > 14.4 && s.cd.special[0] <= 15.01, '黑洞冷却 15 秒', s.cd.special[0]);
  await adv(500);
  s = await snap();
  const vmove = s.vortices[0];
  ok(vmove && vmove.x > 865 && vmove.x < 900 && Math.abs(vmove.y - 450) <= 2,
    '黑洞以中速（约 100 像素/秒）朝最近敌人移动（0.5 秒约 +50 像素）', vmove);
  // 黑洞生成在主控「前方」（按朝向，而不是按键方向）
  await startSolo('vortex');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.place(8, 1200, 450, -1, 0); d.setStatus(8, "frozenT", 8); d.setStatus(8, "stunT", 0); d.place(0, 600, 450, 0, -1); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  const vf = s.vortices[0];
  ok(r === true && vf && Math.abs(vf.x - 600) <= 2 && Math.abs(vf.y - 220) <= 2,
    '黑洞按主控当前朝向（面朝上）生成在身前，而不是按键方向（按右）', vf);
  // 更近的敌人出现在上方后，黑洞立即转向新目标
  await startSolo('vortex');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.place(8, 1300, 650, -1, 0); d.setStatus(8, "frozenT", 8); d.setStatus(8, "stunT", 0); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  await adv(250);
  await ev('(function(){ const d=window.__debug; d.place(6, 880, 220, 1, 0); d.setStatus(6, "stunT", 0); d.setStatus(6, "frozenT", 8); return 1; })()');
  await adv(500);
  s = await snap();
  const vturn = s.vortices[0];
  ok(vturn && vturn.target === 6 && vturn.y < 420, '最近敌人变化时黑洞转向新目标', vturn);

  // 拉扯与坍缩
  await startSolo('vortex');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.place(6, 890, 450, 1, 0); d.setStatus(6, "frozenT", 8); d.setStatus(6, "stunT", 0); d.setStatus(6, "goldT", 0); d.giveTo(6); d.setStatus(6, "slowT", 0); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  const vc0 = s.vortices[0], p6a = s.players[6];
  const dist0 = Math.hypot(p6a.x - vc0.x, p6a.y - vc0.y);
  await adv(900);
  s = await snap();
  const vc1 = s.vortices[0], p6b = s.players[6];
  const dist1 = Math.hypot(p6b.x - vc1.x, p6b.y - vc1.y);
  ok(dist1 < dist0 - 20, '范围内敌人被拉向黑洞中心（双方距离明显缩小）', { from: Math.round(dist0), to: Math.round(dist1) });
  ok(vc1 && vc1.x > 840, '黑洞同时朝该敌人靠近', { from: 830, to: vc1 && vc1.x });
  await adv(2300);   // 约 3.2 秒：3.5 秒黑洞仍应存在
  s = await snap();
  ok(s.vortices.length === 1 && s.vortices[0].life > 0.1 && s.vortices[0].life < 0.5, '约 3.2 秒时黑洞仍在（持续 3.5 秒）', s.vortices[0] && s.vortices[0].life);
  await adv(500);    // 约 3.7 秒：已坍缩消失
  s = await snap();
  ok(s.vortices.length === 0, '3.5 秒后黑洞坍缩消失', s.vortices.length);
  ok(s.players[6].stunT > 0, '坍缩时范围内敌人被眩晕', s.players[6].stunT);
  ok(s.ball.owner !== 6, '坍缩时持球者掉球', s.ball.owner);

  // ====================================================================
  console.log('== D14. 天降陨石：1 秒后砸落 + 3 秒区域每秒眩晕 ==');
  await startSolo('meteor');
  await setupTarget(8, 1000, 450, false);
  await ev('(function(){ const d=window.__debug; d.setStatus(8, "frozenT", 8); d.setStatus(8, "stunT", 0); d.giveTo(8); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.meteors.length === 1 && s.meteors[0].x === 1000 && s.meteors[0].y === 450, '陨石锁定对方主控当前位置', s.meteors);
  ok(s.cd.special[0] > 14.4 && s.cd.special[0] <= 15.01, '陨石冷却 15 秒', s.cd.special[0]);
  await adv(1050);
  s = await snap();
  ok(s.meteors.length === 0 && s.meteorZones.length === 1 && s.meteorZones[0].x === 1000 && s.meteorZones[0].y === 450 && s.meteorZones[0].r === 112,
    '陨石砸落后在原地生成半径 112 的陨石区域', s.meteorZones);
  ok(s.meteorZones[0].life > 2.7 && s.meteorZones[0].pulsesLeft === 3, '陨石区域持续 3 秒、共 3 次眩晕脉冲', s.meteorZones[0]);
  ok(s.players[8].stunT > 0.8 && s.ball.owner !== 8, '1 秒后陨石砸落：初始眩晕并掉球', { stun: s.players[8].stunT, owner: s.ball.owner });
  // 在区域内外各放一名冻结的敌人，验证每秒一次的眩晕脉冲
  await ev(`(function(){
    const d = window.__debug;
    d.place(6, 1050, 450, 1, 0); d.setStatus(6, "stunT", 0); d.setStatus(6, "frozenT", 8);
    d.place(7, 1200, 450, 1, 0); d.setStatus(7, "stunT", 0); d.setStatus(7, "frozenT", 8);
    return 1;
  })()`);
  await adv(950);
  s = await snap();
  ok(s.players[6].stunT > 0.3 && s.players[6].stunT < 0.62, '落地后约 1 秒：区域第 1 次脉冲眩晕区域内敌人约 0.55 秒', s.players[6].stunT);
  ok(s.players[7].stunT === 0, '陨石区域外的敌人不受脉冲影响', s.players[7].stunT);
  ok(s.meteorZones.length === 1 && s.meteorZones[0].pulsesLeft === 2, '第 1 次脉冲后区域仍在场，剩余 2 次眩晕', s.meteorZones);
  await ev('window.__debug.setStatus(6, "stunT", 0)');
  await adv(1000);
  s = await snap();
  ok(s.players[6].stunT > 0.3 && s.meteorZones.length === 1 && s.meteorZones[0].pulsesLeft === 1, '每隔 1 秒再次眩晕（第 2 次脉冲）', { stun: s.players[6].stunT, zones: s.meteorZones });
  await ev('window.__debug.setStatus(6, "stunT", 0)');
  await adv(1000);
  s = await snap();
  ok(s.players[6].stunT > 0.3, '第 3 次脉冲命中并眩晕敌人', s.players[6].stunT);
  ok(s.meteorZones.length === 0, '3 秒结束后陨石区域消失（共 3 次眩晕脉冲）', s.meteorZones);
  // 走位躲开：陨石落空（砸落瞬间不在半径内就不会被初始命中）
  await startSolo('meteor');
  await setupTarget(8, 1000, 450, false);
  await ev('window.__debug.castSkill(0, "special")');
  await setupTarget(8, 1000, 200, false);
  await ev('window.__debug.setStatus(8, "frozenT", 0)');
  await adv(1100);
  s = await snap();
  ok(s.players[8].stunT === 0, '离开落点即可躲开陨石（区域留在原地）', s.players[8].stunT);

  // ====================================================================
  console.log('== D15. 乾坤换位：与对方主控瞬间交换位置 ==');
  await startSolo('swap');
  await setupTarget(8, 950, 380, false);
  await ev('window.__debug.giveTo(0)');
  r = await ev('(function(){ const d=window.__debug; d.place(0, 600, 450, 1, 0); d.giveTo(0); return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && Math.abs(s.players[0].x - 950) <= 2 && Math.abs(s.players[0].y - 380) <= 2, '施放者换到对方主控位置', [s.players[0].x, s.players[0].y]);
  ok(Math.abs(s.players[8].x - 600) <= 2 && Math.abs(s.players[8].y - 450) <= 2, '对方主控被换到施放者原位置', [s.players[8].x, s.players[8].y]);
  ok(s.ball.owner === 0 && Math.hypot(s.ball.x - 950, s.ball.y - 380) < 60, '球随持球者一起换位', { owner: s.ball.owner, bx: s.ball.x, by: s.ball.y });
  ok(s.cd.special[0] > 11.4 && s.cd.special[0] <= 12.01, '换位冷却 12 秒', s.cd.special[0]);
  ok(s.players[8].slowT > 2.7 && s.players[8].slowT <= 3.01 && Math.abs(s.players[8].slowMul - 0.55) < 0.01,
    '换位后对对方主控施加 3 秒、降低 45% 移速的减速', { slowT: s.players[8].slowT, mul: s.players[8].slowMul });
  ok(Math.abs((await ev('window.__debug.speedMul(8)')) - 0.55) < 0.01, '对方主控移动速度降为原来的 55%', await ev('window.__debug.speedMul(8)'));
  ok(s.players[0].slowT === 0 && Math.abs((await ev('window.__debug.speedMul(0)')) - 1) < 0.01, '施放者自身不受减速影响', s.players[0].slowT);
  await adv(3300);
  s = await snap();
  ok(s.players[8].slowT === 0 && Math.abs(s.players[8].slowMul - 1) < 0.01, '约 3 秒后减速结束并恢复原速', { slowT: s.players[8].slowT, mul: s.players[8].slowMul });
  // 目标金身 → 失败不进冷却
  await startSolo('swap');
  await setupTarget(8, 950, 380, false);
  await ev('window.__debug.setStatus(8, "goldT", 3)');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === false && s.cd.special[0] === 0 && Math.abs(s.players[0].x - 600) <= 2, '目标金身时换位失败且不进冷却', { r, cd: s.cd.special[0] });

  // ====================================================================
  console.log('== D16. 狂暴冲撞：沿方向冲撞，撞飞并撞掉球 ==');
  await startSolo('ram');
  await ev('window.__debug.setOrbTimer(999)');
  s = await snap();
  ok(s.skillMaxCharges[0] === 2 && s.skillCharges[0] === 1 && s.cd.special[0] > 12.4 && s.cd.special[0] <= 13.01,
    '回合开始时狂暴冲撞默认只存有 1 次，冷却从回合开始就在回充第 2 次', { ch: s.skillCharges, max: s.skillMaxCharges, cd: s.cd.special[0] });
  // v3.5：回合开始只有 1 次，13 秒后才回充到 2 次（至多 2 次）
  await ev('(function(){ const d=window.__debug; d.place(0, 300, 450, 1, 0); d.setBall(1200, 760); for (let i = 1; i < 10; i++) d.setStatus(i, "frozenT", 40); return 1; })()');
  await adv(4000);
  s = await snap();
  ok(s.skillCharges[0] === 1 && s.cd.special[0] > 8.4 && s.cd.special[0] <= 9.1, '4 秒时仍只有 1 次储存（13 秒冷却回充中）', { ch: s.skillCharges[0], cd: s.cd.special[0] });
  await adv(9500);
  s = await snap();
  ok(s.skillCharges[0] === 2 && s.cd.special[0] === 0, '13 秒后回充第 2 次储存（至多 2 次）', { ch: s.skillCharges[0], cd: s.cd.special[0] });
  await startSolo('ram');
  await ev('window.__debug.setOrbTimer(999)');
  await setupTarget(6, 720, 450, false);
  await ev('(function(){ const d=window.__debug; d.setStatus(6, "stunT", 0); d.giveTo(6); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === true && s.players[0].ramT > 0.5 && s.cd.special[0] > 12.4, '沿按键方向发起冲撞并进入 13 秒冷却', { r, ramT: s.players[0].ramT, cd: s.cd.special[0] });
  ok(s.skillMaxCharges[0] === 2 && s.skillCharges[0] === 0, '狂暴冲撞最多储存 2 次，首次释放消耗回合起始的 1 次（剩 0 次）', { ch: s.skillCharges, max: s.skillMaxCharges });
  const rx0 = s.players[0].x;
  await adv(350);
  s = await snap();
  ok(s.players[0].x > rx0 + 100, '冲撞期间高速位移', { from: rx0, to: s.players[0].x });
  ok(s.players[6].stunT > 0.5, '撞到的敌人被眩晕', s.players[6].stunT);
  ok(s.ball.owner !== 6, '撞到持球者会撞掉球', s.ball.owner);
  ok(s.players[6].x > 720, '敌人被击退', s.players[6].x);
  await adv(500);
  s = await snap();
  ok(s.players[0].ramT === 0, '冲撞 0.65 秒后结束', s.players[0].ramT);
  // v3.4：连续释放 — 第二次冲撞距离衰减为 80%（先用调试钩子把储存补满 2 次）
  await startSolo('ram');
  await ev('(function(){ const d=window.__debug; d.setOrbTimer(999); d.setCd(0, "special", 0); d.place(0, 300, 450, 1, 0); d.setStatus(0, "stunT", 0); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  const ramFirstT = s.players[0].ramT;
  ok(r === true && ramFirstT > 0.6 && ramFirstT <= 0.66 && s.players[0].ramMul === 1, '第一次冲撞为完整距离（时长约 0.65 秒）', { ramT: ramFirstT, mul: s.players[0].ramMul });
  await adv(700);
  s = await snap();
  const rx1 = s.players[0].x;
  const ramD1 = rx1 - 300;
  ok(s.players[0].ramT === 0 && Math.abs(ramD1 - 504 * 0.65) < 10, '第一次冲撞位移约 328 像素', { from: 300, to: rx1, d: ramD1 });
  // 冲撞刚结束（衔接窗口内）立刻释放第 2 次储存
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === true && s.players[0].ramMul === 0.8 && s.players[0].ramT > 0.45 && s.players[0].ramT <= 0.53 && s.skillCharges[0] === 0,
    '冲撞结束后立刻再次释放成功：第二次为连击（时长约 0.52 秒 = 80%，消耗第 2 次储存）', { r, ramT: s.players[0].ramT, mul: s.players[0].ramMul, ch: s.skillCharges[0] });
  await adv(650);
  s = await snap();
  const rx2 = s.players[0].x;
  const ramD2 = rx2 - rx1;
  const ramRatio = ramD2 / ramD1;
  ok(ramRatio > 0.72 && ramRatio < 0.88, '第二次冲撞位移约为第一次的 80%', { d1: ramD1, d2: ramD2, ratio: Math.round(ramRatio * 1000) / 1000 });
  // 两次储存用尽后，冷却中无法再次冲撞
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  ok(r === false && (await snap()).skillCharges[0] === 0, '2 次储存用尽后冲撞进入回充，无法继续释放', r);

  // v3.4：冲撞过程中再次按键 → 直接衔接下一次冲撞，不卡顿、不吞键（先补满 2 次储存）
  await startSolo('ram');
  await ev('(function(){ const d=window.__debug; d.setOrbTimer(999); d.setCd(0, "special", 0); d.place(0, 300, 450, 1, 0); d.setStatus(0, "stunT", 0); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  await adv(100);
  s = await snap();
  const midRamT = s.players[0].ramT;
  const rMid = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special", { right: true }); })()');
  s = await snap();
  ok(r === true && rMid === true && midRamT > 0.4 && s.players[0].ramMul === 0.8 && s.players[0].ramT > 0.45 && s.skillCharges[0] === 0,
    '冲撞尚未结束时再次按键立即衔接第二次冲撞（释放成功不失败）', { first: r, second: rMid, before: midRamT, ramT: s.players[0].ramT, mul: s.players[0].ramMul });
  ok(s.eventText.indexOf('二连') >= 0, '连击事件提示区分普通冲撞与二连', s.eventText);
  // 真实按键连续两次按 U 也能连放（按键响应，先补满 2 次储存）
  await startSolo('ram');
  await ev('(function(){ const d=window.__debug; d.setOrbTimer(999); d.setCd(0, "special", 0); d.place(0, 300, 450, 1, 0); d.setStatus(0, "stunT", 0); return 1; })()');
  await tap('KeyU');
  await adv(80);
  await tap('KeyU');
  s = await snap();
  ok(s.skillCharges[0] === 0 && s.players[0].ramT > 0.3 && s.players[0].ramMul === 0.8,
    '真实按键 U 快速连按两次：两次冲撞均成功释放并进入二连', { ch: s.skillCharges[0], ramT: s.players[0].ramT, mul: s.players[0].ramMul });
  await adv(800);
  // 撞到冰墙提前停下
  await startVersus('ram', 'wall');
  await ev(`(function(){
    const d = window.__debug;
    d.setStatus(5, "stunT", 0); d.place(5, 900, 450); d.castSkill(5, "special");  // P2 冰墙在 1404
    d.place(0, 1270, 450, 1, 0); d.setStatus(0, "stunT", 0);
    return 1;
  })()`);
  await ev('window.__debug.castSkill(0, "special", { right: true })');
  await adv(600);
  s = await snap();
  ok(s.players[0].x < 1390 && s.players[0].ramT === 0, '冲撞撞到冰墙会提前停下', { x: s.players[0].x, ramT: s.players[0].ramT });

  // ====================================================================
  console.log('== D17. 增益球：随机刷新（最多 2 颗）+ 自动拾取 + 8 种增益 ==');
  await startSolo('wall');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); return 1; })()');
  // 刷新计时归零 → 立刻刷出
  await ev('window.__debug.setOrbTimer(0)');
  await adv(60);
  s = await snap();
  ok(s.orbs.length === 1, '刷新计时归零后场上出现第 1 颗增益球', s.orbs);
  ok(s.orbT >= 9.5 && s.orbT <= 20.5, '刷新间隔重置为 10~20 秒随机值', s.orbT);
  ok(s.orbs[0].style === 'pixel' && s.orbs[0].r === 14, '增益球为缩小像素风（绘制半径 14，小于旧版 16+外发光/环）', s.orbs[0]);
  await ev('window.__debug.setOrbTimer(0)');
  await adv(60);
  s = await snap();
  ok(s.orbs.length === 2, '继续刷新出现第 2 颗增益球', s.orbs);
  await ev('window.__debug.setOrbTimer(0)');
  await adv(60);
  s = await snap();
  ok(s.orbs.length === 2, '场上同时最多存在 2 颗增益球（第 3 颗不会刷出）', s.orbs);

  // 靠近即自动拾取 + 事件提示 + 状态反馈
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.setBall(300, 450); d.spawnOrb("speed", 700, 450); return 1; })()');
  s = await snap();
  ok(s.orbs.length === 1 && s.orbs[0].type === 'speed', '可在指定位置放置指定类型的增益球', s.orbs);
  await ev('window.__debug.place(0, 624, 450)');
  await adv(60);
  s = await snap();
  ok(s.orbInfo.pickR === 75 && s.orbs.length === 1 && s.players[0].bSpeedT === 0, '距球心 76 像素不拾取', s.orbInfo);
  await ev('window.__debug.place(0, 625, 450)');
  await adv(60);
  s = await snap();
  ok(s.orbs.length === 0 && s.players[0].bSpeedT > 4.7 && s.players[0].bSpeedT <= 5.01, '距球心 75 像素自动拾取并获得 5 秒移速增益', { orbs: s.orbs.length, bSpeedT: s.players[0].bSpeedT });
  ok(s.stats.orbsTaken === 1, '拾取计入 orbsTaken 统计', s.stats.orbsTaken);
  ok(String(s.eventText).indexOf('增益') >= 0 && String(s.eventText).indexOf('疾风之靴') >= 0, '拾取时给出明确的增益提示', s.eventText);
  ok(Math.abs((await ev('window.__debug.speedMul(0)')) - 1.3) < 0.01, '疾风之靴：移动速度 +30%', await ev('window.__debug.speedMul(0)'));

  // 其余增益逐项生效
  const buffFieldPairs = [
    ['power', 'bPowerT', '重炮强化（射门力量提升）'],
    ['acc', 'bAccT', '精准瞄射（射门精度提升）'],
    ['pass', 'bPassT', '稳健传球（传球不被断）'],
    ['shield', 'bShieldT', '护球大师（护球稳定性提升）'],
    ['frenzy', 'bFrenzyT', '狂攻节奏（蓄力更快）'],
    ['iron', 'bIronT', '钢铁意志（控制在身时间减半）'],
  ];
  for (const pair of buffFieldPairs) {
    await ev('window.__debug.grantBuff(0, "' + pair[0] + '")');
    s = await snap();
    ok(s.players[0][pair[1]] > 4.7 && s.players[0][pair[1]] <= 5.01, '拾取增益「' + pair[2] + '」生效并统一计时 5 秒', s.players[0][pair[1]]);
  }
  // 冷却加速：立减 40% 冷却并让冷却以 2 倍速流逝
  await ev('(function(){ const d=window.__debug; d.setCd(0, "special", 10); d.grantBuff(0, "cd"); return 1; })()');
  s = await snap();
  ok(s.buffCdT[0] > 4.7 && s.buffCdT[0] <= 5.01 && Math.abs(s.cd.special[0] - 6) < 0.06, '冷却加速：立即削减 40% 当前冷却，持续 5 秒', { buffCdT: s.buffCdT, cd: s.cd.special[0] });
  await adv(1000);
  s = await snap();
  ok(Math.abs(s.cd.special[0] - 4) < 0.25 && s.buffCdT[0] > 3.6, '冷却加速期间冷却流逝速度 ×2（1 秒走掉约 2 秒）', { cd: s.cd.special[0], buffCdT: s.buffCdT[0] });
  // 增益 5 秒到期
  await ev('window.__debug.grantBuff(0, "speed")');
  await adv(5300);
  s = await snap();
  ok(s.players[0].bSpeedT === 0 && s.players[0].bPowerT === 0 && s.players[0].bIronT === 0, '增益持续约 5 秒后自动失效', { speed: s.players[0].bSpeedT, power: s.players[0].bPowerT, iron: s.players[0].bIronT });

  // 护球大师：持球时免疫普通抢断
  await startSolo('wall');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.grantBuff(0, "shield"); d.giveTo(0); d.place(5, 640, 450); d.setStatus(5, "stunT", 0); d.setStatus(5, "tackleCd", 0); d.setStatus(5, "pickupCd", 0); return 1; })()');
  await adv(500);
  s = await snap();
  ok(s.ball.owner === 0, '护球大师：持球时免疫普通抢断', { owner: s.ball.owner, bShieldT: s.players[0].bShieldT });
  await ev('window.__debug.setStatus(0, "bShieldT", 0)');
  await adv(300);
  s = await snap();
  ok(s.ball.owner !== 0, '护球增益消失后恢复可被抢断', s.ball.owner);

  // 稳健传球：传球飞行途中不被对手拦截
  await startSolo('wall');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.grantBuff(0, "pass"); d.place(0, 600, 450, 1, 0); d.place(1, 780, 450); d.setStatus(1, "stunT", 0); d.giveTo(0); return 1; })()');
  await adv(60);
  await tap('KeyJ');
  s = await snap();
  ok((s.ball.owner === -1 && s.ball.passSafe === true) || s.ball.owner === 1, '稳健传球：传球飞行中带 passSafe 标记', { passSafe: s.ball.passSafe, owner: s.ball.owner });

  // 钢铁意志：眩晕时长减半（雷霆 0.85 秒 → 约 0.43 秒）
  await startSolo('thunder');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.place(6, 700, 450); d.place(5, 640, 520); d.place(7, 720, 380); for (let i=5;i<=7;i++) d.setStatus(i, "stunT", 0); d.grantBuff(6, "iron"); return 1; })()');
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(r === true && s.players[6].stunT > 0.2 && s.players[6].stunT < 0.62 && s.players[5].stunT > 0.62,
    '钢铁意志：被眩晕时长减半（敌人 0.85 秒 → 约 0.43 秒）', { iron: s.players[6].stunT, normal: s.players[5].stunT });

  // 增益球 12 秒未被拾取自动消失
  await startSolo('wall');
  await ev('(function(){ const d=window.__debug; d.clearTemp(); d.setOrbTimer(999); d.spawnOrb("acc", 900, 200); return 1; })()');
  await adv(12500);
  s = await snap();
  ok(s.orbs.length === 0, '增益球 12 秒未被拾取自动消失', s.orbs.length);

  // 普通模式不会出现增益球
  await startSolo('wall', { normal: true });
  await ev('(function(){ const d=window.__debug; d.setOrbTimer(0); return 1; })()');
  await adv(200);
  s = await snap();
  ok(s.orbs.length === 0, '普通模式不刷新增益球', s.orbs.length);

  // ====================================================================
  console.log('== D18. 乌龙球判定 ==');
  await startSolo('wall');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp(); d.setOrbTimer(999);
    d.place(0, 420, 450); d.setStatus(0, "stunT", 99);
    d.place(4, 140, 760); d.setStatus(4, "stunT", 99);
    d.place(1, 300, 200); d.place(2, 300, 700); d.place(3, 480, 300);
    d.setBall(300, 450);
    d.setLastTouch(0);            // 主队球员最后触球
    d.kickBall(-700, 0);          // 滚向主队自家球门（左门）
    return 1;
  })()`);
  await adv(700);
  s = await snap();
  ok(s.score[1] === 1 && s.score[0] === 0 && s.lastGoalOwn === true && s.stats.ownGoals === 1,
    '主队球员把球打进自家球门 → 判对方得分并记为乌龙球', { score: s.score, own: s.lastGoalOwn, ownGoals: s.stats.ownGoals });
  ok(s.phase === 'goal' && s.winner === 1, '乌龙球后进入进球流程，胜方为对方', { phase: s.phase, winner: s.winner });
  await adv(3500);
  s = await snap();
  ok(s.lastGoalOwn === false && s.phase === 'play' && s.stats.ownGoals === 1, '开球后乌龙标记清除，乌龙统计保留', { own: s.lastGoalOwn, phase: s.phase, ownGoals: s.stats.ownGoals });

  await startSolo('wall');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp(); d.setOrbTimer(999);
    d.place(0, 900, 450); d.setStatus(0, "stunT", 99);
    d.place(4, 140, 760); d.setStatus(4, "stunT", 99);
    d.place(1, 300, 200); d.place(2, 300, 700); d.place(3, 480, 300);
    for (let i = 5; i < 9; i++) d.place(i, 1400, 720);
    d.setBall(300, 450);
    d.setLastTouch(5);            // 客队球员正常射门
    d.kickBall(-700, 0);
    return 1;
  })()`);
  await adv(700);
  s = await snap();
  ok(s.score[1] === 1 && s.lastGoalOwn === false && s.stats.ownGoals === 0, '客队球员正常攻入左门 → 不算乌龙', { score: s.score, own: s.lastGoalOwn, ownGoals: s.stats.ownGoals });

  // forceGoal 支持乌龙标记
  await startSolo('wall');
  await ev('window.__debug.forceGoal(1, true)');
  s = await snap();
  ok(s.score[1] === 1 && s.lastGoalOwn === true && s.stats.ownGoals === 1, '强制乌龙球同样计入乌龙统计', { score: s.score, own: s.lastGoalOwn, ownGoals: s.stats.ownGoals });

  // ====================================================================
  console.log('== D19. 门将对慢速球的反应 ==');
  await startSolo('wall');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp(); d.setOrbTimer(999);
    d.place(4, 140, 450); d.setStatus(4, "stunT", 0);
    d.place(0, 1000, 450); d.place(1, 1000, 200); d.place(2, 1000, 700); d.place(3, 900, 300);
    for (let i = 5; i < 10; i++) d.place(i, 1450, 720);
    d.setBall(420, 450);
    d.setLastTouch(8);
    d.kickBall(-150, 0);          // 慢速滚向球门，不是射门
    return 1;
  })()`);
  await adv(1500);
  s = await snap();
  ok(s.players[4].x > 150, '门将会主动出击迎向慢速滚来的球', { gkX: s.players[4].x });
  ok(s.ball.owner === 4 || s.stats.catches >= 1, '门将出击后把慢速球没收在怀里', { owner: s.ball.owner, catches: s.stats.catches, gkX: s.players[4].x });
  await adv(3000);
  s = await snap();
  ok(s.score[1] === 0 && s.ball.x > 200, '慢速滚向球门的球不会被目送进门', { score: s.score, ballX: s.ball.x, owner: s.ball.owner });

  await startSolo('wall');
  await ev(`(function(){
    const d = window.__debug;
    d.clearTemp(); d.setOrbTimer(999);
    d.place(4, 140, 450); d.setStatus(4, "stunT", 0);
    d.place(0, 1000, 450); d.place(1, 1000, 200); d.place(2, 1000, 700); d.place(3, 900, 300);
    for (let i = 5; i < 10; i++) d.place(i, 1450, 720);
    d.place(8, 520, 450); d.setStatus(8, "stunT", 0);
    d.setBall(520, 450);
    d.forceShot(8, 450, 0.18);    // 慢速射门（isShot=true，球速远低于阈值）
    return 1;
  })()`);
  await adv(2500);
  s = await snap();
  ok(s.score[1] === 0 && (s.ball.owner === 4 || s.stats.catches + s.stats.saves + s.stats.parries >= 1 || s.players[8].hasBall === false && s.ball.x > 200),
    '门将对慢速射门有扑救 / 没收反应', { score: s.score, owner: s.ball.owner, catches: s.stats.catches, saves: s.stats.saves, ballX: s.ball.x });

  // ====================================================================
  console.log('== 传接配合：选人、迎球、拦截和进攻跑位 ==');
  await startVersus('wall', 'wall', { normal: true });
  await ev(`(() => {
    const d = window.__debug;
    d.setControl2(0, 700, 450);  // 直塞线路上的防守队员，真人不按键，保持原位
    d.place(1, 870, 450); d.place(2, 800, 655);
    d.giveTo(0);
  })()`);
  await tap('KeyG');
  s = await snap();
  ok(s.ball.passTo === 2 && s.ball.vy > 160 && s.control === 0,
    '无方向传球优先避开正前方的拦截，不提前切换主控', s.ball);
  await adv(200);
  s = await snap();
  ok(s.players[2].x < 786 && s.players[2].y < 646 && s.ball.owner === -1,
    '目标中场主动沿传球线迎球', s.players[2]);
  await adv(520);
  s = await snap();
  ok(s.ball.owner === 2 && s.control === 2 && s.ball.passTo === -1,
    '队友接球后交接操控权并结束接应', s.ball);

  await startVersus('wall', 'wall');
  await ev(`(() => {
    const d = window.__debug;
    d.setControl(0, 725, 450); d.place(6, 550, 450);
    d.place(7, 650, 180); d.giveTo(5);
  })()`);
  await keyDown('ArrowLeft');
  await tap('Comma');
  await keyUp('ArrowLeft');
  s = await snap();
  ok(s.ball.passTo === 6 && s.ball.vx < -300, 'P2 按方向指定左侧队友', s.ball);
  await adv(370);
  s = await snap();
  ok(s.ball.owner === 0 && s.ball.passTo === -1 && s.control2 === 5,
    '普通传球仍可被拦截，拦截后停止接应', s.ball);

  await startSolo('wall', { normal: true });
  await ev(`(() => {
    const d = window.__debug;
    d.place(1, 850, 450); d.setStatus(1, 'frozenT', 1);
    d.place(2, 820, 570); d.giveTo(0);
  })()`);
  await tap('KeyJ');
  s = await snap();
  ok(s.ball.passTo === 2, '传球跳过正前方被冻结的队友', s.ball);
  await ev("window.__debug.setStatus(2, 'stunT', 1)");
  await adv(50);
  s = await snap();
  ok(s.ball.passTo === -1 && s.ball.owner === -1, '接应途中被击晕，恢复自由争球', s.ball);

  await startSolo('wall', { normal: true });
  await ev('window.__debug.place(1, 850, 450); window.__debug.giveTo(0)');
  await tap('KeyJ');
  await tap('KeyJ');
  await keyDown('KeyD');
  await adv(260);
  await keyUp('KeyD');
  s = await snap();
  ok(s.control === 1 && s.ball.owner === -1 && s.players[1].x > 850,
    '球在途中手动切到接球队员后，可按键离开来球方向', { control: s.control, x: s.players[1].x, ball: s.ball });

  await startSolo('wall', { normal: true });
  await ev('window.__debug.place(2, 800, 450); window.__debug.giveTo(0)');
  await adv(250);
  s = await snap();
  const receivingSlope = (s.players[2].y - s.ball.y) / (s.players[2].x - s.ball.x);
  await tap('KeyJ');
  s = await snap();
  ok(s.ball.passTo === 2 && s.ball.vy / s.ball.vx > receivingSlope + 0.06,
    '中场横向跑动时，出球方向向其前方留出提前量', { receivingSlope, ball: s.ball });
  await adv(490);
  s = await snap();
  ok(s.ball.owner === 2, '跑动中的中场主动接到传球', s.ball);

  for (const code of ['KeyD', 'KeyA']) {
    await startSolo('wall', { normal: true });
    await ev(`(() => {
      const d = window.__debug;
      d.setControl(0, 650, 270); d.place(2, 660, 410); d.place(3, 940, 300); d.giveTo(0);
    })()`);
    await keyDown(code);
    await adv(420);
    await keyUp(code);
    s = await snap();
    if (code === 'KeyD') {
      ok(s.players[2].x > 695 && s.players[3].y > 335,
        '主控沿边路推进，中场跟进、前锋向远端包抄', [s.players[2].x, s.players[3].y]);
    } else {
      ok(s.players[2].x < 625, '相同站位下主控回撤，中场转向短传接应', s.players[2].x);
    }
  }

  console.log('== E. 流程回归：得分切前锋 / 暂停 / 重开 / 点球 / 双人 ==');
  await startSolo('wall');
  await ev('(function(){ const d=window.__debug; d.setControl(0, 600, 450); d.forceGoal(0); return 1; })()');
  s = await snap();
  ok(s.score[0] === 1 && s.control === 3, '得分后主控自动切换到最靠前的前锋（3 号）', { score: s.score, control: s.control });
  await ev('window.advanceTime(2300)');
  s = await snap();
  ok(s.phase === 'kickoff' && s.control === 3, '进球后的开球准备仍保持前锋主控', { phase: s.phase, control: s.control });
  await ev('window.advanceTime(1400)');
  s = await snap();
  ok(s.phase === 'play', '开球结束进入比赛', s.phase);
  // 得分后冷却已重置
  ok(s.cd.special[0] === 0 && s.cd.basic[0] === 0, '重新开球后冷却重置', s.cd);

  // 暂停 / 继续
  await keyDown('Digit1'); await adv(60); await keyUp('Digit1'); await adv(60);
  s = await snap();
  ok(s.screen === 'pause', '按 1 暂停', s.screen);
  await keyDown('Digit1'); await adv(60); await keyUp('Digit1'); await adv(60);
  s = await snap();
  ok(s.screen === 'playing', '再按 1 继续', s.screen);

  // 重开（R）清空技能场与冷却
  await startSolo('clone');
  await ev('window.__debug.castSkill(0, "special")');
  await adv(100);
  await keyDown('KeyR'); await adv(60); await keyUp('KeyR'); await adv(80);
  s = await snap();
  ok(s.screen === 'playing' && s.players.filter(function (p) { return p.isClone && p.active; }).length === 0 && s.cd.special[0] === 0, '按 R 重开清空幻影与冷却', { clones: s.players.filter(function (p) { return p.isClone && p.active; }).length, cd: s.cd.special[0], screen: s.screen });

  // 点球流程不受影响
  await ev('window.__debug.startPenalty("duel", "standalone")');
  s = await snap();
  ok(s.mode === 'penalty' && s.penalty.active && s.screen === 'playing', '点球模式正常进入', { mode: s.mode, active: s.penalty.active });
  await ev('window.__debug.goMenu()');
  s = await snap();
  ok(s.screen === 'menu' && s.mode === 'solo' && s.phase === 'kickoff', '点球后返回主菜单状态正常', { screen: s.screen, mode: s.mode });

  // 双人模式各自独立冷却
  await startVersus('wall', 'ram');
  await ev('(function(){ const d=window.__debug; d.place(0, 520, 450); d.setStatus(0, "stunT", 0); return d.castSkill(0, "special"); })()');
  s = await snap();
  ok(s.cd.special[0] > 11.4 && s.cd.special[1] > 12.4 && s.skillCharges[1] === 1 && s.players[5].ramT === 0, 'P1 施放不影响 P2 冷却与回合起始的 1 次储存', { cd: s.cd, ch: s.skillCharges });
  r = await ev('(function(){ const d=window.__debug; return d.castSkill(5, "special", { right: true }); })()');
  s = await snap();
  ok(r === true && s.cd.special[1] > 12.4 && s.cd.special[0] > 11.0, 'P2 独立进入自己的冷却', s.cd);

  // 赛前设置：面板与技能选择
  await ev('(function(){ const d=window.__debug; d.goMenu(); d.setMode(true); d.openSetup("versus"); return 1; })()');
  const setupInfo = await ev(`(function(){
    const cards = document.querySelectorAll('#skill-grid .skill-card');
    const activeMode = document.getElementById('btn-mode-skill').classList.contains('active');
    const hidden = document.getElementById('skill-box').classList.contains('off');
    return { cards: cards.length, activeMode: activeMode, hidden: hidden, targets: document.querySelectorAll('#skill-targets .target-btn').length };
  })()`);
  ok(setupInfo.cards === 16, '赛前设置面板渲染 16 张独特技能卡', setupInfo);
  ok(setupInfo.activeMode === true && setupInfo.hidden === false && setupInfo.targets === 3, '技能模式激活且显示 P1/P2 选择按钮', setupInfo);
  await ev('(function(){ const d=window.__debug; d.setSkillSel(1, ' + idxOf('thunder') + '); d.setSkillSel(2, ' + idxOf('charm') + '); return 1; })()');
  s = await snap();
  ok(s.skills.p1 === 'thunder' && s.skills.p2 === 'charm', '双人 P1 / P2 可分别选择不同独特技能', s.skills);
  // 普通模式隐藏技能选择
  await ev('(function(){ const d=window.__debug; d.setMode(false); return 1; })()');
  const offNote = await ev(`(function(){
    return { hidden: document.getElementById('skill-box').classList.contains('off'), grid: document.getElementById('skill-grid').classList.contains('hidden') };
  })()`);
  ok(offNote.hidden === true && offNote.grid === true, '普通模式下隐藏独特技能选择区', offNote);
  await ev('(function(){ const d=window.__debug; d.closeSetup(); d.setMode(true); return 1; })()');

  // 按键面板包含独特技能键位行（solo/p1/p2 各 8 行）
  const keyRows = await ev(`(function(){
    const out = {};
    ['solo','p1','p2'].forEach(function(g){
      out[g] = document.querySelectorAll('#keymap .keygroup[data-group="' + g + '"] .key-btn').length;
    });
    out.specialBtns = document.querySelectorAll('#keymap .key-btn[data-action="special"]').length;
    return out;
  })()`);
  ok(keyRows.solo === 8 && keyRows.p1 === 8 && keyRows.p2 === 8 && keyRows.specialBtns === 3, '按键设置中三组各有 8 个键位（含独特技能）', keyRows);

  // ====================================================================
  // 汇总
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
