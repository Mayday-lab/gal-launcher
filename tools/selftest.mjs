// 真实程序自测：运行“自测版”exe。它在真实窗口里把主要流程跑一遍（添加、封面、主题、右键、启动），
// 把结果写成 selftest-report.json，然后像正式版一样在启动游戏后退出。
// 用法：node tools/selftest.mjs
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const td = path.join(root, 'testdata');
const exe = path.join(td, 'gal-launcher-selftest.exe');
const reportFile = path.join(td, 'selftest-report.json');
const report2File = path.join(td, 'selftest-report-restart.json');
const cfgFile = path.join(td, 'selftest-config.json');
const dataDir = path.join(td, 'selftest-webview');
const logFile = path.join(td, '樱色季节', 'launch-log.txt');

for (const f of [reportFile, report2File, cfgFile, logFile]) fs.rmSync(f, { force: true });

// 长列表滚动测试用的 8 个额外游戏（每个文件夹一个假游戏副本）
const scrollRoot = path.join(td, 'scroll');
fs.rmSync(scrollRoot, { recursive: true, force: true });
const fakeSrc = path.join(td, 'NoCoverGame', 'play.exe');
for (let k = 1; k <= 8; k++) {
  const dir = path.join(scrollRoot, 'Scroll ' + String(k).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(fakeSrc, path.join(dir, 'play.exe'));
}

const child = spawn(exe, [], {
  stdio: 'ignore',
  env: { ...process.env, GAL_LAUNCHER_CONFIG: cfgFile, GAL_LAUNCHER_DATA: dataDir, GAL_SELFTEST_OUT: reportFile },
});
// 自测中途会真的弹出系统文件夹选择框；这里等它出现后把它关掉（相当于用户点“取消”）
const closer = spawn('powershell.exe', [
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'tools', 'close-dialog.ps1'),
  '-ProcId', String(child.pid), '-TimeoutSec', '45',
], { stdio: ['ignore', 'pipe', 'pipe'] });
let closerOut = '';
closer.stdout.on('data', d => { closerOut += d; });
closer.stderr.on('data', d => { closerOut += d; });

let fails = 0;
const ok = (cond, msg, detail) => {
  if (!cond) fails++;
  const d = detail === undefined ? '' : '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
  console.log((cond ? '  ok   ' : '  FAIL ') + msg + d);
};

const t0 = Date.now();
while (Date.now() - t0 < 90000 && child.exitCode === null && !fs.existsSync(reportFile)) await sleep(300);
const reportReady = fs.existsSync(reportFile);
// 结果写出来后，启动器会在启动动效结束后自己退出
for (let i = 0; i < 60 && child.exitCode === null; i++) await sleep(250);
if (child.exitCode === null) child.kill();

console.log(`  自测版运行 ${((Date.now() - t0) / 1000).toFixed(1)} 秒，退出码 ${child.exitCode}`);
if (!reportReady) {
  console.log('  没有拿到结果文件：程序可能没能启动（退出码 ' + child.exitCode + '）');
  process.exit(1);
}
const R = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
for (const s of R.steps) ok(s.ok, s.name, s.detail === null ? undefined : s.detail);
ok(R.errors.length === 0, '页面没有 JS 报错', R.errors.join(' | '));
ok(child.exitCode === 0, '启动游戏后启动器自动退出', 'exit=' + child.exitCode);
ok(closerOut.includes('closed:'), '系统文件夹选择框被检测到并关闭', closerOut.trim());

const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim() : '';
ok(log.includes('start.exe') && log.includes('cwd=' + path.join(td, '樱色季节')), '假游戏被拉起，工作目录是游戏文件夹', log);
// 关键：启动器退出后，游戏必须还活着（之前用 CreateProcess 时游戏会被一起带走）
const running = name => { try { return execSync(`tasklist /FI "IMAGENAME eq ${name}" /NH`, { encoding: 'utf8' }).toLowerCase().includes(name.toLowerCase()); } catch { return false; } };
await sleep(800);
ok(running('start.exe'), '启动器退出后，被拉起的游戏仍在运行');
try { execSync('taskkill /F /IM start.exe', { stdio: 'ignore' }); } catch {}

const cfg = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : null;
ok(cfg && cfg.theme === 'film' && cfg.games.length === 11, '配置已写入：主题 film、11 个游戏', cfg && { theme: cfg.theme, games: cfg.games.map(g => g.title) });
ok(cfg && cfg.games.some(g => g.title === '改名后的游戏') && !cfg.games.some(g => g.title === 'MultipleExe'), '配置里是改名后、移除后的结果');
ok(cfg && cfg.games.find(g => g.title === '樱色季节').lastPlayed > 0, '上次游玩时间已记录');
ok(cfg && cfg.list_mask === 40 && typeof cfg.list_bg === 'string' && cfg.list_bg.includes('backgrounds'), '配置里记下了留白背景和遮罩 40%', cfg && { list_mask: cfg.list_mask, list_bg: cfg.list_bg });
ok(cfg && cfg.film_clarity === 85, '配置里记下了放映厅背景清晰度 85%', cfg && cfg.film_clarity);
ok(cfg && cfg.games.find(g => g.title === '改名后的游戏').cover === null, '恢复自动封面后配置里没有封面（回到文字封面）');

// 第二次启动：只检查重启后数据还在
console.log('  —— 重启 ——');
const child2 = spawn(exe, [], {
  stdio: 'ignore',
  env: { ...process.env, GAL_LAUNCHER_CONFIG: cfgFile, GAL_LAUNCHER_DATA: dataDir, GAL_SELFTEST_OUT: report2File, GAL_SELFTEST_RESTART: '1' },
});
const t1 = Date.now();
while (Date.now() - t1 < 60000 && child2.exitCode === null && !fs.existsSync(report2File)) await sleep(300);
if (child2.exitCode === null) child2.kill();
if (!fs.existsSync(report2File)) {
  ok(false, '重启后没有拿到结果文件', 'exit=' + child2.exitCode);
} else {
  const R2 = JSON.parse(fs.readFileSync(report2File, 'utf8'));
  for (const s of R2.steps) ok(s.ok, s.name, s.detail === null ? undefined : s.detail);
  ok(R2.errors.length === 0, '重启后页面没有 JS 报错', R2.errors.join(' | '));
}

console.log(fails ? `\n${fails} 项未通过` : '\n全部通过');
fs.rmSync(scrollRoot, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
