'use strict';
const { connect, waitFor } = require('./cdp.cjs');
const URL = 'http://127.0.0.1:8765/index.html?t=' + Date.now();
(async () => {
  const cdp = await connect(9222);
  const errors = [];
  cdp.events.length = 0;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(cdp, 'typeof window.__debug === "object" && !!window.__debug');
  const ev = (e) => cdp.evaluate(e);
  await ev('try{localStorage.clear();}catch(e){} window.__setManual(true); 1');
  await cdp.send('Page.navigate', { url: URL });
  await waitFor(cdp, 'typeof window.__debug === "object" && !!window.__debug');
  await ev('window.__setManual(true); 1');
  const ids = JSON.parse(await ev('JSON.stringify(JSON.parse(window.render_game_to_text()).skillList.map(s=>s.id))'));
  console.log('skills:', ids.length, ids.join(','));
  for (let k = 0; k < ids.length; k++) {
    const res = await ev(`(function(){
      const d = window.__debug;
      d.setMode(true); d.setSkillSel(0, ${k});
      d.startMatch(0); d.skipKickoff();
      d.clearTemp();
      d.setControl(0, 600, 450);
      d.setBall(700, 450);
      d.place(6, 760, 450); d.place(9, 1400, 450);
      for (let i = 5; i < 10; i++) if (i !== 6) d.setStatus(i, 'stunT', 99);
      d.setStatus(6, 'stunT', 0);
      d.giveTo(0);
      const ok = d.castSkill(0);
      window.advanceTime(300);
      const s = JSON.parse(window.render_game_to_text());
      return JSON.stringify({ ok: ok, cd: s.cd.special, event: s.eventText, ball: s.ball.powerStrike, ms: s.missiles.length });
    })()`);
    console.log(ids[k], res);
  }
  // 检查异常
  for (const e of cdp.events) {
    if (e.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(e.params.exceptionDetails).slice(0, 400));
    if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') errors.push(JSON.stringify(e.params.args).slice(0, 300));
  }
  console.log('errors:', errors.length, errors.join('\n'));
  cdp.close();
})().catch((e) => { console.error('ERR', e); process.exit(1); });
