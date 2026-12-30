'use strict';

// 给本地、Copilot 与 GitHub Actions 提供相同的无依赖入口。
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

function browserPath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  if (process.platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (process.platform !== 'win32') return 'google-chrome';
  for (const dir of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]) {
    if (!dir) continue;
    for (const file of ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']) {
      const exe = path.join(dir, file);
      if (fs.existsSync(exe)) return exe;
    }
  }
  throw new Error('未找到 Chrome 或 Edge，请设置 CHROME_PATH');
}

function gameServer() {
  const assets = new Map();
  for (const [file, type] of [['index.html', 'text/html'], ['style.css', 'text/css'], ['game.js', 'text/javascript']]) {
    assets.set('/' + file, { type, data: fs.readFileSync(path.join(__dirname, '..', file)) });
  }
  return http.createServer((req, res) => {
    const asset = assets.get(req.url.split('?')[0]);
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
    res.end(asset.data);
  });
}

// POSIX 下浏览器单独成组。负 PID 只指向本次创建的组，绝不按浏览器名查杀。
function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (err) {
    if (err.code === 'ESRCH') return false;
    throw err;
  }
}

async function stopChild(child, browser = false) {
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  const exited = once(child, 'exit');
  const group = browser && process.platform !== 'win32';
  if (browser && !group) {
    // Windows 必须在根进程还存在时，按 PID 终止它和子进程。
    const taskkill = path.join(process.env.SystemRoot, 'System32', 'taskkill.exe');
    const result = spawnSync(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 });
    if (result.status !== 0) child.kill();
  } else {
    child.kill();
  }
  const force = setTimeout(() => {
    if (group) signalGroup(child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  }, 3000);
  try { await exited; } finally { clearTimeout(force); }
  // 主进程也可能先于渲染进程退出，等剩余组成员结束后再删除目录。
  if (group && signalGroup(child.pid, 'SIGKILL')) {
    for (let i = 0; i < 60; i++) {
      await sleep(50);
      if (!signalGroup(child.pid, 0)) return;
    }
    throw new Error('浏览器进程组未退出 ' + child.pid);
  }
}

async function run() {
  const exe = browserPath();
  const server = gameServer();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'soccer-tests-'));
  let browser, test;
  const cancel = new AbortController();
  const { signal } = cancel;
  // 信号只取消等待。重复信号也只会进入一次 finally，且不再启动下一组测试。
  function interrupt() {
    process.exitCode = 1;
    cancel.abort();
  }
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    if (signal.aborted) return;
    // Chrome 自行分配调试端口，避免连接用户已打开的页面。
    browser = spawn(exe, [
      '--headless=new', '--no-first-run', '--no-default-browser-check',
      // Windows Edge 默认会启动另一个进程并自行退出，导致临时目录无法回收。
      ...(process.platform === 'win32' ? ['--edge-skip-compat-layer-relaunch'] : []),
      '--user-data-dir=' + profile, '--remote-debugging-port=0', 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true, detached: process.platform !== 'win32' });
    await once(browser, 'spawn');
    const portFile = path.join(profile, 'DevToolsActivePort');
    let port;
    for (let i = 0; i < 150; i++) {
      if (signal.aborted) return;
      if (browser.exitCode !== null || browser.signalCode) {
        throw new Error('浏览器启动失败 ' + exe + ' (' + (browser.signalCode || browser.exitCode) + ')');
      }
      if (fs.existsSync(portFile)) {
        const candidate = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
        // 端口文件可能早于首个页面出现。
        if (candidate) {
          const pages = await fetch('http://127.0.0.1:' + candidate + '/json/list', { signal: AbortSignal.timeout(1000) })
            .then(res => res.json()).catch(() => []);
          if (pages.some(target => target.type === 'page')) {
            port = candidate;
            break;
          }
        }
      }
      await sleep(100);
    }
    if (!port) throw new Error('等待浏览器调试端口超时，请检查 CHROME_PATH');
    const env = { ...process.env, GAME_HTTP_PORT: String(server.address().port), GAME_CDP_PORT: String(port) };
    for (const file of ['smoke.cjs', 'test-match-formats.cjs', 'test-skill-mode.cjs', 'test-gamepad.cjs']) {
      if (signal.aborted) return;
      console.log('\n--- ' + file + ' ---');
      test = spawn(process.execPath, [path.join(__dirname, file)], { env, stdio: 'inherit', timeout: 120000 });
      const [code, reason] = await once(test, 'exit', { signal });
      if (code !== 0) {
        console.error(file + ' 失败 (' + (reason || code) + ')');
        process.exitCode = 1;
      }
    }
  } catch (err) {
    if (!signal.aborted || err.name !== 'AbortError') throw err;
  } finally {
    server.close();
    const results = await Promise.allSettled([stopChild(test), stopChild(browser, true)]);
    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('子进程清理失败', result.reason);
        process.exitCode = 1;
      }
    }
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      .catch(err => { console.error('清理测试目录失败', err); process.exitCode = 1; });
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

run().catch(err => { console.error(err); process.exitCode = 1; });
