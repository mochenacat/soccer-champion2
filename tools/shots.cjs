'use strict';
// 截图脚本：新的冷却面板 / 16 技能选择 / 新技能视觉
const { connect, waitFor } = require('./cdp.cjs');

(async () => {
  const cdp = await connect(9222);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: 'http://127.0.0.1:8765/index.html?t=' + Date.now() });
  await waitFor(cdp, 'typeof window.__debug === "object" && !!window.__debug');
  await cdp.evaluate('try{localStorage.clear();}catch(e){} window.__setManual(true); 1');

  // 场景 1：技能模式单人 · 冰墙 + 主控光环 + 增益球 + 增益状态栏 + 冷却面板
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(0, 0);
    d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setOrbTimer(999);
    d.setControl(0, 520, 450);
    d.setBall(560, 450);
    d.place(1, 380, 300); d.place(2, 380, 600); d.place(3, 700, 330);
    d.place(5, 760, 380); d.place(6, 940, 520); d.place(7, 1120, 320); d.place(8, 1180, 600);
    d.giveTo(0);
    d.grantBuff(0, 'speed');
    d.grantBuff(0, 'acc');
    d.castSkill(0);                              // 冰墙
    d.setCd(0, 'basic', 1.9);
    d.spawnOrb('power', 680, 390);
    d.spawnOrb('pass', 800, 560);
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(160)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-skills.png');

  // 场景 1b：时光停滞（画面变暗，仅双方主控 / 门将 / 球保持鲜艳）
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(0, 5);
    d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setOrbTimer(999);
    d.setControl(0, 560, 450);
    d.setBall(620, 450);
    d.place(1, 420, 320); d.place(2, 420, 600); d.place(3, 720, 300);
    d.place(5, 820, 380); d.place(6, 960, 520); d.place(7, 1120, 320); d.place(8, 1040, 450);
    d.giveTo(0);
    d.castSkill(0, 'special');                   // 时光停滞
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(300)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-timestop.png');

  // 场景 2：幻影分身 + 黑洞
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(0, 12); d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setControl(0, 520, 500);
    d.setBall(700, 450);
    d.place(1, 300, 200); d.place(2, 300, 700); d.place(3, 500, 250);
    d.place(5, 800, 400); d.place(6, 860, 520); d.place(7, 1000, 300); d.place(8, 1050, 620);
    d.setStatus(5, 'stunT', 0); d.setStatus(6, 'stunT', 0);
    d.castSkill(0, 'special', { right: true });  // 黑洞
    d.spawnClone(0);
    d.setCd(0, 'special', 12.4);
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(700)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-vortex.png');

  // 场景 3：双人对战 · 两侧冷却面板（P1 倒计时 / P2 就绪）+ 魅惑
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(1, 10); d.setSkillSel(2, 15);
    d.startVersus(); d.skipKickoff(); d.clearTemp();
    d.setControl(0, 560, 450); d.setControl2(1, 900, 420);
    d.setBall(600, 450);
    d.castSkill(0, 'special');                   // P1 魅惑 P2 主控
    d.setCd(1, 'basic', 2.4);
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(240)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-versus.png');

  // 场景 4：赛前设置面板（16 张独特技能卡）
  await cdp.evaluate(`(function(){ const d = window.__debug; d.goMenu(); d.openSetup('solo'); return 1; })()`);
  await cdp.evaluate('window.advanceTime(120)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-setup.png');

  // 场景 5：普通模式 HUD（只有基本技能，冷却面板右侧显示无独特技能）
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(false); d.setSkillSel(0, 0);
    d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setControl(0, 600, 450);
    d.setCd(0, 'basic', 1.2);
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(200)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-normal.png');

  // 场景 6：手柄适配（模拟第一只手柄连接并用十字键右移焦点）→ 主菜单焦点高亮 + 手柄键位提示；按键面板手柄设置区
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.goMenu();
    const mk = { index: 0, id: 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)', connected: true, mapping: 'standard', axes: [0,0,0,0], buttons: Array.from({length:17}, function(){ return { pressed:false, value:0 }; }) };
    window.__testPads = [mk]; navigator.getGamepads = function(){ return window.__testPads; };
    window.dispatchEvent(new Event('gamepadconnected'));
    mk.buttons[15].pressed = true; mk.buttons[15].value = 1;
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(64)');
  await cdp.evaluate('(function(){ window.__testPads[0].buttons[15].pressed = false; window.__testPads[0].buttons[15].value = 0; return 1; })()');
  await cdp.evaluate('window.advanceTime(32)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-pad-menu.png');
  await cdp.evaluate('document.getElementById("btn-keys").click(); 1');
  await cdp.evaluate('window.advanceTime(64)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-pad-keys.png');
  // 场景 7：天降陨石 · 落点区域持续 3 秒、每秒眩晕
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(0, 13);
    d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setOrbTimer(999);
    d.setControl(0, 520, 450); d.setBall(560, 450);
    d.place(8, 1000, 450);
    d.place(6, 1060, 470); d.place(7, 940, 520);
    d.setStatus(8, 'stunT', 0); d.setStatus(8, 'frozenT', 0);
    d.castSkill(0, 'special');
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(1350)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-meteor.png');

  // 场景 8：制导导弹 · 范围爆炸击退 + 群体眩晕
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(0, 2);
    d.startMatch(0); d.skipKickoff(); d.clearTemp();
    d.setOrbTimer(999);
    d.setControl(0, 700, 450); d.setBall(740, 450);
    d.place(8, 830, 450);
    d.place(6, 880, 480); d.place(7, 900, 410);
    d.place(5, 1150, 450);
    d.castSkill(0, 'special');
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(260)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-missile.png');

  // 场景 9：双人 · 回合开始各只存 1 次（狂暴冲撞 / 空间闪现），释放后剩 0 次并在回充 / 间隔中
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(1, 15); d.setSkillSel(2, 4);
    d.startVersus(); d.skipKickoff(); d.clearTemp();
    d.setOrbTimer(999);
    d.setControl(0, 560, 330); d.setControl2(0, 1060, 600);
    for (let i = 0; i < 10; i++) d.setStatus(i, 'stunT', 99);
    d.setStatus(0, 'stunT', 0); d.setStatus(5, 'stunT', 0);
    d.setBall(800, 450);
    d.castSkill(0, 'special', { right: true });   // P1 狂暴冲撞：消耗回合起始的 1 次，剩 0 次，14 秒回充第 2 次
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(1200)');
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.castSkill(5, 'special', { left: true });    // P2 空间闪现：消耗回合起始的 1 次，剩 0 次，进入 1 秒间隔
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(150)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-charges.png');

  // 场景 10：双人 · 迷彩球衣隐藏敌方主控（P2）的脚下光环与头顶角标
  await cdp.evaluate(`(function(){
    const d = window.__debug;
    d.setMode(true); d.setSkillSel(1, 9); d.setSkillSel(2, 15);
    d.startVersus(); d.skipKickoff(); d.clearTemp();
    d.setOrbTimer(999);
    d.setControl(0, 620, 450); d.setControl2(0, 980, 450);
    for (let i = 0; i < 10; i++) d.setStatus(i, 'stunT', 99);
    d.setStatus(0, 'stunT', 0); d.setStatus(5, 'stunT', 0);
    d.setBall(800, 450);
    d.castSkill(0, 'special');   // P1 迷彩球衣：隐藏 P2 主控的光环与头顶角标
    return 1;
  })()`);
  await cdp.evaluate('window.advanceTime(400)');
  await cdp.screenshot('E:/work/soccer-champion2/tools/shot-camo.png');
  cdp.close();
})().catch((e) => { console.error(e); process.exit(1); });
