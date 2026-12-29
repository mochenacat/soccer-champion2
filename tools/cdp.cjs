'use strict';
// 极简 CDP 客户端：借助 Node 22 内置 WebSocket 驱动 Edge headless，做自动化验证与截图
const fs = require('fs');

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.events = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve(this));
      ws.addEventListener('error', (err) => reject(err));
      ws.addEventListener('close', (ev) => {
        // 单独等待一个未完成的 Promise 不会阻止 Node 正常退出。
        const error = new Error('CDP 连接已关闭 (' + ev.code + ')');
        reject(error);
        for (const pending of this.pending.values()) pending.reject(error);
        this.pending.clear();
      });
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        } else if (msg.method) {
          this.events.push(msg);
        }
      });
    });
  }

  send(method, params) {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP 未连接: ' + method));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
    });
  }

  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression: expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('evaluate failed: ' + (d.exception && d.exception.description ? d.exception.description : d.text));
    }
    return r.result ? r.result.value : undefined;
  }

  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }

  close() {
    try { this.ws.close(); } catch (err) { /* ignore */ }
  }
}

// 一键测试使用临时端口，仍支持手动启动的 8765 / 9222 环境。
function gameUrl() {
  return 'http://127.0.0.1:' + (process.env.GAME_HTTP_PORT || 8765) + '/index.html?t=' + Date.now();
}

async function connect(port) {
  const p = port || process.env.GAME_CDP_PORT || 9222;
  const res = await fetch('http://127.0.0.1:' + p + '/json/list');
  const list = await res.json();
  const page = list.find((t) => t.type === 'page' && /^https?:/.test(t.url)) || list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  return cdp;
}

async function waitFor(cdp, expr, timeoutMs) {
  const start = Date.now();
  const limit = timeoutMs || 8000;
  while (Date.now() - start < limit) {
    const v = await cdp.evaluate(expr);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('timeout waiting for: ' + expr);
}

module.exports = { CDP, connect, waitFor, gameUrl };
