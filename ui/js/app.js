(function () {
  'use strict';
  const T = window.__TAURI__;
  const invoke = T && T.core && T.core.invoke ? T.core.invoke : null;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const THEMES = ['film', 'list', 'dream'];

  const win = $('#win'), wrap = $('#winWrap'), toastEl = $('#toast'), modalEl = $('#modal'), ctxEl = $('#ctx');
  let GAMES = [];
  let theme = 'film';
  let busy = false;
  let listMask = 72;
  let hasListBg = false;
  let listBgKey = null;
  let filmClarity = 60;
  const sel = { film: 0, list: -1, dream: 0 };
  const N = () => GAMES.length;
  const call = (cmd, args) => (invoke ? invoke(cmd, args) : Promise.reject(new Error('未在启动器里运行')));

  // 固定种子的伪随机数：梦境主题的星点、放映厅的划痕每次启动都长一个样
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- 窗口按 1280×800 设计，等比缩放 ---------- */
  function fit() {
    const s = Math.min(innerWidth / 1280, innerHeight / 800);
    wrap.style.width = 1280 * s + 'px';
    wrap.style.height = 800 * s + 'px';
    win.style.transform = 'scale(' + s + ')';
  }
  addEventListener('resize', fit);

  /* ---------- 小提示 ---------- */
  let toastTimer = 0;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), ms || 2600);
  }

  /* ---------- 封面 ---------- */
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  // 没有封面时，按名字算一组稳定的颜色
  function palette(id) {
    const h = hash(id) % 360;
    return ['hsl(' + h + ',38%,15%)', 'hsl(' + ((h + 24) % 360) + ',42%,34%)', 'hsl(' + ((h + 40) % 360) + ',72%,80%)'];
  }
  // WebView2 在 Windows 上只拦截 http://<协议名>.localhost/ 这种形式的请求，写成 cover:// 会被浏览器直接拒绝
  const coverUrl = g => 'http://cover.localhost/' + g.id + '?v=' + (g.coverKey || 0);
  const bgUrl = () => 'http://cover.localhost/bg?v=' + (listBgKey || 0);
  function coverHTML(g, cls) {
    const p = palette(g.id);
    const vars = '--c1:' + p[0] + ';--c2:' + p[1] + ';--c3:' + p[2];
    const title = '<div class="cover__t"><span class="cover__t-main">' + esc(g.title) + '</span><span class="cover__t-sub"></span></div>';
    if (!g.hasCover) return '<div class="cover cover--text ' + cls + '" style="' + vars + '">' + title + '</div>';
    const wide = cls.indexOf('cover--wide') >= 0, tall = cls.indexOf('cover--tall') >= 0;
    const ar = g.coverW && g.coverH ? g.coverW / g.coverH : 1.6;
    const contain = wide ? (ar < 1.15 || ar > 2.25) : tall ? ar > 1.55 : false; // 比例差太多就完整显示（两侧用模糊封面衬底），避免把人脸裁掉
    const url = coverUrl(g);
    return '<div class="cover cover--img ' + cls + (contain ? ' is-contain' : '') + '" style="' + vars + ';--img:url(\'' + url + '\')">' +
      '<img src="' + url + '" alt="" draggable="false">' + title + '</div>';
  }
  // 封面文件读不到（游戏被挪走等）就退回文字封面
  document.addEventListener('error', e => {
    const img = e.target;
    if (img.tagName !== 'IMG') return;
    const c = img.closest('.cover');
    if (c && c.classList.contains('cover--img')) { c.classList.remove('cover--img', 'is-contain'); c.classList.add('cover--text'); }
  }, true);

  function relTime(ts) {
    if (!ts) return '还没玩过';
    const s = Math.max(0, Date.now() - ts) / 1000, m = s / 60, h = m / 60, d = h / 24;
    if (m < 2) return '刚刚';
    if (m < 60) return Math.floor(m) + ' 分钟前';
    if (h < 24) return Math.floor(h) + ' 小时前';
    if (d < 2) return '昨天';
    if (d < 14) return Math.floor(d) + ' 天前';
    if (d < 60) return Math.floor(d / 7) + ' 周前';
    if (d < 365) return Math.floor(d / 30) + ' 个月前';
    return '很久以前';
  }
  const meta = g => (g.lastPlayed ? '上次游玩 ' + relTime(g.lastPlayed) : '还没玩过');
  const exeName = g => g.exe.split(/[\\/]/).pop();
  const sizeText = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

  /* ---------- 通用：滚轮节流、拖拽切换、文字切换动效 ---------- */
  let lastWheel = 0;
  function wheelStep(e, fn) {
    e.preventDefault();
    if (busy || N() === 0) return;
    const now = performance.now();
    if (now - lastWheel < 150) return;
    lastWheel = now;
    fn(Math.sign(e.deltaY) || 1);
  }
  function dragStep(sec, fn) {
    let drag = null;
    sec.addEventListener('mousedown', e => { if (!e.target.closest('button') && !e.target.closest('.list-bgpanel')) drag = { x: e.clientX, moved: 0 }; });
    addEventListener('mousemove', e => { if (drag) drag.moved = Math.max(drag.moved, Math.abs(e.clientX - drag.x)); });
    addEventListener('mouseup', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, moved = drag.moved;
      drag = null;
      if (moved > 40 && !busy && N() > 0) fn(-Math.sign(dx));
    });
  }
  function swapText(root, silent) {
    if (silent) return;
    $$(root + ' > *').forEach((el, k) => {
      el.style.animationDelay = k * 55 + 'ms';
      el.classList.remove('swap');
      void el.offsetWidth;
      el.classList.add('swap');
    });
  }
  const EMPTY = '<div class="empty"><b>还没有游戏</b><span>点右上角「＋ 添加游戏」，选中游戏所在的文件夹</span></div>';

  /* ---------- 方案 B · 放映厅 ---------- */
  let filmBgOn = 0;
  function buildFilm() {
    const sec = $('.theme-film');
    sec.innerHTML =
      '<div class="film-bg" id="filmBg"><div class="film-bg__img" id="filmBgA"></div><div class="film-bg__img" id="filmBgB"></div></div>' +
      '<div class="film-light"></div><div class="film-flicker"></div><div class="film-grain"></div>' +
      '<header class="film-head"><button class="film-bgbtn" id="filmBgBtn">背景</button><button class="film-add" data-add>＋ 添加游戏</button></header>' +
      '<div class="film-bgpanel" id="filmBgPanel">' +
        '<div class="film-bgpanel__label"><span>背景清晰度</span><b id="filmClarityVal">' + filmClarity + '%</b></div>' +
        '<input type="range" id="filmClarity" min="0" max="100" step="1" value="' + filmClarity + '" aria-label="背景清晰度">' +
        '<div class="film-bgpanel__hint">越清晰越能看清封面，越模糊越像放映机的光晕。</div>' +
      '</div>' +
      '<div class="film-strip" id="filmStrip"></div><div class="film-info" id="filmInfo"></div><div class="film-ticks" id="filmTicks"></div>' + EMPTY +
      '<div class="film-zoom" id="filmZoom"></div><div class="film-flash"></div><div class="film-burn"></div><div class="film-end" id="filmEnd"></div>';
    sec.addEventListener('wheel', e => wheelStep(e, d => filmSet(sel.film + d)), { passive: false });
    dragStep(sec, d => filmSet(sel.film + d));
    const fpanel = $('#filmBgPanel'), fbtn = $('#filmBgBtn');
    fbtn.addEventListener('click', e => {
      e.stopPropagation();
      const on = !fpanel.classList.contains('is-on');
      fpanel.classList.toggle('is-on', on);
      fbtn.classList.toggle('is-on', on);
    });
    fpanel.addEventListener('mousedown', e => e.stopPropagation());
    const fslider = $('#filmClarity');
    fslider.addEventListener('input', () => { filmClarity = clamp(+fslider.value || 0, 0, 100); applyFilmClarity(); });
    fslider.addEventListener('change', () => {
      call('set_film_clarity', { value: filmClarity }).then(s => {
        filmClarity = s.filmClarity;
        applyFilmClarity();
      }, err => toast('保存清晰度失败：' + err, 4000));
    });
    $('#filmStrip').addEventListener('click', e => {
      const f = e.target.closest('.film-frame');
      if (!f || busy) return;
      const i = +f.dataset.i;
      if (i === sel.film) launch(i); else filmSet(i);
    });
    $('#filmInfo').addEventListener('click', () => launch(sel.film));
  }
  function fillFilm() {
    $('.theme-film').classList.toggle('is-empty', N() === 0);
    $('#filmStrip').innerHTML = GAMES.map((g, i) => '<div class="film-frame" data-i="' + i + '">' + coverHTML(g, 'cover--wide') + '</div>').join('');
    $('#filmTicks').innerHTML = GAMES.map(() => '<i></i>').join('');
    filmBgOn = 0;
    $('#filmBgA').classList.remove('is-on');
    $('#filmBgB').classList.remove('is-on');
    filmSet(clamp(sel.film, 0, Math.max(0, N() - 1)), true);
  }
  // 背景清晰度 → 模糊 / 亮度 / 饱和度 / 泛黄程度
  function applyFilmClarity() {
    const c = clamp(filmClarity, 0, 100);
    const el = $('.theme-film');
    el.style.setProperty('--film-blur', ((100 - c) * 0.30).toFixed(1) + 'px');
    el.style.setProperty('--film-bright', (0.42 + c * 0.0030).toFixed(2));
    el.style.setProperty('--film-sat', (0.52 + c * 0.0040).toFixed(2));
    el.style.setProperty('--film-sepia', Math.max(0, 0.60 - c * 0.0040).toFixed(2));
    const v = $('#filmClarityVal'), s = $('#filmClarity');
    if (v) v.textContent = c + '%';
    if (s && +s.value !== c) s.value = c;
  }
  // 背景换成当前封面的模糊映射：两层交叉淡化；没有封面就用该游戏的配色
  function filmSetBg(g) {
    const layers = [$('#filmBgA'), $('#filmBgB')];
    const cur = layers[filmBgOn], next = layers[1 - filmBgOn];
    const p = palette(g.id);
    const grad = 'radial-gradient(72% 72% at 50% 38%, ' + p[1] + ', ' + p[0] + ' 78%)';
    next.style.backgroundImage = g.hasCover ? "url('" + coverUrl(g) + "'), " + grad : grad;
    next.classList.add('is-on');
    cur.classList.remove('is-on');
    filmBgOn = 1 - filmBgOn;
  }
  function filmSet(i, silent) {
    if (N() === 0) { $('#filmInfo').innerHTML = ''; return; }
    i = clamp(i, 0, N() - 1);
    sel.film = i;
    const g = GAMES[i];
    filmSetBg(g);
    $('#filmStrip').style.transform = 'translateX(' + -(2000 + i * 416 + 200) + 'px)';
    $$('.film-frame').forEach((f, k) => f.classList.toggle('is-current', k === i));
    $('#filmInfo').innerHTML =
      '<h2 class="film-title">' + esc(g.title) + '</h2><p class="film-sub">' + esc(exeName(g)) + '</p>' +
      '<p class="film-meta">' + meta(g) + '</p><div class="film-play"><i>▶</i>单击放映</div>';
    swapText('#filmInfo', silent);
    $$('#filmTicks i').forEach((t, k) => t.classList.toggle('is-on', k === i));
  }

  /* ---------- 方案 C · 留白 ---------- */
  function buildList() {
    const sec = $('.theme-list');
    sec.innerHTML =
      '<div class="list-bg" id="listBg"></div>' +
      '<header class="list-head"><button class="list-bgbtn" id="listBgBtn">背景</button><button class="list-add" data-add>＋ 添加游戏</button></header>' +
      '<div class="list-bgpanel" id="listBgPanel">' +
        '<div class="list-bgpanel__row"><button class="is-primary" id="listBgPick">选择图片…</button><button id="listBgClear">移除</button></div>' +
        '<div class="list-bgpanel__label"><span>遮罩透明度</span><b id="listMaskVal">' + listMask + '%</b></div>' +
        '<input type="range" id="listMask" min="0" max="100" step="1" value="' + listMask + '" aria-label="遮罩透明度">' +
        '<div class="list-bgpanel__hint">遮罩越不透明，文字越清楚；越透明，背景图越明显。</div>' +
      '</div>' +
      '<div class="list-rows" id="listRows"></div>' + EMPTY +
      '<div class="list-launch"><div class="list-launch__bar"><i></i></div><div class="list-launch__t" id="listEnd"></div></div>';
    const rows = $('#listRows');
    rows.addEventListener('mouseover', e => {
      const r = e.target.closest('.lrow');
      if (r && !busy) listFocus(+r.dataset.i);
    });
    rows.addEventListener('mouseleave', () => { if (!busy) listFocus(-1); });
    rows.addEventListener('click', e => {
      const r = e.target.closest('.lrow');
      if (r) launch(+r.dataset.i);
    });
    // 留白：滚轮在主题任意位置都能上下滚动列表（内容超出窗口时）
    sec.addEventListener('wheel', e => {
      if (busy || N() === 0) return;
      const box = $('#listRows');
      if (box.scrollHeight > box.clientHeight + 1) {
        e.preventDefault();
        box.scrollTop += e.deltaY;
      }
    }, { passive: false });
    const panel = $('#listBgPanel'), btn = $('#listBgBtn');
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const on = !panel.classList.contains('is-on');
      panel.classList.toggle('is-on', on);
      btn.classList.toggle('is-on', on);
    });
    panel.addEventListener('mousedown', e => e.stopPropagation());
    $('#listBgPick').addEventListener('click', () => {
      call('pick_list_bg').then(apply, err => toast('选择背景失败：' + err, 4200));
    });
    $('#listBgClear').addEventListener('click', () => {
      call('clear_list_bg').then(apply, err => toast('移除背景失败：' + err, 4200));
    });
    const slider = $('#listMask');
    slider.addEventListener('input', () => { listMask = clamp(+slider.value || 0, 0, 100); applyListMask(); });
    slider.addEventListener('change', () => {
      // 只同步状态，不重建界面：面板保持打开，拖动滑块不会被打断
      call('set_list_mask', { value: listMask }).then(s => {
        listMask = s.listMask; hasListBg = s.hasListBg; listBgKey = s.listBgKey;
        applyListBg();
      }, err => toast('保存遮罩失败：' + err, 4000));
    });
  }
  function applyListMask() {
    $('.theme-list').style.setProperty('--list-mask', (listMask / 100).toFixed(2));
    const v = $('#listMaskVal'), s = $('#listMask');
    if (v) v.textContent = listMask + '%';
    if (s && +s.value !== listMask) s.value = listMask;
    const c = $('#listBgClear');
    if (c) c.disabled = !hasListBg;
  }
  function applyListBg() {
    const el = $('#listBg');
    $('.theme-list').classList.toggle('has-bg', hasListBg);
    if (el) el.style.backgroundImage = hasListBg ? "url('" + bgUrl() + "')" : '';
    applyListMask();
  }
  function fillList() {
    $('.theme-list').classList.toggle('is-empty', N() === 0);
    $('#listRows').innerHTML = GAMES.map((g, i) =>
      '<div class="lrow" data-i="' + i + '" style="--i:' + i + '"><span class="lrow__no">' + pad(i + 1) + '</span>' +
      '<span class="lrow__t">' + esc(g.title) + '</span><span class="lrow__m">' + relTime(g.lastPlayed) + '</span>' +
      '<div class="lrow__cover">' + coverHTML(g, 'cover--wide') + '</div><div class="lrow__line"></div></div>').join('');
    sel.list = -1;
    listFocus(-1);
  }
  function listFocus(i) {
    $$('.lrow').forEach((r, k) => r.classList.toggle('is-focus', k === i));
    $('#listRows').classList.toggle('has-focus', i >= 0);
    sel.list = i;
    // 用方向键或悬停选中时，把这一行滚进可视区域（展开动画结束后再校正一次）
    if (i >= 0) {
      const row = $$('.lrow')[i];
      if (row) {
        row.scrollIntoView({ block: 'nearest' });
        setTimeout(() => { if (sel.list === i && !busy) row.scrollIntoView({ block: 'nearest' }); }, 580);
      }
    }
  }
  function listMove(d) {
    if (N() === 0) return;
    const i = sel.list;
    listFocus(i < 0 ? (d > 0 ? 0 : N() - 1) : clamp(i + d, 0, N() - 1));
  }

  /* ---------- 方案 D · 梦境 ---------- */
  let fxRaf = 0;
  function buildDream() {
    const sec = $('.theme-dream');
    const r = rng(7);
    let stars = '';
    for (let i = 0; i < 36; i++) {
      const sz = (0.8 + r() * r() * 2.4).toFixed(1);
      stars += '<i style="left:' + (r() * 100).toFixed(1) + '%;top:' + (r() * 100).toFixed(1) + '%;width:' + sz + 'px;height:' + sz + 'px;--d:' +
        (2.5 + r() * 4).toFixed(1) + 's;--dl:' + (-r() * 5).toFixed(1) + 's"></i>';
    }
    sec.innerHTML =
      '<div class="dream-bg"><i class="b1"></i><i class="b2"></i><i class="b3"></i></div><div class="dream-stars">' + stars + '</div>' +
      '<header class="dream-head"><button class="dream-add" data-add>＋ 添加游戏</button></header>' +
      '<div class="dream-flow" id="dreamFlow"></div><div class="dream-info" id="dreamInfo"></div>' + EMPTY +
      '<canvas class="dream-fx" id="dreamFx" width="1280" height="800"></canvas><div class="dream-launch" id="dreamLaunch"></div>';
    sec.addEventListener('wheel', e => wheelStep(e, d => dreamSet(sel.dream + d)), { passive: false });
    dragStep(sec, d => dreamSet(sel.dream + d));
    $('#dreamFlow').addEventListener('click', e => {
      const c = e.target.closest('.dcard');
      if (!c || busy) return;
      const i = +c.dataset.i;
      if (i === sel.dream) launch(i); else dreamSet(i);
    });
    $('#dreamInfo').addEventListener('click', () => launch(sel.dream));
  }
  function fillDream() {
    $('.theme-dream').classList.toggle('is-empty', N() === 0);
    $('#dreamFlow').innerHTML = GAMES.map((g, i) => '<div class="dcard" data-i="' + i + '" style="--i:' + i + '">' + coverHTML(g, 'cover--wide cover--sm') + '</div>').join('');
    dreamSet(clamp(sel.dream, 0, Math.max(0, N() - 1)), true);
  }
  function flowT(d) {
    const s = Math.sign(d), a = Math.min(Math.abs(d), 4);
    if (a === 0) return 'translate3d(0,0,0) rotateY(0deg) scale(1.3)';
    if (a === 1) return 'translate3d(' + s * 462 + 'px,0,-240px) rotateY(' + -s * 52 + 'deg) scale(1)';
    if (a === 2) return 'translate3d(' + s * 700 + 'px,0,-420px) rotateY(' + -s * 64 + 'deg) scale(.96)';
    return 'translate3d(' + s * (700 + (a - 2) * 140) + 'px,0,' + (-420 - (a - 2) * 150) + 'px) rotateY(' + -s * 68 + 'deg) scale(.94)';
  }
  function dreamSet(i, silent) {
    if (N() === 0) { $('#dreamInfo').innerHTML = ''; return; }
    i = clamp(i, 0, N() - 1);
    sel.dream = i;
    const g = GAMES[i];
    $$('.dcard').forEach((c, k) => {
      const d = k - i, a = Math.abs(d);
      c.classList.toggle('is-current', d === 0);
      c.style.transform = flowT(d);
      c.style.zIndex = 10 - a;
      c.style.opacity = a > 3 ? 0 : a === 3 ? 0.4 : 1;
    });
    $('#dreamInfo').innerHTML =
      '<h2 class="dream-title">' + esc(g.title) + '</h2><p class="dream-sub">' + esc(exeName(g)) + '</p>' +
      '<p class="dream-meta">' + meta(g) + '</p><div class="dream-play">单击进入</div>';
    swapText('#dreamInfo', silent);
  }
  function burst(colors) {
    const cv = $('#dreamFx'), ctx = cv.getContext('2d');
    cancelAnimationFrame(fxRaf);
    const ps = [];
    for (let i = 0; i < 140; i++) {
      const a = Math.random() * Math.PI * 2, v = 1.5 + Math.random() * 9;
      ps.push({
        x: 400 + Math.random() * 480, y: 185 + Math.random() * 320,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1.2,
        r: 1 + Math.random() * 2.8, life: 1, d: 0.01 + Math.random() * 0.018,
        c: colors[(Math.random() * colors.length) | 0],
      });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    (function tick() {
      ctx.clearRect(0, 0, 1280, 800);
      let alive = false;
      for (const p of ps) {
        if (p.life <= 0) continue;
        alive = true;
        p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.vx *= 0.986; p.life -= p.d;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (alive) fxRaf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, 1280, 800);
    })();
  }

  /* ---------- 启动：先拉起游戏进程，成功了再播动效，然后退出启动器 ---------- */
  // 点击瞬间就播启动动效（不等系统外壳返回），启动失败时再撤回
  function launchFx(g, i) {
    win.classList.add('is-launching');
    $('.theme-' + theme).classList.add('is-launching');
    if (theme === 'film') {
      const zoom = $('#filmZoom');
      zoom.innerHTML = coverHTML(g, 'cover--wide');
      zoom.style.setProperty('--z', 'translateY(-17.5px) scale(.46875)');
      $('#filmEnd').innerHTML = '正在放映 · <b>' + esc(g.title) + '</b>';
      const f = $$('.film-frame')[i];
      if (f) f.classList.add('is-launching');
    } else if (theme === 'list') {
      $('#listEnd').innerHTML = '正在启动 — <b>' + esc(g.title) + '</b>';
      const r = $$('.lrow')[i];
      if (r) r.classList.add('is-launching');
    } else {
      const p = palette(g.id), ov = $('#dreamLaunch');
      burst([p[2], '#ffffff', p[1], p[2]]);
      ov.style.setProperty('--c1', p[0]);
      ov.style.setProperty('--c2', p[1]);
      ov.innerHTML = '<span>正在进入 · ' + esc(g.title) + '</span>';
      const c = $$('.dcard')[i];
      if (c) c.classList.add('is-launching');
    }
  }
  function cancelLaunchFx() {
    win.classList.remove('is-launching');
    $$('.theme').forEach(t => t.classList.remove('is-launching'));
    $$('.film-frame, .lrow, .dcard').forEach(e => e.classList.remove('is-launching'));
    cancelAnimationFrame(fxRaf);
    const cv = $('#dreamFx');
    if (cv) { const ctx = cv.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, 1280, 800); }
  }
  async function launch(i, admin) {
    const g = GAMES[i];
    if (busy || !g || modalOpen()) return;
    hideCtx();
    busy = true;
    const started = performance.now();
    launchFx(g, i);
    try {
      await call(admin ? 'launch_game_admin' : 'launch_game', { id: g.id });
    } catch (e) {
      cancelLaunchFx();
      busy = false;
      return toast((admin ? '管理员启动失败：' : '启动失败：') + e, 4500);
    }
    // 动效总时长约 1.9 秒；如果启动调用本身花了不少时间，就少等一点
    const remain = Math.max(300, 1900 - (performance.now() - started));
    setTimeout(() => call('quit').catch(() => {}), remain);
  }

  /* ---------- 封面与背景操作 ---------- */
  function pickCover(i) {
    const g = GAMES[i];
    if (!g) return;
    call('pick_cover', { id: g.id }).then(apply, err => toast('更换封面失败：' + err, 4200));
  }
  function resetCover(i) {
    const g = GAMES[i];
    if (!g) return;
    call('reset_cover', { id: g.id }).then(apply, err => toast('恢复封面失败：' + err, 4200));
  }

  /* ---------- 弹窗 ---------- */
  const modalOpen = () => modalEl.classList.contains('is-on');
  function closeModal() {
    modalEl.classList.remove('is-on');
    modalEl.onclick = null;
    modalEl.onkeydown = null;
  }
  // o: { title, sub, hint, list: [[value, name, note]], input, foot: [[label, fn | 'confirm', cls]], onPick, onConfirm }
  function showModal(o) {
    hideCtx();
    modalEl.innerHTML =
      '<div class="modal__box"><div class="modal__title">' + esc(o.title) + '</div>' +
      (o.sub ? '<div class="modal__sub">' + esc(o.sub) + '</div>' : '') +
      (o.hint ? '<div class="modal__hint">' + esc(o.hint) + '</div>' : '') +
      (o.list ? '<div class="modal__list">' + o.list.map((it, k) => '<button data-k="' + k + '"><b>' + esc(it[1]) + '</b><span>' + esc(it[2]) + '</span></button>').join('') + '</div>' : '') +
      (o.input !== undefined ? '<input class="modal__input" id="modalInput" maxlength="80" spellcheck="false">' : '') +
      '<div class="modal__foot">' + o.foot.map((f, k) => '<button data-f="' + k + '" class="' + (f[2] || '') + '">' + esc(f[0]) + '</button>').join('') + '</div></div>';
    if (o.input !== undefined) {
      const inp = $('#modalInput');
      inp.value = o.input;
      setTimeout(() => { inp.focus(); inp.select(); }, 60);
    }
    modalEl.classList.add('is-on');
    modalEl.onclick = e => {
      if (e.target === modalEl) return closeModal();
      const li = e.target.closest('[data-k]');
      if (li) { closeModal(); return o.onPick(+li.dataset.k); }
      const fi = e.target.closest('[data-f]');
      if (fi) {
        const f = o.foot[+fi.dataset.f];
        if (f[1] === 'confirm') {
          const v = $('#modalInput').value.trim();
          if (!v) return;
          closeModal();
          return o.onConfirm(v);
        }
        closeModal();
        return f[1]();
      }
    };
    modalEl.onkeydown = e => {
      if (e.key === 'Escape') { e.stopPropagation(); closeModal(); }
      else if (e.key === 'Enter' && o.input !== undefined) {
        e.stopPropagation();
        const v = $('#modalInput').value.trim();
        if (v) { closeModal(); o.onConfirm(v); }
      }
    };
  }

  /* ---------- 右键菜单 ---------- */
  function hideCtx() {
    ctxEl.classList.remove('is-on');
    ctxEl.onclick = null;
  }
  function showCtx(x, y, items) {
    ctxEl.innerHTML = items.map((it, k) => (it === '-' ? '<hr>' : '<button data-k="' + k + '" class="' + (it[2] || '') + '">' + esc(it[0]) + '</button>')).join('');
    ctxEl.classList.add('is-on');
    const w = ctxEl.offsetWidth, h = ctxEl.offsetHeight;
    ctxEl.style.left = Math.max(8, Math.min(x, 1280 - w - 8)) + 'px';
    ctxEl.style.top = Math.max(8, Math.min(y, 800 - h - 8)) + 'px';
    ctxEl.onclick = e => {
      const b = e.target.closest('[data-k]');
      if (!b) return;
      hideCtx();
      const it = items[+b.dataset.k];
      if (it !== '-') it[1]();
    };
  }
  document.addEventListener('mousedown', e => {
    if (!e.target.closest('#ctx')) hideCtx();
    if (!e.target.closest('#listBgPanel') && !e.target.closest('#listBgBtn')) {
      const p = $('#listBgPanel'), b = $('#listBgBtn');
      if (p) p.classList.remove('is-on');
      if (b) b.classList.remove('is-on');
    }
    if (!e.target.closest('#filmBgPanel') && !e.target.closest('#filmBgBtn')) {
      const p = $('#filmBgPanel'), b = $('#filmBgBtn');
      if (p) p.classList.remove('is-on');
      if (b) b.classList.remove('is-on');
    }
  });
  win.addEventListener('contextmenu', e => {
    e.preventDefault();
    const el = e.target.closest('.film-frame, .lrow, .dcard');
    const i = el ? +el.dataset.i : -1;
    if (!GAMES[i] || busy || modalOpen()) return;
    const r = win.getBoundingClientRect(), sc = r.width / 1280, g = GAMES[i];
    const items = [
      ['启动', () => launch(i)],
      ['以管理员身份启动', () => launch(i, true)],
      ['打开所在文件夹', () => call('reveal_game', { id: g.id }).catch(err => toast('打不开文件夹：' + err))],
      '-',
      ['更换封面…', () => pickCover(i)],
    ];
    if (g.customCover) items.push(['恢复自动封面', () => resetCover(i)]);
    items.push(
      '-',
      ['重命名…', () => showModal({
        title: '重命名', input: g.title,
        foot: [['取消', () => {}], ['确定', 'confirm', 'is-primary']],
        onConfirm: v => call('rename_game', { id: g.id, title: v }).then(apply, err => toast('重命名失败：' + err)),
      })],
      ['移除…', () => showModal({
        title: '从启动器移除？', hint: '「' + g.title + '」只会从列表里消失，不会删除游戏文件。',
        foot: [['取消', () => {}], ['移除', () => call('remove_game', { id: g.id }).then(apply, err => toast('移除失败：' + err)), 'is-danger']],
      }), 'is-danger'],
    );
    showCtx((e.clientX - r.left) / sc, (e.clientY - r.top) / sc, items);
  });

  /* ---------- 添加游戏 ---------- */
  async function run(cmd) {
    if (busy || modalOpen()) return;
    hideCtx();
    let r;
    try { r = await call(cmd); } catch (e) { return toast('打不开选择框：' + e, 4000); }
    if (!r) return; // 用户取消
    if (r.status === 'added') return apply(r.state);
    if (r.status === 'exists') return toast('这个游戏已经在列表里了');
    const manual = [['手动选择 exe…', pickExe], ['取消', () => {}, 'is-primary']];
    if (r.status === 'none') {
      return showModal({ title: '没找到可执行文件', sub: r.dir, hint: '这个文件夹里没有找到 .exe，可以手动选择游戏主程序。', foot: manual });
    }
    showModal({
      title: '选择要启动的程序', sub: r.dir,
      list: r.candidates.map(c => [c.path, c.name, c.rel + ' · ' + sizeText(c.size)]),
      foot: manual,
      onPick: k => addExe(r.candidates[k].path),
    });
  }
  function pickExe() { setTimeout(() => run('pick_exe'), 220); } // 等弹窗淡出再开文件框
  function addExe(path) {
    return call('add_game', { exe: path }).then(r => {
      if (r.status === 'added') apply(r.state); else toast('这个游戏已经在列表里了');
    }, err => toast('添加失败：' + err, 4000));
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-add]')) run('pick_folder'); });

  /* ---------- 主题切换（写进配置，重启后保持） ---------- */
  function setTheme(name, persist) {
    if (busy || THEMES.indexOf(name) < 0) return;
    theme = name;
    win.dataset.theme = name;
    $$('.theme').forEach(t => t.classList.toggle('is-active', t.dataset.theme === name));
    $$('#themeSwitch button').forEach(b => b.classList.toggle('is-on', b.dataset.theme === name));
    if (persist) call('set_theme', { theme: name }).catch(() => {});
  }
  $('#themeSwitch').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b) setTheme(b.dataset.theme, true);
  });
  $('#winClose').addEventListener('click', () => call('quit').catch(() => {}));

  const MOVES = { film: d => filmSet(sel.film + d), list: listMove, dream: d => dreamSet(sel.dream + d) };
  addEventListener('keydown', e => {
    const k = e.key;
    if (modalOpen()) return;
    if (k === 'Escape') { hideCtx(); return; }
    if (busy) return;
    if (k >= '1' && k <= '3') return setTheme(THEMES[+k - 1], true);
    if (k === 'ArrowRight' || k === 'ArrowDown') { MOVES[theme](1); e.preventDefault(); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp') { MOVES[theme](-1); e.preventDefault(); }
    else if (k === 'Enter') {
      const i = theme === 'list' ? sel.list : sel[theme];
      if (i >= 0) { launch(i); e.preventDefault(); }
    }
  });

  /* ---------- 数据 ---------- */
  function apply(state) {
    GAMES = (state && state.games) || [];
    listMask = state && typeof state.listMask === 'number' ? clamp(state.listMask, 0, 100) : 72;
    hasListBg = !!(state && state.hasListBg);
    listBgKey = state && state.listBgKey ? state.listBgKey : null;
    filmClarity = state && typeof state.filmClarity === 'number' ? clamp(state.filmClarity, 0, 100) : 60;
    fillFilm(); fillList(); fillDream();
    applyListBg();
    applyFilmClarity();
    setTheme((state && state.theme) || 'film', false);
  }
  buildFilm(); buildList(); buildDream();
  fit();
  call('get_state').then(apply, err => toast('读取配置失败：' + err, 5000));
})();
