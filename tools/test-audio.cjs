'use strict';
// 真鼠标事件解锁 Web Audio，统计成功启动的声源，不依赖声卡或具体波形。
const assert = require('node:assert/strict');
const { connect, gameUrl, waitFor } = require('./cdp.cjs');

async function test(cdp) {
  const ev = expression => cdp.evaluate(expression);
  const screen = () => ev('JSON.parse(render_game_to_text()).screen');
  const starts = () => ev('window.__soundStarts');
  const checked = id => ev(`document.getElementById("${id}").checked`);

  async function load(probe = true) {
    const url = gameUrl();
    await cdp.send('Page.navigate', { url });
    await waitFor(cdp, 'location.href === ' + JSON.stringify(url) + ' && !!window.__debug');
    await ev('__setManual(true)');
    if (!probe) return;
    await ev(`window.__soundStarts = 0;
      for (const source of [OscillatorNode, AudioBufferSourceNode]) {
        const start = source.prototype.start;
        source.prototype.start = function (...args) {
          start.apply(this, args);
          window.__soundStarts++;
        };
      }
      1;`);
  }

  async function click(id) {
    const point = await ev(`(async () => {
      const el = document.getElementById("${id}");
      const panel = el.closest('.panel');
      if (panel) await Promise.all(panel.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished));
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) throw new Error('控件不可见：${id}');
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
    }
  }

  async function escape() {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await cdp.send('Input.dispatchKeyEvent', { type, code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
    }
  }

  async function startGame() {
    await click('btn-start');
    await click('btn-setup-start');
    await ev('__debug.skipKickoff()');
    assert.equal(await screen(), 'playing');
  }

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await load();
  await click('btn-sound');
  assert.equal(await screen(), 'sound');
  assert.ok(await ev('document.getElementById("panel-sound").getClientRects().length'));
  await ev(`(function () {
    const volume = document.getElementById('sound-volume');
    volume.value = 37;
    for (const type of ['input', 'change']) volume.dispatchEvent(new Event(type, { bubbles: true }));
  })()`);
  if (await checked('sound-mute')) await click('sound-mute');
  if (!await checked('sound-ui')) await click('sound-ui');
  let before = await starts();
  await click('sound-back');
  assert.equal(await screen(), 'menu');
  assert.ok(await starts() > before, '打开界面音后点击按钮应有声音');
  await click('btn-sound');
  await click('sound-ui');
  before = await starts();
  await click('sound-back');
  await click('btn-sound');
  assert.equal(await starts(), before, '关闭界面音后进出设置不再播放点击声');
  await click('sound-preview');
  assert.ok(await starts() > before, '关闭界面音不影响试听');
  await click('sound-mute');
  before = await starts();
  await click('sound-preview');
  assert.equal(await starts(), before, '静音时试听不启动声源');

  await load();
  await click('btn-sound');
  assert.equal(await checked('sound-mute'), true, '刷新后保持静音');
  assert.equal(await checked('sound-ui'), false, '刷新后保留界面音设置');
  assert.equal(await ev('document.getElementById("sound-volume").valueAsNumber'), 37, '刷新后保留音量');
  await click('sound-mute');
  await click('sound-back');
  before = await starts();
  await startGame();
  assert.ok(await starts() > before, '关闭界面音不影响开球声');
  await escape();
  assert.equal(await screen(), 'pause');
  await click('btn-pause-sound');
  assert.equal(await screen(), 'sound');
  await escape();
  assert.equal(await screen(), 'pause', '从声音设置按 Esc 返回暂停界面');
  await escape();
  assert.equal(await screen(), 'playing');
  before = await starts();
  await ev('__debug.forceGoal(0)');
  assert.ok(await starts() > before, '进球时播放音效');

  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'delete window.AudioContext; delete window.webkitAudioContext;',
  });
  try {
    await load(false);
    assert.ok(await ev('!window.AudioContext && !window.webkitAudioContext'));
    await startGame();
    await ev('__debug.forceGoal(0)');
    assert.equal(await ev('JSON.parse(render_game_to_text()).score[0]'), 1, '没有音频 API 仍可得分');
  } finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  const errors = cdp.events.filter(e => e.method === 'Runtime.exceptionThrown');
  assert.deepEqual(errors.map(e => e.params.exceptionDetails.text), []);
  console.log('AUDIO 界面音、静音、试听、偏好保存、比赛音效、暂停返回和无音频环境通过');
}

module.exports = test;
if (require.main === module) (async () => {
  const cdp = await connect();
  try { await test(cdp); } finally { cdp.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
