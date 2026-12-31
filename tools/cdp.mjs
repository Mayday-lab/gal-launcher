// DevTools 协议的最小封装：连接到一个已有的调试目标（WebView2 窗口），提供 evaluate / 鼠标键盘 / 截图
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function attach(wsUrl, { outDir } = {}) {
  const ws = new WebSocket(wsUrl);
  await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
  let seq = 0;
  const pending = new Map();
  const errors = [];
  const listeners = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { ok, bad } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) bad(new Error(m.error.message)); else ok(m.result);
    } else if (m.method && listeners.has(m.method)) {
      listeners.get(m.method)(m.params);
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push(m.params.args.map(a => a.value || a.description).join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((ok, bad) => {
    const id = ++seq;
    pending.set(id, { ok, bad });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');

  async function evaluate(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async function shot(name) {
    if (!outDir) throw new Error('没有指定输出目录');
    mkdirSync(outDir, { recursive: true });
    const r = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
    console.log('  saved', name);
  }
  async function center(sel) {
    const c = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!c) throw new Error('找不到元素 ' + sel);
    return c;
  }
  async function mouse(sel, button) {
    const c = await center(sel);
    const p = { x: c.x, y: c.y, button, clickCount: 1 };
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p });
  }
  const click = sel => mouse(sel, 'left');
  const rightClick = sel => mouse(sel, 'right');
  async function hover(sel) {
    const c = await center(sel);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
  }
  async function wheel(dy) {
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 640, y: 400, deltaX: 0, deltaY: dy });
  }
  async function key(k) {
    const code = k.length === 1 ? 'Digit' + k : k;
    const vk = k.length === 1 ? k.charCodeAt(0) : { Enter: 13, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[k];
    const p = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...p });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
  }
  const type = text => send('Input.insertText', { text });
  const onNewDocument = source => send('Page.addScriptToEvaluateOnNewDocument', { source });
  const reload = () => send('Page.reload', { ignoreCache: true });
  const on = (method, fn) => listeners.set(method, fn);
  const navigate = url => send('Page.navigate', { url });
  const close = () => { try { ws.close(); } catch {} };

  return { send, evaluate, shot, click, rightClick, hover, wheel, key, type, onNewDocument, reload, navigate, on, close, errors };
}
