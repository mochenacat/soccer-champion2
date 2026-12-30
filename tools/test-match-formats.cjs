'use strict';
// 从真实赛前面板开始，使用游戏的手动时钟推进到结算。
const assert = require('node:assert/strict');
const { connect, waitFor, gameUrl } = require('./cdp.cjs');

async function test(cdp) {
  const url = gameUrl();
  await cdp.send('Page.navigate', { url });
  await waitFor(cdp, 'location.href === ' + JSON.stringify(url) + ' && !!window.__debug');
  const ev = expr => cdp.evaluate(expr);
  const snap = () => ev('JSON.parse(render_game_to_text())');
  const click = selector => ev('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const enterValue = v => ev(`(function () {
    const input = document.getElementById('format-value');
    input.focus();
    input.value = ${JSON.stringify(v)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const tap = async (code, key, vk, text = '') => {
    const event = { code, key, windowsVirtualKeyCode: vk };
    await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, text });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const activate = async (id, code) => {
    await ev('document.getElementById(' + JSON.stringify(id) + ').focus()');
    if (code === 'Space') await tap('Space', ' ', 32, ' ');
    else await tap('Enter', 'Enter', 13, '\r');
    assert.equal((await snap()).screen, 'setup', id + ' 按 ' + code + ' 不应提前开赛');
  };
  const value = () => ev('document.getElementById("format-value").valueAsNumber');
  const foulInBox = async () => {
    await ev(`__debug.setControl(0, 1300, 450); __debug.place(5, 1360, 450);
      __debug.giveBall(); __debug.aiFoul(5); advanceTime(2800)`);
    const { penalty } = await snap();
    assert.ok(penalty.active && penalty.context === 'match', '禁区犯规进入比赛内点球');
    await ev('__debug.penAiKeeper(false)');
  };
  const goldenPenalty = async () => {
    await ev('__debug.skipKickoff(); __debug.setTime(0.01); advanceTime(50)');
    assert.equal((await snap()).screen, 'draw');
    await click('#btn-draw-golden');
    await foulInBox();
    assert.equal((await snap()).golden, true, '金球加时判点球时保留金球标记');
  };
  await ev('__setManual(true)');
  await click('#btn-start');
  await click('#btn-setup-start');
  assert.equal((await snap()).timeLeft, 70, '单人默认使用轮次时长');
  await ev('__debug.goMenu()');
  await click('#btn-start');
  await activate('format-race', 'Enter');
  assert.equal(await ev('document.getElementById("format-race").ariaPressed'), 'true');
  const target = await value();
  await activate('format-plus', 'Space');
  assert.equal(await value(), target + 1);
  await activate('format-minus', 'Enter');
  assert.equal(await value(), target);
  await activate('format-timed', 'Space');
  assert.equal(await ev('document.getElementById("format-timed").ariaPressed'), 'true');
  for (const v of ['', 0, 1.5, 3601]) {
    await enterValue(v);
    await click('#btn-setup-start');
    assert.equal((await snap()).screen, 'setup', '无效时长不能开赛：' + v);
  }
  // 无头浏览器可能拒绝全屏，需要同时检查是否发起过请求。
  await ev(`window.__fullscreenRequests = 0;
    document.documentElement.requestFullscreen = async () => { window.__fullscreenRequests++; };
    void 0;`);
  await enterValue('');
  await tap('Digit2', '2', 50, '2');
  assert.equal(await value(), 2, '数字键 2 写入时长输入框');
  assert.equal(await ev('window.__fullscreenRequests'), 0, '编辑时长不触发全屏快捷键');
  assert.equal(await ev('document.fullscreenElement === null'), true);
  assert.equal((await snap()).screen, 'setup');
  await ev('delete document.documentElement.requestFullscreen');
  await tap('Enter', 'Enter', 13);
  assert.equal((await snap()).timeLeft, 2);
  await ev('__debug.skipKickoff(); advanceTime(750)');
  assert.equal((await snap()).timeLeft, 1.25);
  await tap('Escape', 'Escape', 27);
  await click('#panel-pause [data-diff="hard"]');
  await ev('advanceTime(2200)');
  let s = await snap();
  assert.equal(s.timeLeft, 1.25, '暂停不计时');
  assert.equal(s.matchTime, 2, '换难度保留规则');
  await click('#btn-restart');
  assert.equal((await snap()).timeLeft, 2, '重开重置计时');
  await ev('__debug.skipKickoff(); advanceTime(2100)');
  assert.equal((await snap()).screen, 'draw', '限时平局保留加时选择');
  await ev('__debug.chooseGolden(); __debug.skipKickoff(); __debug.forceGoal(0); advanceTime(2100)');
  assert.equal((await snap()).screen, 'result');
  await click('#btn-next');
  assert.equal((await snap()).timeLeft, 2, '下一轮继续沿用自定义时长');

  await goldenPenalty();
  await ev('__debug.penForceKick(352); advanceTime(2200)');
  s = await snap();
  assert.equal(s.screen, 'result', '金球加时罚进点球直接结算');
  assert.deepEqual(s.score, [1, 0]);
  assert.equal(s.winner, 0);
  await click('#btn-next');
  await goldenPenalty();
  await ev('__debug.penForceKick(210); advanceTime(2200)');
  s = await snap();
  assert.equal(s.penalty.lastResult, 4, '点球偏出');
  assert.deepEqual(s.score, [0, 0]);
  assert.equal(s.screen, 'playing', '罚失后不再弹出平局选择');
  assert.equal(s.phase, 'play');
  assert.equal(s.golden, true, '罚失后仍为金球加时');
  await ev('__debug.forceGoal(1); advanceTime(2100)');
  s = await snap();
  assert.equal(s.screen, 'result', '罚失后的下一球仍可直接决胜');
  assert.equal(s.winner, 1);

  await ev('__debug.goMenu()');
  await click('#btn-versus');
  await click('#format-race');
  await enterValue(100);
  await click('#btn-setup-start');
  assert.equal((await snap()).screen, 'setup');
  await enterValue(1);
  await click('#format-plus');
  await click('#btn-setup-start');
  await ev('__debug.skipKickoff(); advanceTime(1500)');
  s = await snap();
  assert.equal(s.targetGoals, 2);
  assert.equal(s.timeLeft, 0);
  assert.equal(s.phase, 'play', '不限时比赛不进入平局选择');
  await ev('__debug.forceGoal(1, true); advanceTime(2100)');
  s = await snap();
  assert.equal(s.phase, 'kickoff', '未达到目标时继续开球');
  assert.equal(s.kickoff, 0);
  await ev('__debug.skipKickoff(); __debug.forceGoal(1); advanceTime(2100)');
  s = await snap();
  assert.deepEqual(s.score, [0, 2]);
  assert.equal(s.winner, 1);
  assert.equal(s.screen, 'versusEnd');
  await click('#btn-vs-again');
  s = await snap();
  assert.equal(s.targetGoals, 2);
  assert.deepEqual(s.score, [0, 0]);
  await ev('__debug.goMenu()');
  await click('[data-time="60"]');
  await click('#btn-versus');
  await click('#btn-setup-start');
  assert.equal((await snap()).timeLeft, 60, '双人主菜单时长预设恢复默认计时');

  await ev('__debug.goMenu()');
  await click('#btn-start');
  assert.equal(await ev('document.getElementById("format-timed").ariaPressed'), 'true', '单人双人分别记住选择');
  await click('#format-race');
  await enterValue(1);
  await click('#format-minus');
  await click('#btn-setup-start');
  await ev('__debug.skipKickoff()');
  await foulInBox();
  await ev('__debug.penForceKick(352); advanceTime(2200)');
  s = await snap();
  assert.equal(s.screen, 'result', '罚进点球达到目标后直接结算');
  assert.equal(s.winner, 0);
  await click('#btn-next');
  assert.equal((await snap()).targetGoals, 1);
  assert.equal(cdp.events.some(e => e.method === 'Runtime.exceptionThrown'), false);
  console.log('MATCH FORMATS 键盘设置、计时、平局、抢分、金球加时点球、重开与晋级通过');
}

(async () => {
  const cdp = await connect();
  try { await test(cdp); } finally { cdp.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
