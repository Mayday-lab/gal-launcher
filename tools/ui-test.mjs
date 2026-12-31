// 前端自测：把真实的 ui/ 放进无头 Chrome，用模拟的 window.__TAURI__ 代替后端，验证界面流程
// 用法：node tools/ui-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openChrome } from './chrome.mjs';
import { sleep } from './cdp.mjs';

const root = path.resolve(import.meta.dirname, '..');
const td = path.join(root, 'testdata');
const shots = path.join(root, 'shots');
const url = pathToFileURL(path.join(root, 'ui', 'index.html')).href;

let fails = 0;
const ok = (cond, msg, detail) => {
  if (!cond) fails++;
  const d = detail === undefined ? '' : '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
  console.log((cond ? '  ok   ' : '  FAIL ') + msg + d);
};

const g = (id, title, exe, hasCover, w, h, addedAt) => ({
  id, title, exe: path.join(td, exe), dir: path.dirname(path.join(td, exe)),
  hasCover, coverW: w, coverH: h, coverKey: hasCover ? 111 : null, customCover: false, addedAt, lastPlayed: null,
});
const GAMES = {
  g1: g('g1', '星屑的约定', '[汉化硬盘版] 星屑的约定 Ver1.05\\game.exe', true, 600, 800, 1000),
  g2: g('g2', '樱色季节', '樱色季节\\start.exe', true, 1280, 720, 2000),
  g3: g('g3', 'NoCoverGame', 'NoCoverGame\\play.exe', false, null, null, 3000),
  g4: g('g4', 'MultipleExe', 'MultipleExe\\game_bin.exe', true, 600, 800, 4000),
};
const covers = {
  g1: [path.join(td, '[汉化硬盘版] 星屑的约定 Ver1.05', 'cover.jpg'), 'image/jpeg'],
  g2: [path.join(td, '樱色季节', 'data', 'bg01.png'), 'image/png'],
  g4: [path.join(td, 'MultipleExe', 'package.png'), 'image/png'],
};
const CUSTOM_COVER = path.join(td, 'MultipleExe', 'package.png');
const LIST_BG = path.join(td, '樱色季节', 'data', 'bg01.png');

// 模拟后端：命令名、参数、返回结构都和 Rust 侧一致；状态存在 sessionStorage 里，刷新后还在
const MOCK = `(() => {
  const saved = sessionStorage.getItem('mock-state');
  const S = saved ? JSON.parse(saved) : { theme: 'film', games: [], listMask: 72, hasListBg: false, listBgKey: null, filmClarity: 60 };
  const calls = [], fail = new Set();
  const save = () => sessionStorage.setItem('mock-state', JSON.stringify(S));
  const view = () => ({
    theme: S.theme, listMask: S.listMask, hasListBg: S.hasListBg, listBgKey: S.listBgKey, filmClarity: S.filmClarity,
    games: S.games.slice().sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || b.addedAt - a.addedAt),
  });
  const add = exe => {
    const game = Object.values(window.__GAMES).find(x => x.exe === exe);
    if (!game) throw new Error('未知路径 ' + exe);
    if (S.games.some(x => x.exe === exe)) return { status: 'exists' };
    S.games.push(JSON.parse(JSON.stringify(game))); save();
    return { status: 'added', state: view() };
  };
  window.__MOCK = { S, calls, fail, view };
  window.__GAMES = {};
  window.__PICK = null;
  window.__TAURI__ = { core: { invoke: async (cmd, args) => {
    calls.push({ cmd, args: args || null });
    if (fail.has(cmd)) throw new Error('模拟失败');
    switch (cmd) {
      case 'get_state': return view();
      case 'set_theme': S.theme = args.theme; save(); return view();
      case 'pick_folder': {
        const p = window.__PICK; window.__PICK = null;
        if (!p) return null;
        if (p.exe) return add(p.exe);
        if (p.choose) return { status: 'choose', dir: p.choose.dir, candidates: p.choose.candidates };
        return { status: 'none', dir: p.none };
      }
      case 'pick_exe': return window.__PICK_EXE ? add(window.__PICK_EXE) : null;
      case 'add_game': return add(args.exe);
      case 'remove_game': S.games = S.games.filter(x => x.id !== args.id); save(); return view();
      case 'rename_game': { const x = S.games.find(x => x.id === args.id); if (!x) throw new Error('找不到这个游戏'); x.title = args.title; save(); return view(); }
      case 'reveal_game': return null;
      case 'pick_cover': { const x = S.games.find(x => x.id === args.id); if (!x) throw new Error('找不到这个游戏'); x.hasCover = true; x.customCover = true; x.coverW = 600; x.coverH = 800; x.coverKey = Date.now(); save(); return view(); }
      case 'reset_cover': { const x = S.games.find(x => x.id === args.id); if (!x) throw new Error('找不到这个游戏'); x.hasCover = false; x.customCover = false; x.coverW = null; x.coverH = null; x.coverKey = null; save(); return view(); }
      case 'pick_list_bg': S.hasListBg = true; S.listBgKey = Date.now(); save(); return view();
      case 'clear_list_bg': S.hasListBg = false; S.listBgKey = null; save(); return view();
      case 'set_list_mask': S.listMask = Math.max(0, Math.min(100, args.value)); save(); return view();
      case 'set_film_clarity': S.filmClarity = Math.max(0, Math.min(100, args.value)); save(); return view();
      case 'launch_game': case 'launch_game_admin': { const x = S.games.find(x => x.id === args.id); if (!x) throw new Error('找不到这个游戏'); x.lastPlayed = Date.now(); save(); return null; }
      case 'quit': return null;
      default: throw new Error('未知命令 ' + cmd);
    }
  } } };
})();`;

