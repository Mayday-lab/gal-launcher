// 自测版专用：在真实窗口里把主要流程跑一遍，结果交给后端写成文件。
// 由 Rust 以“初始化脚本”的方式注入。前端一行不改：只有“系统选择框”被自测版的后端换成预设结果
// （selftest_set_pick / selftest_set_asset），其余命令（添加、封面、主题、重命名、移除、启动）全部走真实后端。
(() => {
  const R = { steps: [], errors: [], done: false };
  window.__SELFTEST = R;
  const real = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);

  window.addEventListener('error', e => R.errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', e => R.errors.push('unhandled: ' + String(e.reason)));

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const step = (name, ok, detail) => R.steps.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
  const click = el => { if (!el) throw new Error('元素不存在'); el.click(); };
  const hover = el => el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const rightClick = el => {
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  };
  const waitFor = async (fn, ms) => {
    for (let t = 0; t < (ms || 5000); t += 100) { if (fn()) return true; await sleep(100); }
    return false;
  };
  const setPick = p => real('selftest_set_pick', { pick: JSON.stringify(p) });
  const pick = async p => {
    await setPick(p);
    click($('.theme.is-active [data-add]'));
    await sleep(800);
  };
  const state = () => real('get_state');
  const byExe = (s, tail) => s.games.find(x => x.exe.toLowerCase().endsWith(tail.toLowerCase()));
  const active = () => $('.theme.is-active').dataset.theme;
  const imgOf = sel => { const i = $(sel); return i ? { w: i.naturalWidth, h: i.naturalHeight, ok: i.complete } : null; };
  const bgOn = () => { const e = $('.film-bg__img.is-on'); return e ? e.style.backgroundImage : ''; };
  const loadImg = src => new Promise(r => { const i = new Image(); i.onload = () => r(i.naturalWidth); i.onerror = () => r(0); i.src = src; });
  // 右键菜单按文字点
  const ctxClick = async label => {
    const ok = await (async () => {
      const b = $$('#ctx button').find(x => x.textContent.includes(label));
      if (!b) return false;
      b.click();
      return true;
    })();
    if (!ok) throw new Error('右键菜单里没有「' + label + '」');
    await sleep(700);
  };
  const finish = async () => {
    if (R.done) return;
    R.done = true;
    try { await real('selftest_report', { text: JSON.stringify(R) }); } catch (e) { /* 写不出去就没办法了 */ }
  };

  // 第二次启动（带 GAL_SELFTEST_RESTART）：只检查重启后数据还在
  async function runRestart() {
    await waitFor(() => $('.theme-film') && $('.theme-film').children.length > 3, 8000);
    const s = await state();
    step('重启后：游戏列表还在（11 个）', s.games.length === 11, s.games.map(x => x.title));
    step('重启后：主题保持', s.theme === 'film' && active() === 'film', s.theme);
    step('重启后：最近玩过的排最前', !!s.games[0] && s.games[0].title === '樱色季节' && s.games[0].lastPlayed > 0, s.games[0] || null);
    step('重启后：片名与“上次游玩”', !!$('#filmInfo .film-title') && $('#filmInfo .film-title').textContent === '樱色季节' && /上次游玩/.test($('#filmInfo .film-meta').textContent), $('#filmInfo .film-meta') ? $('#filmInfo .film-meta').textContent : null);
    step('重启后：改名和移除的结果还在', s.games.some(x => x.title === '改名后的游戏') && !s.games.some(x => x.title === 'MultipleExe'));
    await waitFor(() => { const i = $('.film-frame img'); return i && i.complete && i.naturalWidth > 0; }, 5000);
    const img = imgOf('.film-frame img');
    step('重启后：封面重新加载', img && img.w === 1280, img);
    const g2 = s.games.find(x => x.title === '樱色季节');
    step('重启后：放映厅背景还是当前封面的映射', !!g2 && bgOn().includes('cover.localhost/' + g2.id), bgOn().slice(0, 80));
    step('重启后：留白背景和遮罩保持', s.hasListBg && s.listMask === 40 && (await loadImg('http://cover.localhost/bg?v=' + s.listBgKey)) === 1280, { hasListBg: s.hasListBg, listMask: s.listMask });
    step('重启后：放映厅背景清晰度保持 85%', s.filmClarity === 85 && $('.theme-film').style.getPropertyValue('--film-blur') === '4.5px', { filmClarity: s.filmClarity, blur: $('.theme-film').style.getPropertyValue('--film-blur') });
    step('重启后：没有封面的游戏仍是文字封面', !!$('.film-frame .cover--text'));
  }

  async function run() {
    const info = await real('selftest_info');
    const td = info.td;
    const g1 = td + '\\[汉化硬盘版] 星屑的约定 Ver1.05\\game.exe';
    const g2 = td + '\\樱色季节\\start.exe';
    const g3 = td + '\\NoCoverGame\\play.exe';
    const g4 = td + '\\MultipleExe\\game_bin.exe';
    const customCover = td + '\\MultipleExe\\package.png';
    const listBg = td + '\\樱色季节\\data\\bg01.png';

    await waitFor(() => $('.theme-film') && $('.theme-film').children.length > 3, 8000);
    let s = await state();
    step('界面加载完成', !!$('.theme-film') && Array.isArray(s.games));
    step('初始为空状态', s.games.length === 0 && $$('.theme.is-empty').length === 3, s.games.length);
    step('默认主题是放映厅', active() === 'film', active());
    step('左上角没有主题名和键盘提示', !$('.film-brand, .film-reel, .list-brand, .list-count, .list-hint, .dream-brand, .dream-count'));
    step('放映厅背景默认清晰度 60%（模糊 12px）', $('.theme-film').style.getPropertyValue('--film-blur') === '12.0px', $('.theme-film').style.getPropertyValue('--film-blur'));

    await pick({ exe: g1 });
    step('游戏 1 出现在片带上', await waitFor(() => $$('.film-frame').length === 1), { toast: $('#toast').textContent });
    s = await state();
    step('游戏 1：标题清理、封面识别', !!s.games[0] && s.games[0].title === '星屑的约定' && s.games[0].hasCover && s.games[0].coverW === 600 && s.games[0].coverH === 800, s.games[0] || null);
    step('游戏 1：片名与主程序名', !!$('#filmInfo .film-title') && $('#filmInfo .film-title').textContent === '星屑的约定' && $('#filmInfo .film-sub').textContent === 'game.exe');
    await waitFor(() => { const i = $('.film-frame img'); return i && i.complete && i.naturalWidth > 0; }, 5000);
    let img = imgOf('.film-frame img');
    step('游戏 1：封面加载成功', img && img.ok && img.w === 600 && img.h === 800, img);
    step('游戏 1：竖图在横版片格里完整显示', !!$('.film-frame .cover--img') && $('.film-frame .cover--img').classList.contains('is-contain'));
    step('游戏 1：放映厅背景是它的封面的模糊映射', bgOn().includes('cover.localhost/' + s.games[0].id), bgOn().slice(0, 80));

    await pick({ exe: g2 });
    await waitFor(() => $$('.film-frame').length === 2 && $$('.film-frame img')[0] && $$('.film-frame img')[0].complete && $$('.film-frame img')[0].naturalWidth > 0, 5000);
    img = imgOf('.film-frame img');
    step('游戏 2：子目录里的横版封面', img && img.w === 1280, img);

    await pick({ exe: g3 });
    step('游戏 3：没有封面时用文字封面', await waitFor(() => $$('.film-frame').length === 3) && !!$('.film-frame .cover--text'));
    step('游戏 3：背景退回配色渐变', !bgOn().includes('url('), bgOn().slice(0, 60));

    await setPick({ choose: { dir: td + '\\MultipleExe', candidates: [
      { path: g4, name: 'game_bin.exe', rel: '', size: 4001024 },
      { path: td + '\\MultipleExe\\launcher.exe', name: 'launcher.exe', rel: '', size: 11024 },
    ] } });
    click($('.theme-film [data-add]'));
    await sleep(700);
    step('游戏 4：多个候选主程序时弹出选择框', $('#modal').classList.contains('is-on') && $$('#modal .modal__list button').length === 2);
    click($('#modal .modal__list button[data-k="0"]'));
    step('游戏 4：从选择框添加成功', await waitFor(() => $$('.film-frame').length === 4));
    await pick({ exe: g1 });
    step('重复添加时提示且不新增', $('#toast').textContent.includes('已经在列表里') && $$('.film-frame').length === 4);

    // 放映厅：背景清晰度滑块
    click($('#filmBgBtn'));
    await sleep(400);
    step('放映厅：点“背景”打开清晰度面板', $('#filmBgPanel').classList.contains('is-on'));
    const fslider = $('#filmClarity');
    fslider.value = 85;
    fslider.dispatchEvent(new Event('input', { bubbles: true }));
    fslider.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(800);
    s = await state();
    step('放映厅：清晰度调到 85% 并写入配置', s.filmClarity === 85 && $('.theme-film').style.getPropertyValue('--film-blur') === '4.5px', { saved: s.filmClarity, blur: $('.theme-film').style.getPropertyValue('--film-blur'), label: $('#filmClarityVal').textContent });
    step('放映厅：调完清晰度面板仍然开着', $('#filmBgPanel').classList.contains('is-on'));
    click($('#filmBgBtn'));
    await sleep(300);

    click($('#themeSwitch button[data-theme="list"]'));
    await sleep(900);
    s = await state();
    step('切到留白并写入配置', active() === 'list' && s.theme === 'list', s.theme);
    step('留白：后添加的排在前面', $$('.lrow__t').map(e => e.textContent).join('|') === 'MultipleExe|NoCoverGame|樱色季节|星屑的约定', $$('.lrow__t').map(e => e.textContent));
    hover($$('.lrow')[2]);
    await sleep(800);
    step('悬停的行展开', Math.round($$('.lrow')[2].getBoundingClientRect().height) === 196, Math.round($$('.lrow')[2].getBoundingClientRect().height));

    // 留白：上传背景图 + 调遮罩透明度
    click($('#listBgBtn'));
    await sleep(400);
    step('留白：点“背景”打开设置面板', $('#listBgPanel').classList.contains('is-on'));
    await real('selftest_set_asset', { path: listBg });
    click($('#listBgPick'));
    await waitFor(() => $('.theme-list').classList.contains('has-bg'), 6000);
    s = await state();
    step('留白：选择图片后有了背景', s.hasListBg && $('.theme-list').classList.contains('has-bg'), { hasListBg: s.hasListBg });
    step('留白：背景图能加载出来（1280×720）', (await loadImg('http://cover.localhost/bg?v=' + s.listBgKey)) === 1280);
    step('留白：默认遮罩 72%', $('.theme-list').style.getPropertyValue('--list-mask') === '0.72', $('.theme-list').style.getPropertyValue('--list-mask'));
    const slider = $('#listMask');
    slider.value = 40;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(800);
    s = await state();
    step('留白：滑块调到 40% 并写入配置', s.listMask === 40 && $('.theme-list').style.getPropertyValue('--list-mask') === '0.40', { saved: s.listMask, css: $('.theme-list').style.getPropertyValue('--list-mask') });
    step('留白：调完遮罩面板仍然开着', $('#listBgPanel').classList.contains('is-on'));

    click($('#themeSwitch button[data-theme="dream"]'));
    await sleep(900);
    step('切到梦境，4 张封面', active() === 'dream' && $$('.dcard').length === 4);
    const dim = (() => { const cs = $$('.dcard'); const cur = cs[0].getBoundingClientRect(), nxt = cs[1].getBoundingClientRect(), info = $('#dreamInfo').getBoundingClientRect(); return { w: Math.round(cur.width), h: Math.round(cur.height), nextLeft: Math.round(nxt.left), curRight: Math.round(cur.right), cardBottom: Math.round(cur.bottom), infoTop: Math.round(info.top), gap: Math.round(innerHeight - info.bottom) }; })();
    step('梦境：横版封面卡片，当前放大到 520×338', dim.w === 520 && dim.h === 338, dim);
    step('梦境：两侧封面不压住当前封面、标题区不被压住', dim.nextLeft >= dim.curRight - 1 && dim.cardBottom < dim.infoTop, dim);
    step('梦境：底部空白收紧', dim.gap <= 45, dim.gap);
    step('梦境：竖版封面（MultipleExe 600×800）完整显示、两侧模糊衬底', !!$('.dcard[data-i="0"] .cover--img.is-contain') && !!$('.dcard[data-i="0"] img') && $('.dcard[data-i="0"] img').naturalWidth === 600);
    step('梦境：横版封面（樱色季节 1280×720）铺满显示', !!$('.dcard[data-i="2"] .cover--img') && !$('.dcard[data-i="2"] .cover--img').classList.contains('is-contain') && !!$('.dcard[data-i="2"] img') && $('.dcard[data-i="2"] img').naturalWidth === 1280);

    // 自定义封面：给没有封面的 NoCoverGame（梦境里排第二）换一张
    rightClick($$('.dcard')[1]);
    await sleep(300);
    const menu1 = $$('#ctx button').map(b => b.textContent);
    step('右键菜单项齐全', menu1.join('|') === '启动|以管理员身份启动|打开所在文件夹|更换封面…|重命名…|移除…', menu1);
    await real('selftest_set_asset', { path: customCover });
    await ctxClick('更换封面');
    await waitFor(() => $$('.dcard')[1].querySelector('img') && $$('.dcard')[1].querySelector('img').naturalWidth > 0, 5000);
    s = await state();
    const g3v = byExe(s, 'NoCoverGame\\play.exe');
    step('更换封面：生效并标记为自定义封面', g3v.hasCover && g3v.customCover, g3v);
    step('更换封面：新封面在界面里显示（600×800）', imgOf('.dcard[data-i="1"] img') && imgOf('.dcard[data-i="1"] img').w === 600, imgOf('.dcard[data-i="1"] img'));
    rightClick($$('.dcard')[1]);
    await sleep(300);
    step('自定义封面出现“恢复自动封面”', $$('#ctx button').map(b => b.textContent).includes('恢复自动封面'));
    await ctxClick('恢复自动封面');
    await waitFor(() => !($('.dcard[data-i="1"] .cover--img')), 5000);
    s = await state();
    const g3r = byExe(s, 'NoCoverGame\\play.exe');
    step('恢复自动封面：回到文字封面', !!g3r && !g3r.hasCover && !g3r.customCover && !!$('.dcard[data-i="1"] .cover--text'));

    rightClick($$('.dcard')[1]);
    await sleep(300);
    await ctxClick('重命名');
    await sleep(300);
    const input = $('#modalInput');
    step('重命名弹窗带原名', !!input && input.value === 'NoCoverGame');
    if (input) {
      input.value = '改名后的游戏';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    await sleep(800);
    s = await state();
    step('重命名生效', s.games.some(x => x.title === '改名后的游戏'), s.games.map(x => x.title));
    rightClick($$('.dcard')[0]);
    await sleep(300);
    await ctxClick('移除');
    await sleep(300);
    step('移除前有确认框', $('#modal').classList.contains('is-on'));
    click($('#modal .modal__foot button.is-danger'));
    step('移除生效', await waitFor(() => $$('.dcard').length === 3));

    // 真正弹出系统的文件夹选择框（没有预设结果）。外部脚本检测到它出现后会把它关掉，相当于用户点了“取消”
    const dlg = await Promise.race([
      real('pick_folder').then(r => (r ? r.status : 'null'), e => 'error: ' + e),
      sleep(25000).then(() => 'TIMEOUT'),
    ]);
    step('系统文件夹选择框：能弹出，取消后返回 cancelled', dlg === 'cancelled', dlg);

    // 留白：长列表滚动（再添加 8 个游戏，凑够 11 个让列表超出窗口）
    for (let k = 1; k <= 8; k++) {
      await pick({ exe: td + '\\scroll\\Scroll ' + String(k).padStart(2, '0') + '\\play.exe' });
    }
    click($('#themeSwitch button[data-theme="list"]'));
    await sleep(900);
    const lbox = $('#listRows');
    step('留白：11 个游戏时列表内容超出窗口', $$('.lrow').length === 11 && lbox.scrollHeight > lbox.clientHeight + 20, { n: $$('.lrow').length, sh: lbox.scrollHeight, ch: lbox.clientHeight });
    lbox.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true, cancelable: true }));
    await sleep(400);
    step('留白：滚轮向下滚动列表', lbox.scrollTop > 0, lbox.scrollTop);
    lbox.scrollTop = lbox.scrollHeight;
    await sleep(300);
    let lbr = lbox.getBoundingClientRect(), llr = $$('.lrow')[10].getBoundingClientRect();
    step('留白：能滚到最后一行并完整显示', llr.bottom <= lbr.bottom + 2 && llr.top >= lbr.top - 2, { bottom: Math.round(llr.bottom), boxBottom: Math.round(lbr.bottom) });
    hover($$('.lrow')[10]);
    await sleep(1000);
    lbr = lbox.getBoundingClientRect(); llr = $$('.lrow')[10].getBoundingClientRect();
    step('留白：最后一行展开后仍完整留在可视区域', Math.round(llr.height) === 196 && llr.bottom <= lbr.bottom + 2, { h: Math.round(llr.height), bottom: Math.round(llr.bottom), boxBottom: Math.round(lbr.bottom) });

    click($('#themeSwitch button[data-theme="film"]'));
    await sleep(900);
    // 新添加的 8 个游戏排在最前，按标题找到“樱色季节”并把它移到中间
    const g2i = $$('.film-frame').findIndex(f => f.querySelector('.cover__t-main') && f.querySelector('.cover__t-main').textContent === '樱色季节');
    click($$('.film-frame')[g2i]);
    await sleep(900);
    s = await state();
    const g2v = s.games.find(x => x.title === '樱色季节');
    step('点旁边的帧会把它移到中间', $('#filmInfo .film-title').textContent === '樱色季节', $('#filmInfo .film-title').textContent);
    step('放映厅背景跟着换成“樱色季节”的封面', bgOn().includes('cover.localhost/' + g2v.id), bgOn().slice(0, 80));
    const tLaunch = performance.now();
    click($('.film-frame.is-current')); // 启动
    const anim = await waitFor(() => $('#win').classList.contains('is-launching') && $('.theme-film').classList.contains('is-launching'), 15000);
    step('单击当前帧后播放启动动效', anim, { ms: Math.round(performance.now() - tLaunch) });
    // 动效是点击瞬间播的，等后端确认启动成功（写入 lastPlayed）
    let played = null;
    for (let t = 0; t < 15000; t += 200) {
      s = await state();
      played = s.games.find(x => x.title === '樱色季节');
      if (played && played.lastPlayed > 0) break;
      await sleep(200);
    }
    step('启动的是“樱色季节”', !!played && played.lastPlayed > 0, played || null);
  }

  window.addEventListener('DOMContentLoaded', () => {
    if (!window.__TAURI__ || !window.__TAURI__.core || !window.__TAURI__.core.invoke) R.errors.push('没有拿到 __TAURI__.core.invoke');
    real('selftest_info')
      .then(info => (info.restart ? runRestart() : run()))
      .catch(e => R.errors.push('driver: ' + (e && e.stack ? e.stack : e)))
      .then(finish);
  });
})();
