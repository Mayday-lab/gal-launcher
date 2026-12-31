// 启动无头 Chrome 并连上它（调试端口在工具环境里可用）。供 ui-test.mjs 使用
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { attach, sleep } from './cdp.mjs';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

export async function openChrome({ width = 1280, height = 800, dpr = 1.5, outDir } = {}) {
  const port = 9400 + Math.floor(Math.random() * 400);
  const udd = mkdtempSync(path.join(tmpdir(), 'ui-test-'));
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${udd}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb',
    '--allow-file-access-from-files', `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore' });
  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      target = await r.json();
    } catch { await sleep(150); }
  }
  if (!target) { chrome.kill(); throw new Error('Chrome 没有起来'); }
  const page = await attach(target.webSocketDebuggerUrl, { outDir });
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  page.close = () => { try { page.close(); } catch {} chrome.kill(); };
  page.kill = () => chrome.kill();
  return page;
}