const page = await openChrome({ outDir: shots });
const ev = expr => page.evaluate(expr);
const cmds = () => ev(`window.__MOCK.calls.map(c => c.cmd)`);
const active = () => ev(`document.querySelector('.theme.is-active').dataset.theme`);
const pick = async p => { await ev(`window.__PICK = ${JSON.stringify(p)}`); await page.click('.theme.is-active [data-add]'); await sleep(1000); };
// 右键菜单按文字点
const ctxClick = async label => {
  const done = await ev(`(() => { const b = Array.from(document.querySelectorAll('#ctx button')).find(x => x.textContent.includes(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`);
  if (!done) throw new Error('右键菜单里没有「' + label + '」');
  await sleep(700);
};
const bgOn = () => ev(`(() => { const e = document.querySelector('.film-bg__img.is-on'); return e ? e.style.backgroundImage : null; })()`);

try {
  // 图片请求（http://cover.localhost/<id 或 bg>）由测试脚本直接返回对应的图片文件
  await page.on('Fetch.requestPaused', p => {
    const key = new URL(p.request.url).pathname.slice(1);
    const c = covers[key];
    if (!c) return page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 404 });
    page.send('Fetch.fulfillRequest', {
      requestId: p.requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: c[1] }],
      body: fs.readFileSync(c[0]).toString('base64'),
    });
  });
  await page.send('Fetch.enable', { patterns: [{ urlPattern: 'http://cover.localhost/*' }] });
  await page.onNewDocument(MOCK);
  await page.navigate(url);
  await sleep(1500);

  console.log('== 空状态与界面精简');
  ok(await ev(`['film','list','dream'].every(t => document.querySelector('.theme-' + t).classList.contains('is-empty'))`), '三套主题都显示空状态');
  ok(await active() === 'film', '默认主题是放映厅');
  ok(await ev(`!document.querySelector('.film-brand, .film-reel, .list-brand, .list-count, .list-hint, .dream-brand, .dream-count')`), '左上角的主题名、计数、键盘提示都已去掉');
  ok(await ev(`document.querySelector('.film-head').textContent.replace(/\\s+/g,'')`) === '背景＋添加游戏', '放映厅页眉只有“背景”和“添加游戏”', await ev(`document.querySelector('.film-head').textContent.replace(/\\s+/g,'')`));
  ok(await ev(`document.querySelector('.list-head').textContent.replace(/\\s+/g,'')`) === '背景＋添加游戏', '留白页眉只剩“背景”和“添加游戏”');
  ok(await ev(`document.querySelector('.dream-head').textContent.trim()`) === '＋ 添加游戏', '梦境页眉只剩“添加游戏”');
  await page.shot('ui-01-empty.png');

  console.log('== 添加游戏与封面');
  await ev(`window.__GAMES = ${JSON.stringify(GAMES)}`);
  await pick({ exe: GAMES.g1.exe });
  ok(await ev(`document.querySelectorAll('.film-frame').length`) === 1, '游戏 1 出现在片带上');
  ok(await ev(`document.querySelector('#filmInfo .film-title').textContent`) === '星屑的约定', '片名正确');
  ok(await ev(`document.querySelector('#filmInfo .film-sub').textContent`) === 'game.exe', '副标题显示主程序名');
  let img = await ev(`(() => { const i = document.querySelector('.film-frame img'); return i ? { w: i.naturalWidth, h: i.naturalHeight, ok: i.complete } : null; })()`);
  ok(img && img.ok && img.w === 600 && img.h === 800, '竖版封面加载成功（600×800）', img);
  ok(await ev(`document.querySelector('.film-frame .cover--img').classList.contains('is-contain')`), '竖图在横版片格里完整显示');
  ok((await bgOn() || '').includes('cover.localhost/g1'), '放映厅背景用的是当前游戏的封面', await bgOn());
  ok(await ev(`document.querySelector('.theme-film').style.getPropertyValue('--film-blur')`) === '12.0px', '放映厅背景默认清晰度 60%（模糊 12px，比之前的 30px 清楚）', await ev(`document.querySelector('.theme-film').style.getPropertyValue('--film-blur')`));

  await pick({ exe: GAMES.g2.exe });
  img = await ev(`(() => { const i = document.querySelectorAll('.film-frame img')[0]; return i ? { w: i.naturalWidth, ok: i.complete } : null; })()`);
  ok(img && img.ok && img.w === 1280, '横版封面加载成功（1280×720）', img);
  ok(await ev(`!document.querySelectorAll('.film-frame .cover--img')[0].classList.contains('is-contain')`), '横图在横版片格里铺满');

  await pick({ exe: GAMES.g3.exe });
  ok(await ev(`document.querySelectorAll('.film-frame').length`) === 3 && await ev(`!!document.querySelector('.film-frame .cover--text')`), '没有封面的游戏用文字封面');
  ok(!(await bgOn() || '').includes('url('), '没有封面的游戏：背景退回配色渐变', await bgOn());
  await page.shot('ui-02-film.png');

  await ev(`window.__PICK = ${JSON.stringify({ choose: { dir: path.join(td, 'MultipleExe'), candidates: [
    { path: GAMES.g4.exe, name: 'game_bin.exe', rel: '', size: 4001024 },
    { path: path.join(td, 'MultipleExe', 'launcher.exe'), name: 'launcher.exe', rel: '', size: 11024 },
  ] } })}`);
  await page.click('.theme-film [data-add]');
  await sleep(700);
  ok(await ev(`document.querySelector('#modal').classList.contains('is-on') && document.querySelectorAll('#modal .modal__list button').length === 2`), '多个候选主程序时弹出选择框');
  await page.shot('ui-03-choose.png');
  await page.click('#modal .modal__list button[data-k="0"]');
  await sleep(1000);
  ok(await ev(`document.querySelectorAll('.film-frame').length`) === 4, '从选择框里选中后游戏 4 出现在列表');
  ok((await bgOn() || '').includes('cover.localhost/g4'), '新添加的游戏成为当前，背景跟着换', await bgOn());
  await pick({ exe: GAMES.g1.exe });
  ok(await ev(`document.querySelector('#toast').textContent.includes('已经在列表里')`) && await ev(`document.querySelectorAll('.film-frame').length`) === 4, '重复添加时提示且不新增');

  console.log('== 放映厅背景随选中切换');
  await page.wheel(100); // g4 → g3（无封面）
  await sleep(500);
  ok(await ev(`document.querySelector('#filmInfo .film-title').textContent`) === 'NoCoverGame' && !(await bgOn() || '').includes('url('), '滚到无封面的游戏：背景是配色渐变');
  await page.wheel(100); // g3 → g2
  await sleep(600);
  ok(await ev(`document.querySelector('#filmInfo .film-title').textContent`) === '樱色季节' && (await bgOn() || '').includes('cover.localhost/g2'), '滚到“樱色季节”：背景换成它的封面', await bgOn());
  await sleep(1200);
  const bgInfo = await ev(`(() => { const e = document.querySelector('.film-bg__img.is-on'); const cs = getComputedStyle(e); return { filter: cs.filter, op: cs.opacity }; })()`);
  ok(/blur/.test(bgInfo.filter) && /sepia/.test(bgInfo.filter) && +bgInfo.op > 0.9, '背景经过模糊 + 复古暖褐处理', bgInfo);
  ok(await ev(`!!document.querySelector('.film-flicker') && !!document.querySelector('.film-grain') && !!document.querySelector('.film-light')`), '复古氛围层都在（暖色光晕、颗粒、暗角）');
  await page.shot('ui-02b-film-bg.png');

  console.log('== 放映厅：背景清晰度可调');
  await page.click('#filmBgBtn');
  await sleep(400);
  ok(await ev(`document.querySelector('#filmBgPanel').classList.contains('is-on')`), '点“背景”打开清晰度面板');
  await page.shot('ui-02c-film-panel.png');
  await ev(`(() => { const s = document.querySelector('#filmClarity'); s.value = 90; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(700);
  ok(await ev(`window.__MOCK.S.filmClarity`) === 90, '滑块调到 90% 后写入配置', await ev(`window.__MOCK.S.filmClarity`));
  ok(await ev(`document.querySelector('.theme-film').style.getPropertyValue('--film-blur')`) === '3.0px' && await ev(`document.querySelector('#filmClarityVal').textContent`) === '90%', '清晰度即时生效（模糊从 12px 降到 3px）');
  ok(await ev(`document.querySelector('#filmBgPanel').classList.contains('is-on')`), '调完清晰度面板仍然开着');
  await page.shot('ui-02d-film-clear.png');
  await page.click('#filmBgBtn');
  await sleep(300);
  ok(await ev(`!document.querySelector('#filmBgPanel').classList.contains('is-on')`), '再点“背景”收起面板');

  console.log('== 主题切换');
  await page.click('#themeSwitch button[data-theme="list"]');
  await sleep(900);
  ok(await active() === 'list', '切到留白');
  ok(await ev(`Array.from(document.querySelectorAll('.lrow__t')).map(e => e.textContent).join('|')`) === 'MultipleExe|NoCoverGame|樱色季节|星屑的约定', '留白：后添加的排在前面');
  ok((await cmds()).includes('set_theme'), '切换时调用了 set_theme');
  await page.hover('.lrow[data-i="2"]');
  await sleep(800);
  ok(await ev(`Math.round(document.querySelector('.lrow[data-i="2"]').getBoundingClientRect().height)`) === 196, '悬停的行展开');
  await page.shot('ui-04-list.png');

  console.log('== 留白：背景图与遮罩透明度');
  ok(await ev(`!document.querySelector('.theme-list').classList.contains('has-bg')`), '默认没有自定义背景');
  await page.click('#listBgBtn');
  await sleep(400);
  ok(await ev(`document.querySelector('#listBgPanel').classList.contains('is-on')`), '点“背景”打开设置面板');
  await page.shot('ui-04b-list-panel.png');
  covers.bg = [LIST_BG, 'image/png'];
  await page.click('#listBgPick');
  await sleep(1200);
  ok(await ev(`window.__MOCK.S.hasListBg && document.querySelector('.theme-list').classList.contains('has-bg')`), '选择图片后留白有了背景');
  ok((await ev(`getComputedStyle(document.querySelector('#listBg')).backgroundImage`)).includes('cover.localhost/bg'), '背景图通过 cover 协议加载');
  ok(await ev(`(() => { const i = new Image(); return new Promise(r => { i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = 'http://cover.localhost/bg?v=' + window.__MOCK.S.listBgKey; }); })()`) === 1280, '背景图片本身能加载出来');
  ok(await ev(`document.querySelector('.theme-list').style.getPropertyValue('--list-mask')`) === '0.72', '遮罩默认 72%');
  // 拖动滑块到 30%
  await ev(`(() => { const s = document.querySelector('#listMask'); s.value = 30; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(700);
  ok(await ev(`window.__MOCK.S.listMask`) === 30, '滑块改到 30% 后写入配置', await ev(`window.__MOCK.S.listMask`));
  ok(await ev(`document.querySelector('.theme-list').style.getPropertyValue('--list-mask')`) === '0.30' && await ev(`document.querySelector('#listMaskVal').textContent`) === '30%', '遮罩透明度即时生效');
  await page.shot('ui-04c-list-bg.png');
  // 调完滑块面板仍然开着，可以直接接着操作
  ok(await ev(`document.querySelector('#listBgPanel').classList.contains('is-on')`), '调完遮罩后设置面板仍然开着');
  await page.click('#listBgClear');
  await sleep(900);
  ok(await ev(`!window.__MOCK.S.hasListBg && !document.querySelector('.theme-list').classList.contains('has-bg')`), '移除背景后回到纯纸色');

  await page.click('#themeSwitch button[data-theme="dream"]');
  await sleep(900);
  ok(await active() === 'dream' && await ev(`document.querySelectorAll('.dcard').length`) === 4, '切到梦境，4 张封面');
  ok(await ev(`document.querySelector('#dreamInfo .dream-title').textContent`) === 'MultipleExe', '梦境：当前是排第一的游戏');

  console.log('== 梦境：展示区尺寸');
  const dim = await ev(`(() => { const cs = document.querySelectorAll('.dcard'); const cur = cs[0].getBoundingClientRect(), nxt = cs[1].getBoundingClientRect(); const info = document.querySelector('#dreamInfo').getBoundingClientRect(); return { w: cur.width, h: cur.height, top: cur.top, bottom: cur.bottom, nextLeft: nxt.left, curRight: cur.right, infoTop: info.top, infoBottom: info.bottom, vh: innerHeight }; })()`);
  ok(dim.w > 500 && dim.h > 320 && dim.w > dim.h, '梦境封面改为横版，当前封面放大到 520×338', { w: Math.round(dim.w), h: Math.round(dim.h) });
  ok(dim.nextLeft >= dim.curRight - 1, '两侧封面不压住当前封面', { nextLeft: Math.round(dim.nextLeft), curRight: Math.round(dim.curRight) });
  ok(dim.bottom < dim.infoTop, '封面（含倒影）不压住底部标题区', { cardBottom: Math.round(dim.bottom), infoTop: Math.round(dim.infoTop) });
  ok(dim.infoBottom > dim.vh - 70, '底部信息区贴近底边，空白收紧', { gap: Math.round(dim.vh - dim.infoBottom) });
  ok(await ev(`(() => { const i = document.querySelector('.dcard.is-current img'); return i ? { w: i.naturalWidth, h: i.naturalHeight, ok: i.complete } : null; })()`).then(i => i && i.ok && i.w === 600), '梦境：竖版封面（600×800）也能完整加载显示');
  ok(await ev(`document.querySelector('.dcard.is-current .cover--img').classList.contains('is-contain')`), '梦境：竖版封面在横版卡片里完整显示（两侧用模糊封面衬底）');
  ok(await ev(`(() => { const cs = document.querySelectorAll('.dcard'); return Array.from(cs).some(c => { const cov = c.querySelector('.cover--img'); return cov && !cov.classList.contains('is-contain') && c.querySelector('img').complete && c.querySelector('img').naturalWidth > 0; }); })()`), '梦境：横版封面在横版卡片里铺满显示');
  await page.shot('ui-05-dream.png');
  await page.key('1');
  await sleep(700);
  ok(await active() === 'film', '数字键 1 切回放映厅');
  await page.click('#themeSwitch button[data-theme="dream"]');
  await sleep(700);

  console.log('== 右键菜单：更换封面 / 恢复自动封面');
  await page.rightClick('.dcard[data-i="1"]'); // NoCoverGame（排第二），当前没有封面
  await sleep(400);
  const labels = await ev(`Array.from(document.querySelectorAll('#ctx button')).map(b => b.textContent)`);
  ok(labels.join('|') === '启动|以管理员身份启动|打开所在文件夹|更换封面…|重命名…|移除…', '菜单项齐全（没有封面时没有“恢复自动封面”）', labels);
  covers.g3 = [CUSTOM_COVER, 'image/png'];
  await ctxClick('更换封面');
  await sleep(1200);
  ok(await ev(`window.__MOCK.S.games.find(x => x.id === 'g3').customCover`), '更换封面后标记为自定义封面');
  ok(await ev(`(() => { const i = document.querySelector('.dcard[data-i="1"] img'); return i ? { w: i.naturalWidth, ok: i.complete } : null; })()`).then(i => i && i.ok && i.w === 600), '新封面在界面里显示出来');
  await page.rightClick('.dcard[data-i="1"]');
  await sleep(400);
  const labels2 = await ev(`Array.from(document.querySelectorAll('#ctx button')).map(b => b.textContent)`);
  ok(labels2.includes('恢复自动封面'), '自定义封面出现“恢复自动封面”', labels2);
  await ctxClick('恢复自动封面');
  await sleep(1000);
  ok(!(await ev(`window.__MOCK.S.games.find(x => x.id === 'g3').hasCover`)) && await ev(`!!document.querySelector('.dcard[data-i="1"] .cover--text')`), '恢复自动封面后回到文字封面');

  console.log('== 右键菜单：重命名 / 移除');
  await page.rightClick('.dcard[data-i="1"]');
  await sleep(400);
  await ctxClick('重命名');
  await sleep(300);
  ok(await ev(`document.querySelector('#modal').classList.contains('is-on') && document.querySelector('#modalInput').value`) === 'NoCoverGame', '重命名弹窗带原名');
  await page.type('改名后的游戏');
  await page.shot('ui-06-rename.png');
  await page.key('Enter');
  await sleep(900);
  ok(await ev(`window.__MOCK.S.games.find(x => x.id === 'g3').title`) === '改名后的游戏', '重命名生效');
  ok(await ev(`document.querySelectorAll('.dcard').length`) === 4, '重命名不影响列表');
  await page.rightClick('.dcard[data-i="0"]');
  await sleep(400);
  await ctxClick('移除');
  await sleep(300);
  ok(await ev(`document.querySelector('#modal').classList.contains('is-on')`), '移除前有确认框');
  await page.click('#modal .modal__foot button.is-danger');
  await sleep(900);
  ok(await ev(`document.querySelectorAll('.dcard').length`) === 3 && await ev(`!window.__MOCK.S.games.some(x => x.id === 'g4')`), '移除生效');

  console.log('== 启动');
  await page.click('#themeSwitch button[data-theme="film"]');
  await sleep(800);
  await page.wheel(100); // 滚两格，把“星屑的约定”移到中间
  await sleep(400);
  await page.wheel(100);
  await sleep(1000);
  ok(await ev(`document.querySelector('#filmInfo .film-title').textContent`) === '星屑的约定', '滚轮把“星屑的约定”移到了中间');
  ok((await bgOn() || '').includes('cover.localhost/g1'), '背景也换成了“星屑的约定”的封面', await bgOn());
  await page.click('.film-frame.is-current');
  await sleep(450);
  ok((await cmds()).filter(c => c === 'launch_game').length === 1, '单击当前帧调用了 launch_game');
  ok(await ev(`document.querySelector('#win').classList.contains('is-launching') && document.querySelector('.theme-film').classList.contains('is-launching')`), '播放启动动效');
  await page.shot('ui-07-launch.png');
  await sleep(2100);
  ok((await cmds()).filter(c => c === 'quit').length === 1, '动效结束后调用 quit 退出启动器');

  console.log('== 刷新后');
  await page.reload();
  await sleep(1500);
  ok(await ev(`document.querySelectorAll('.film-frame').length`) === 3, '刷新后游戏列表还在（模拟后端持久化）');
  ok(await active() === 'film', '刷新后主题保持');
  ok(await ev(`document.querySelector('#filmInfo .film-meta').textContent`) === '上次游玩 刚刚', '启动过的游戏显示“上次游玩 刚刚”');
  ok(await ev(`document.querySelector('#filmInfo .film-title').textContent`) === '星屑的约定', '最近玩过的排在最前');

  console.log('== 管理员启动与启动失败');
  await page.rightClick('.film-frame.is-current');
  await sleep(400);
  await ctxClick('以管理员身份启动');
  await sleep(500);
  ok((await cmds()).filter(c => c === 'launch_game_admin').length === 1, '“以管理员身份启动”调用了 launch_game_admin');
  ok(await ev(`document.querySelector('#win').classList.contains('is-launching')`), '管理员启动成功后播放动效');
  await sleep(2200);
  ok((await cmds()).filter(c => c === 'quit').length === 1, '管理员启动后同样自动退出');
  await page.reload();
  await sleep(1500);
  await ev(`window.__MOCK.fail.add('launch_game')`);
  await page.click('.film-frame.is-current');
  await sleep(800);
  ok(await ev(`document.querySelector('#toast').textContent.includes('启动失败')`), '启动失败时给出提示');
  ok((await cmds()).filter(c => c === 'quit').length === 0 && await ev(`!document.querySelector('#win').classList.contains('is-launching')`), '失败时不退出、不播动效');

  console.log('== 留白：长列表滚动');
  const extras = Array.from({ length: 14 }, (_, k) => ({
    id: 'x' + k, title: '测试游戏 ' + String(k + 1).padStart(2, '0'),
    exe: path.join(td, 'NoCoverGame', 'play.exe'), dir: path.join(td, 'NoCoverGame'),
    hasCover: false, coverW: null, coverH: null, coverKey: null, customCover: false, addedAt: 5000 + k, lastPlayed: null,
  }));
  await ev(`(() => { const S = window.__MOCK.S; S.games.push(...${JSON.stringify(extras)}); sessionStorage.setItem('mock-state', JSON.stringify(S)); })()`);
  await page.reload();
  await sleep(1500);
  await page.click('#themeSwitch button[data-theme="list"]');
  await sleep(900);
  const box = await ev(`(() => { const b = document.querySelector('#listRows'); return { sh: b.scrollHeight, ch: b.clientHeight, top: b.scrollTop, count: document.querySelectorAll('.lrow').length }; })()`);
  ok(box.count === 17 && box.sh > box.ch + 100, '留白：17 个游戏时列表内容超出窗口、可以滚动', box);
  ok(box.top === 0, '留白：初始在顶部');
  await page.wheel(400);
  await sleep(400);
  const top1 = await ev(`document.querySelector('#listRows').scrollTop`);
  ok(top1 > 0, '留白：滚轮向下滚动列表', top1);
  await ev(`(() => { const b = document.querySelector('#listRows'); b.scrollTop = b.scrollHeight; })()`);
  await sleep(400);
  const lastInfo = await ev(`(() => { const b = document.querySelector('#listRows').getBoundingClientRect(); const rows = document.querySelectorAll('.lrow'); const r = rows[rows.length - 1].getBoundingClientRect(); return { visible: r.bottom <= b.bottom + 2 && r.top >= b.top - 2, bottom: Math.round(r.bottom), boxBottom: Math.round(b.bottom) }; })()`);
  ok(lastInfo.visible, '留白：能滚到最后一行并完整显示', lastInfo);
  await page.hover('.lrow[data-i="16"]');
  await sleep(1000);
  const lastExp = await ev(`(() => { const b = document.querySelector('#listRows').getBoundingClientRect(); const rows = document.querySelectorAll('.lrow'); const r = rows[rows.length - 1].getBoundingClientRect(); return { h: Math.round(r.height), visible: r.bottom <= b.bottom + 2 && r.top >= b.top - 2, bottom: Math.round(r.bottom), boxBottom: Math.round(b.bottom) }; })()`);
  ok(lastExp.h === 196 && lastExp.visible, '留白：最后一行展开后仍完整留在可视区域（自动上滚）', lastExp);
  await page.shot('ui-08-list-scroll.png');

  ok(page.errors.length === 0, '页面没有 JS 报错', page.errors.join(' | '));
} catch (e) {
  fails++;
  console.log('  FAIL 自测中断：' + e.message);
  try {
    console.log('  诊断: ' + await ev(`JSON.stringify({ calls: window.__MOCK && window.__MOCK.calls, toast: document.querySelector('#toast').textContent, frames: document.querySelectorAll('.film-frame').length, active: document.querySelector('.theme.is-active') && document.querySelector('.theme.is-active').dataset.theme })`));
  } catch {}
}
page.kill();
console.log(fails ? `\n${fails} 项未通过` : '\n全部通过');
process.exit(fails ? 1 : 0);
