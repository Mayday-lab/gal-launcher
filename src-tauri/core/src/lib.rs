//! 启动器的核心逻辑：记住游戏列表、找封面、启动游戏、读写配置。
//! 这一层不依赖任何界面框架，所以可以脱离窗口单独测试。

use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use windows::core::{BSTR, PCWSTR};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::Foundation::{CloseHandle, HINSTANCE, HWND};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{IShellDispatch2, Shell, ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

pub const THEMES: [&str; 3] = ["film", "list", "dream"];

/* ---------- 数据 ---------- */

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub title: String,
    pub exe: String,
    pub dir: String,
    #[serde(default)]
    pub cover: Option<String>,
    #[serde(default)]
    pub cover_w: Option<u32>,
    #[serde(default)]
    pub cover_h: Option<u32>,
    pub added_at: u64,
    #[serde(default)]
    pub last_played: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Config {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub games: Vec<Game>,
    /// 留白主题的自定义背景图（数据目录里的文件路径）
    #[serde(default)]
    pub list_bg: Option<String>,
    /// 留白主题的纸色遮罩不透明度 0–100
    #[serde(default = "default_mask")]
    pub list_mask: u8,
    /// 放映厅主题的背景清晰度 0–100（越大越清晰，越小越像放映机的光晕）
    #[serde(default = "default_film_clarity")]
    pub film_clarity: u8,
}

fn default_theme() -> String {
    "film".to_string()
}
fn default_mask() -> u8 {
    72
}
fn default_film_clarity() -> u8 {
    60
}

impl Default for Config {
    fn default() -> Self {
        Config { theme: default_theme(), games: Vec::new(), list_bg: None, list_mask: default_mask(), film_clarity: default_film_clarity() }
    }
}

/// 配置文件的读写入口：内存里一份，磁盘上一份
pub struct Store {
    config: Mutex<Config>,
    path: PathBuf,
}

impl Store {
    pub fn open(path: PathBuf) -> Self {
        Store { config: Mutex::new(load_config(&path)), path }
    }

    pub fn new_empty(path: PathBuf) -> Self {
        Store { config: Mutex::new(Config::default()), path }
    }

    pub fn lock(&self) -> Result<MutexGuard<'_, Config>, String> {
        self.config.lock().map_err(|_| "配置被占用，请重试".to_string())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// 发给界面的状态：最近玩过的排在前面
    pub fn view(&self) -> Result<StateView, String> {
        let cfg = self.lock()?;
        Ok(view(&cfg))
    }
}

/// 发给前端的状态：最近玩过的排在前面
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GameView {
    pub id: String,
    pub title: String,
    pub exe: String,
    pub dir: String,
    pub has_cover: bool,
    pub cover_w: Option<u32>,
    pub cover_h: Option<u32>,
    /// 封面文件的修改时间（毫秒），前端拿它做缓存键，换了封面立刻生效
    pub cover_key: Option<u64>,
    /// 封面是不是用户自己选的（是的话可以“恢复自动封面”）
    pub custom_cover: bool,
    pub added_at: u64,
    pub last_played: Option<u64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StateView {
    pub theme: String,
    pub games: Vec<GameView>,
    pub has_list_bg: bool,
    pub list_bg_key: Option<u64>,
    pub list_mask: u8,
    pub film_clarity: u8,
}

fn file_key(path: &str) -> Option<u64> {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

fn is_custom_cover(path: &str) -> bool {
    Path::new(path)
        .parent()
        .and_then(|p| p.file_name())
        .map(|n| n.eq_ignore_ascii_case("covers"))
        .unwrap_or(false)
}

pub fn view(cfg: &Config) -> StateView {
    let mut games: Vec<GameView> = cfg
        .games
        .iter()
        .map(|g| GameView {
            id: g.id.clone(),
            title: g.title.clone(),
            exe: g.exe.clone(),
            dir: g.dir.clone(),
            has_cover: g.cover.as_ref().map(|p| Path::new(p).is_file()).unwrap_or(false),
            cover_w: g.cover_w,
            cover_h: g.cover_h,
            cover_key: g.cover.as_ref().filter(|p| Path::new(p).is_file()).and_then(|p| file_key(p)),
            custom_cover: g.cover.as_ref().map(|p| is_custom_cover(p)).unwrap_or(false),
            added_at: g.added_at,
            last_played: g.last_played,
        })
        .collect();
    games.sort_by(|a, b| {
        b.last_played
            .unwrap_or(0)
            .cmp(&a.last_played.unwrap_or(0))
            .then(b.added_at.cmp(&a.added_at))
    });
    let bg_ok = cfg.list_bg.as_ref().filter(|p| Path::new(p).is_file());
    StateView {
        theme: cfg.theme.clone(),
        games,
        has_list_bg: bg_ok.is_some(),
        list_bg_key: bg_ok.and_then(|p| file_key(p)),
        list_mask: cfg.list_mask.min(100),
        film_clarity: cfg.film_clarity.min(100),
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Candidate {
    pub path: String,
    pub name: String,
    pub rel: String,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum PickResult {
    Added { state: StateView },
    Exists,
    Choose { dir: String, candidates: Vec<Candidate> },
    None { dir: String },
    Cancelled,
}

/* ---------- 小工具 ---------- */

/// 毫秒时间戳：同一秒内先后添加的两个游戏也能分出先后
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn fnv1a(s: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{:016x}", h)
}

pub fn load_config(path: &Path) -> Config {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_config(path: &Path, cfg: &Config) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("无法创建配置目录：{e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("无法写入配置：{e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("无法保存配置：{e}"))
}

/* ---------- 找主程序 ---------- */

fn is_junk_exe(name: &str) -> bool {
    let n = name.to_lowercase();
    const PREFIXES: [&str; 12] = [
        "unins", "uninstall", "setup", "install", "config", "setting", "vcredist", "dxsetup", "directx", "dotnet", "unarc", "sfx",
    ];
    PREFIXES.iter().any(|p| n.starts_with(p)) || n == "arc.exe" || n == "arc_x64.exe"
}

fn is_skipped_dir(name: &str) -> bool {
    let n = name.to_lowercase();
    const SKIP: [&str; 15] = [
        "_commonredist", "redist", "redistributable", "directx", "vcredist", "uninstall", "uninstaller", "__macosx", "save", "saves",
        "log", "logs", "temp", "tmp", "backup",
    ];
    SKIP.contains(&n.as_str())
}

/// 游戏文件夹里的候选主程序：先根目录，再一层子目录；同一层里大的排前面
pub fn scan_exes(dir: &Path) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    let mut queue: Vec<(PathBuf, usize, String)> = vec![(dir.to_path_buf(), 0, String::new())];
    let mut i = 0;
    while i < queue.len() {
        let (d, depth, rel) = queue[i].clone();
        i += 1;
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            let p = e.path();
            if ft.is_dir() {
                if depth < 2 && !is_skipped_dir(&name) {
                    let sub = if rel.is_empty() { name } else { format!("{rel}/{name}") };
                    queue.push((p, depth + 1, sub));
                }
            } else if ft.is_file()
                && p.extension().map(|x| x.eq_ignore_ascii_case("exe")).unwrap_or(false)
                && !is_junk_exe(&name)
            {
                let size = e.metadata().map(|m| m.len()).unwrap_or(0);
                out.push(Candidate { path: p.to_string_lossy().into_owned(), name, rel: rel.clone(), size });
            }
        }
    }
    let depth_of = |c: &Candidate| c.rel.matches('/').count();
    out.sort_by(|a, b| depth_of(a).cmp(&depth_of(b)).then(b.size.cmp(&a.size)));
    out
}

/// 用户选了一个文件夹之后：只有一个候选就直接添加，多个就让界面选，没有就提示
pub fn add_from_dir(store: &Store, dir: &Path) -> Result<PickResult, String> {
    let cands = scan_exes(dir);
    match cands.len() {
        0 => Ok(PickResult::None { dir: dir.to_string_lossy().into_owned() }),
        1 => add_game(store, Path::new(&cands[0].path)),
        _ => Ok(PickResult::Choose { dir: dir.to_string_lossy().into_owned(), candidates: cands }),
    }
}

/* ---------- 找封面 ---------- */

fn be16(b: &[u8], o: usize) -> u16 {
    u16::from_be_bytes([b[o], b[o + 1]])
}
fn le16(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}
fn be32(b: &[u8], o: usize) -> u32 {
    u32::from_be_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}
fn le32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

/// 只读文件头拿到图片宽高（png / jpg / gif / bmp / webp），不引入解码库
pub fn image_size(path: &Path) -> Option<(u32, u32)> {
    use std::io::Read;
    let mut f = fs::File::open(path).ok()?;
    let mut head = [0u8; 65536];
    let n = f.read(&mut head).ok()?;
    let b = &head[..n];
    if n < 24 {
        return None;
    }
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some((be32(b, 16), be32(b, 20)));
    }
    if b.starts_with(b"GIF8") {
        return Some((le16(b, 6) as u32, le16(b, 8) as u32));
    }
    if b.starts_with(b"BM") {
        return Some((le32(b, 18), (le32(b, 22) as i32).unsigned_abs()));
    }
    if b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        return match &b[12..16] {
            b"VP8 " => Some(((le16(b, 26) & 0x3FFF) as u32, (le16(b, 28) & 0x3FFF) as u32)),
            b"VP8L" => {
                let v = le32(b, 21);
                Some(((v & 0x3FFF) + 1, ((v >> 14) & 0x3FFF) + 1))
            }
            b"VP8X" => {
                let w = 1 + (b[24] as u32 | (b[25] as u32) << 8 | (b[26] as u32) << 16);
                let h = 1 + (b[27] as u32 | (b[28] as u32) << 8 | (b[29] as u32) << 16);
                Some((w, h))
            }
            _ => None,
        };
    }
    if b[0] == 0xFF && b[1] == 0xD8 {
        let mut o = 2usize;
        while o + 9 < n {
            if b[o] != 0xFF {
                o += 1;
                continue;
            }
            let m = b[o + 1];
            if m == 0xFF {
                o += 1;
                continue;
            }
            if m == 0xD8 || m == 0x01 || (0xD0..=0xD7).contains(&m) {
                o += 2;
                continue;
            }
            if m == 0xD9 {
                break;
            }
            let len = be16(b, o + 2) as usize;
            if len < 2 {
                break;
            }
            if (0xC0..=0xCF).contains(&m) && m != 0xC4 && m != 0xC8 && m != 0xCC {
                return Some((be16(b, o + 7) as u32, be16(b, o + 5) as u32));
            }
            o += 2 + len;
        }
    }
    None
}

/// 在游戏目录（最多两层）里挑一张最像封面的图：文件名带 cover/package/title 等的优先，其次看位置、比例和分辨率
pub fn find_cover(dir: &Path) -> Option<(String, u32, u32)> {
    const EXTS: [&str; 6] = ["jpg", "jpeg", "png", "webp", "bmp", "gif"];
    const GOOD: [&str; 12] = [
        "cover", "package", "title", "poster", "keyart", "key_art", "封面", "包装", "标题", "主视觉", "立绘", "box",
    ];
    const BAD: [&str; 10] = ["bgm", "logo", "icon", "btn", "button", "ui", "thumb", "save", "config", "uninstall"];
    let mut best: Option<(f64, PathBuf, u32, u32)> = None;
    let mut stack = vec![(dir.to_path_buf(), 0usize)];
    let mut seen = 0usize;
    while let Some((d, depth)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > 6000 {
                break;
            }
            let Ok(ft) = e.file_type() else { continue };
            let p = e.path();
            if ft.is_dir() {
                if depth < 2 && !is_skipped_dir(&e.file_name().to_string_lossy()) {
                    stack.push((p, depth + 1));
                }
                continue;
            }
            if !ft.is_file() {
                continue;
            }
            let Some(ext) = p.extension().and_then(|x| x.to_str()) else { continue };
            if !EXTS.iter().any(|x| ext.eq_ignore_ascii_case(x)) {
                continue;
            }
            let Some((w, h)) = image_size(&p) else { continue };
            if w < 300 || h < 300 {
                continue;
            }
            let stem = p.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
            let ar = w as f64 / h as f64;
            let mut score = (w as f64 * h as f64).sqrt() / 10.0;
            if GOOD.iter().any(|k| stem.contains(k)) {
                score += 1000.0;
            }
            if BAD.iter().any(|k| stem.contains(k)) {
                score -= 500.0;
            }
            score += match depth {
                0 => 200.0,
                1 => 80.0,
                _ => 0.0,
            };
            if (0.6..=0.9).contains(&ar) || (1.6..=1.95).contains(&ar) {
                score += 100.0;
            }
            if best.as_ref().map(|b| score > b.0).unwrap_or(true) {
                best = Some((score, p, w, h));
            }
        }
    }
    best.map(|(_, p, w, h)| (p.to_string_lossy().into_owned(), w, h))
}

/// 文件夹名 → 显示名：去掉开头的 [标签] 和结尾的版本号
pub fn clean_title(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    loop {
        let t = s.trim_start();
        let close = match t.chars().next() {
            Some('[') => Some(']'),
            Some('(') => Some(')'),
            Some('【') => Some('】'),
            Some('《') => Some('》'),
            _ => None,
        };
        let Some(c) = close else { break };
        let Some(end) = t.find(c) else { break };
        if end <= 1 {
            break;
        }
        s = t[end + c.len_utf8()..].to_string();
    }
    let b = s.as_bytes();
    let mut cut: Option<usize> = None;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'v' || b[i] == b'V' {
            let prev_ok = i == 0 || !b[i - 1].is_ascii_alphanumeric();
            let mut j = i + 1;
            for kw in ["ersion", "er"] {
                if b[j..].starts_with(kw.as_bytes()) {
                    j += kw.len();
                    break;
                }
            }
            if j < b.len() && b[j] == b'.' {
                j += 1;
            }
            if prev_ok && j < b.len() && b[j].is_ascii_digit() && b[j..].iter().all(|c| c.is_ascii_digit() || *c == b'.') {
                cut = Some(i);
            }
        }
        i += 1;
    }
    if let Some(c) = cut {
        s = s[..c].trim_end().to_string();
    }
    let s = s.trim().to_string();
    if s.is_empty() {
        raw.trim().to_string()
    } else {
        s
    }
}

/* ---------- 对外操作 ---------- */

pub fn add_game(store: &Store, exe: &Path) -> Result<PickResult, String> {
    let exe = std::path::absolute(exe).map_err(|e| format!("无效的路径：{e}"))?;
    if !exe.is_file() {
        return Err(format!("找不到这个文件：{}", exe.display()));
    }
    let dir = exe.parent().ok_or("无效的路径")?.to_path_buf();
    let exe_s = exe.to_string_lossy().into_owned();
    let mut cfg = store.lock()?;
    if cfg.games.iter().any(|g| g.exe.eq_ignore_ascii_case(&exe_s)) {
        return Ok(PickResult::Exists);
    }
    let folder = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| exe_s.clone());
    let (cover, cover_w, cover_h) = match find_cover(&dir) {
        Some((p, w, h)) => (Some(p), Some(w), Some(h)),
        None => (None, None, None),
    };
    cfg.games.push(Game {
        id: fnv1a(&exe_s),
        title: clean_title(&folder),
        exe: exe_s,
        dir: dir.to_string_lossy().into_owned(),
        cover,
        cover_w,
        cover_h,
        added_at: now(),
        last_played: None,
    });
    save_config(store.path(), &cfg)?;
    Ok(PickResult::Added { state: view(&cfg) })
}

pub fn set_theme(store: &Store, theme: &str) -> Result<StateView, String> {
    if !THEMES.contains(&theme) {
        return Err("未知的主题".into());
    }
    let mut cfg = store.lock()?;
    cfg.theme = theme.to_string();
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

pub fn remove_game(store: &Store, id: &str) -> Result<StateView, String> {
    let mut cfg = store.lock()?;
    // 用户自己选的封面是复制进数据目录的，移除游戏时一并清掉
    if let Some(g) = cfg.games.iter().find(|g| g.id == id) {
        if let Some(c) = &g.cover {
            if is_custom_cover(c) {
                let _ = fs::remove_file(c);
            }
        }
    }
    cfg.games.retain(|g| g.id != id);
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

pub fn rename_game(store: &Store, id: &str, title: &str) -> Result<StateView, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("名字不能为空".into());
    }
    let mut cfg = store.lock()?;
    let g = cfg.games.iter_mut().find(|g| g.id == id).ok_or("找不到这个游戏")?;
    g.title = title.to_string();
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

/// 在资源管理器里定位到游戏主程序
pub fn reveal_game(store: &Store, id: &str) -> Result<(), String> {
    let cfg = store.lock()?;
    let g = cfg.games.iter().find(|g| g.id == id).ok_or("找不到这个游戏")?;
    Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", g.exe))
        .spawn()
        .map_err(|e| format!("无法打开资源管理器：{e}"))?;
    Ok(())
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 启动游戏。不直接用 CreateProcess：像 Motrix 这类程序在父进程退出时会跟着退出（已实测），
/// 所以交给系统外壳（资源管理器）来启动，和双击一样，启动器退出后游戏照常运行。
pub fn launch_game(store: &Store, id: &str) -> Result<(), String> {
    shell_launch(store, id, "open")
}

/// 以管理员身份启动游戏（会弹系统的权限确认）
pub fn launch_game_admin(store: &Store, id: &str) -> Result<(), String> {
    shell_launch(store, id, "runas")
}

fn shell_launch(store: &Store, id: &str, verb: &str) -> Result<(), String> {
    let mut cfg = store.lock()?;
    let g = cfg.games.iter_mut().find(|g| g.id == id).ok_or("找不到这个游戏")?;
    let exe = PathBuf::from(&g.exe);
    if !exe.is_file() {
        return Err(format!("主程序不在了：{}", g.exe));
    }
    let dir = PathBuf::from(&g.dir);
    let cwd = if dir.is_dir() { dir } else { exe.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from(".")) };
    // 游戏的工作目录必须是它自己所在的文件夹，否则很多游戏读不到数据
    let exe_s = exe.to_string_lossy().into_owned();
    let dir_s = cwd.to_string_lossy().into_owned();
    // 首选 ShellExecuteEx：同步返回、速度快，和双击一样由系统外壳解析启动
    let result = shell_execute_ex(&exe_s, &dir_s, verb).or_else(|first| {
        // 备用：Shell COM（IShellDispatch2::ShellExecute）
        shell_com_execute(&exe_s, &dir_s, verb).map_err(|second| format!("{first}；备用方式也失败：{second}"))
    });
    if let Err(e) = result {
        return Err(e);
    }
    g.last_played = Some(now());
    save_config(store.path(), &cfg)?;
    Ok(())
}

fn hresult_message(e: &windows::core::Error) -> String {
    let code = e.code().0;
    match code {
        -2147024891 => "拒绝访问（可以在右键菜单里选“以管理员身份启动”）".to_string(), // 0x80070005
        -2147024894 => "找不到文件".to_string(),                                       // 0x80070002
        -2147023673 => "已取消".to_string(),                                           // 0x800704C7
        -2147024809 => "不是有效的可执行文件".to_string(),                              // 0x80070057
        _ => format!("{}（0x{:08X}）", e.message(), code as u32),
    }
}

/// 通过 Shell COM 启动：真正的进程由资源管理器创建，不挂在启动器名下
pub fn shell_com_execute(exe: &str, dir: &str, verb: &str) -> Result<(), String> {
    unsafe {
        let init = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        // Shell.Application 是进程内组件（shell32.dll），它的 ShellExecute 会把启动请求转交给资源管理器
        let shell: Result<IShellDispatch2, _> = CoCreateInstance(&Shell, None, CLSCTX_INPROC_SERVER);
        let out = match shell {
            Ok(shell) => {
                let args = VARIANT::default();
                let vdir = VARIANT::from(dir);
                let vop = VARIANT::from(verb);
                let vshow = VARIANT::from(1i32); // SW_SHOWNORMAL
                shell
                    .ShellExecute(&BSTR::from(exe), &args, &vdir, &vop, &vshow)
                    .map_err(|e| format!("无法启动：{}", hresult_message(&e)))
            }
            Err(e) => Err(format!("无法连接系统外壳：{}", hresult_message(&e))),
        };
        if init.is_ok() {
            CoUninitialize();
        }
        out
    }
}

/// 进程内 ShellExecuteEx，作为 Shell COM 的备用
pub fn shell_execute_ex(exe: &str, dir: &str, verb: &str) -> Result<(), String> {
    let (verb, file, dir) = (wide(verb), wide(exe), wide(dir));
    let mut info = SHELLEXECUTEINFOW::default();
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    info.hwnd = HWND::default();
    info.lpVerb = PCWSTR(verb.as_ptr());
    info.lpFile = PCWSTR(file.as_ptr());
    info.lpParameters = PCWSTR::null();
    info.lpDirectory = PCWSTR(dir.as_ptr());
    info.nShow = SW_SHOWNORMAL.0;
    info.hInstApp = HINSTANCE::default();
    match unsafe { ShellExecuteExW(&mut info) } {
        Ok(()) => {
            if !info.hProcess.is_invalid() {
                let _ = unsafe { CloseHandle(info.hProcess) };
            }
            Ok(())
        }
        Err(e) => {
            let code = e.code().0 & 0xFFFF;
            let msg = match code {
                1223 => "已取消权限确认".to_string(),
                5 => "拒绝访问（可以在右键菜单里选“以管理员身份启动”）".to_string(),
                2 => "找不到文件".to_string(),
                193 => "不是有效的可执行文件".to_string(),
                _ => e.message().to_string(),
            };
            Err(format!("无法启动：{msg}（错误码 {code}）"))
        }
    }
}

/// 某个游戏的封面文件路径（给 cover:// 协议用）
pub fn cover_path(store: &Store, id: &str) -> Option<String> {
    store.lock().ok()?.games.iter().find(|g| g.id == id).and_then(|g| g.cover.clone())
}

/// 给封面 / 背景协议用：`bg` 返回留白主题的背景图，其余按游戏 id 返回封面
pub fn asset_path(store: &Store, key: &str) -> Option<String> {
    let cfg = store.lock().ok()?;
    if key == "bg" {
        return cfg.list_bg.clone();
    }
    cfg.games.iter().find(|g| g.id == key).and_then(|g| g.cover.clone())
}

/// 数据目录下的 covers 文件夹（用户自定义的封面复制到这里，和游戏文件夹分开）
fn covers_dir(store: &Store) -> PathBuf {
    store.path().parent().map(|p| p.join("covers")).unwrap_or_else(|| PathBuf::from("covers"))
}

/// 换一张自定义封面：把用户选的图片复制到数据目录，并记下宽高
pub fn set_cover(store: &Store, id: &str, src: &Path) -> Result<StateView, String> {
    if !src.is_file() {
        return Err("找不到这张图片".into());
    }
    let ext = src.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).unwrap_or_default();
    if !["jpg", "jpeg", "png", "webp", "bmp", "gif"].contains(&ext.as_str()) {
        return Err("只支持 jpg / png / webp / bmp / gif 图片".into());
    }
    let size = image_size(src);
    let mut cfg = store.lock()?;
    if !cfg.games.iter().any(|g| g.id == id) {
        return Err("找不到这个游戏".into());
    }
    let dir = covers_dir(store);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建封面目录：{e}"))?;
    // 先删掉这个游戏以前的封面文件，避免换了扩展名后留下旧文件
    for old in ["jpg", "jpeg", "png", "webp", "bmp", "gif"] {
        let _ = fs::remove_file(dir.join(format!("{id}.{old}")));
    }
    let dst = dir.join(format!("{id}.{ext}"));
    fs::copy(src, &dst).map_err(|e| format!("无法保存封面：{e}"))?;
    let g = cfg.games.iter_mut().find(|g| g.id == id).ok_or("找不到这个游戏")?;
    g.cover = Some(dst.to_string_lossy().into_owned());
    g.cover_w = size.map(|s| s.0);
    g.cover_h = size.map(|s| s.1);
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

/// 恢复自动封面：丢掉自定义封面，重新在游戏目录里找
pub fn reset_cover(store: &Store, id: &str) -> Result<StateView, String> {
    let mut cfg = store.lock()?;
    let g = cfg.games.iter_mut().find(|g| g.id == id).ok_or("找不到这个游戏")?;
    if let Some(c) = &g.cover {
        if is_custom_cover(c) {
            let _ = fs::remove_file(c);
        }
    }
    let dir = PathBuf::from(&g.dir);
    match find_cover(&dir) {
        Some((p, w, h)) => {
            g.cover = Some(p);
            g.cover_w = Some(w);
            g.cover_h = Some(h);
        }
        None => {
            g.cover = None;
            g.cover_w = None;
            g.cover_h = None;
        }
    }
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

/// 换一张留白主题的背景图
pub fn set_list_bg(store: &Store, src: &Path) -> Result<StateView, String> {
    if !src.is_file() {
        return Err("找不到这张图片".into());
    }
    let ext = src.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).unwrap_or_default();
    if !["jpg", "jpeg", "png", "webp", "bmp", "gif"].contains(&ext.as_str()) {
        return Err("只支持 jpg / png / webp / bmp / gif 图片".into());
    }
    let mut cfg = store.lock()?;
    let dir = store.path().parent().map(|p| p.join("backgrounds")).unwrap_or_else(|| PathBuf::from("backgrounds"));
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建背景目录：{e}"))?;
    for old in ["jpg", "jpeg", "png", "webp", "bmp", "gif"] {
        let _ = fs::remove_file(dir.join(format!("list.{old}")));
    }
    let dst = dir.join(format!("list.{ext}"));
    fs::copy(src, &dst).map_err(|e| format!("无法保存背景图：{e}"))?;
    cfg.list_bg = Some(dst.to_string_lossy().into_owned());
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

/// 去掉留白主题的自定义背景，恢复纯纸色
pub fn clear_list_bg(store: &Store) -> Result<StateView, String> {
    let mut cfg = store.lock()?;
    if let Some(p) = cfg.list_bg.take() {
        let _ = fs::remove_file(p);
    }
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

/// 留白主题的遮罩不透明度 0–100
pub fn set_list_mask(store: &Store, value: u8) -> Result<StateView, String> {
    let mut cfg = store.lock()?;
    cfg.list_mask = value.min(100);
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

/// 放映厅主题的背景清晰度 0–100
pub fn set_film_clarity(store: &Store, value: u8) -> Result<StateView, String> {
    let mut cfg = store.lock()?;
    cfg.film_clarity = value.min(100);
    save_config(store.path(), &cfg)?;
    Ok(view(&cfg))
}

/* ---------- 自测 ---------- */

#[cfg(test)]
mod tests {
    use super::*;

    fn td() -> PathBuf {
        let mut p = PathBuf::from(env!("CARGO_MANIFEST_DIR")); // ...\src-tauri\core
        p.pop(); // ...\src-tauri
        p.pop(); // ...\gal-launcher
        p.join("testdata")
    }

    // 临时文件放在项目的 target 目录下（工具环境里未知程序只能写工作区，不能写系统临时目录）
    fn tmp_dir() -> PathBuf {
        let d = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join("test-tmp");
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn tmp_store(name: &str) -> Store {
        let path = tmp_dir().join(format!("{name}-{}.json", std::process::id()));
        let _ = fs::remove_file(&path);
        Store::new_empty(path)
    }

    #[test]
    fn image_size_reads_headers() {
        let g1 = td().join("[汉化硬盘版] 星屑的约定 Ver1.05");
        assert_eq!(image_size(&g1.join("cover.jpg")), Some((600, 800)));
        let d2 = td().join("樱色季节").join("data");
        assert_eq!(image_size(&d2.join("bg01.png")), Some((1280, 720)));
        assert_eq!(image_size(&d2.join("btn_ok.png")), Some((64, 64)));
        assert_eq!(image_size(&d2.join("logo.png")), Some((400, 120)));
        assert_eq!(image_size(&td().join("MultipleExe").join("package.png")), Some((600, 800)));
        assert_eq!(image_size(&td().join("樱色季节").join("start.exe")), None);
    }

    #[test]
    fn clean_title_strips_tags_and_version() {
        assert_eq!(clean_title("[汉化硬盘版] 星屑的约定 Ver1.05"), "星屑的约定");
        assert_eq!(clean_title("樱色季节"), "樱色季节");
        assert_eq!(clean_title("  Game v2  "), "Game");
        assert_eq!(clean_title("NoCoverGame"), "NoCoverGame");
        assert_eq!(clean_title("TV2"), "TV2");
        assert_eq!(clean_title("【合集】月与狐 ver.1.02"), "月与狐");
    }

    #[test]
    fn scan_exes_skips_installers_and_ranks_by_size() {
        let c = scan_exes(&td().join("樱色季节"));
        assert_eq!(c.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), vec!["start.exe"]);
        let c = scan_exes(&td().join("MultipleExe"));
        assert_eq!(c.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), vec!["game_bin.exe", "launcher.exe"]);
    }

    #[test]
    fn add_from_dir_reacts_to_candidate_count() {
        let st = tmp_store("pick");
        assert!(matches!(add_from_dir(&st, &td().join("NoCoverGame")).unwrap(), PickResult::Added { .. }));
        assert!(matches!(add_from_dir(&st, &td().join("MultipleExe")).unwrap(), PickResult::Choose { ref candidates, .. } if candidates.len() == 2));
        let empty = tmp_dir().join(format!("empty-{}", std::process::id()));
        fs::create_dir_all(&empty).unwrap();
        assert!(matches!(add_from_dir(&st, &empty).unwrap(), PickResult::None { .. }));
        let _ = fs::remove_dir_all(&empty);
        let _ = fs::remove_file(st.path());
    }

    #[test]
    fn find_cover_picks_the_right_image() {
        let (p, w, h) = find_cover(&td().join("[汉化硬盘版] 星屑的约定 Ver1.05")).unwrap();
        assert!(p.ends_with("cover.jpg"));
        assert_eq!((w, h), (600, 800));
        let (p, w, h) = find_cover(&td().join("樱色季节")).unwrap();
        assert!(p.ends_with("bg01.png"));
        assert_eq!((w, h), (1280, 720));
        assert!(find_cover(&td().join("NoCoverGame")).is_none());
    }

    #[test]
    fn add_game_writes_config_and_dedups() {
        let st = tmp_store("add");
        let exe = td().join("樱色季节").join("start.exe");
        assert!(matches!(add_game(&st, &exe).unwrap(), PickResult::Added { .. }));
        assert!(matches!(add_game(&st, &exe).unwrap(), PickResult::Exists));
        assert!(add_game(&st, &td().join("不存在.exe")).is_err());
        let cfg = load_config(st.path());
        assert_eq!(cfg.games.len(), 1);
        assert_eq!(cfg.games[0].title, "樱色季节");
        assert!(cfg.games[0].cover.as_deref().unwrap().ends_with("bg01.png"));
        assert_eq!((cfg.games[0].cover_w, cfg.games[0].cover_h), (Some(1280), Some(720)));
        assert!(cfg.games[0].last_played.is_none());
        assert!(cover_path(&st, &cfg.games[0].id).unwrap().ends_with("bg01.png"));
        assert!(cover_path(&st, "没有这个游戏").is_none());
        let _ = fs::remove_file(st.path());
    }

    #[test]
    fn theme_rename_remove_and_order() {
        let st = tmp_store("edit");
        add_game(&st, &td().join("NoCoverGame").join("play.exe")).unwrap();
        let first = st.view().unwrap().games[0].id.clone();
        std::thread::sleep(std::time::Duration::from_millis(1100)); // 让第二个游戏的添加时间更晚
        add_game(&st, &td().join("樱色季节").join("start.exe")).unwrap();

        assert!(set_theme(&st, "dream").is_ok());
        assert!(set_theme(&st, "shelf").is_err());
        assert_eq!(load_config(st.path()).theme, "dream");

        let v = rename_game(&st, &first, "  新名字  ").unwrap();
        assert!(v.games.iter().any(|g| g.title == "新名字"));
        assert!(rename_game(&st, &first, "   ").is_err());
        assert!(rename_game(&st, "不存在", "x").is_err());

        // 都没玩过：后添加的排前面
        let v = st.view().unwrap();
        assert_eq!(v.games[0].title, "樱色季节");
        assert_eq!(v.games[1].title, "新名字");

        let v = remove_game(&st, &first).unwrap();
        assert_eq!(v.games.len(), 1);
        assert_eq!(load_config(st.path()).games.len(), 1);
        let _ = fs::remove_file(st.path());
    }

    #[test]
    fn launch_sets_cwd_and_records_time() {
        let st = tmp_store("launch");
        let dir = td().join("樱色季节");
        add_game(&st, &dir.join("start.exe")).unwrap();
        let id = st.view().unwrap().games[0].id.clone();
        let log = dir.join("launch-log.txt");
        let _ = fs::remove_file(&log);

        launch_game(&st, &id).unwrap();
        let mut text = String::new();
        for _ in 0..40 {
            if let Ok(t) = fs::read_to_string(&log) {
                text = t;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        let _ = Command::new("taskkill.exe").args(["/F", "/IM", "start.exe"]).output();
        assert!(text.contains("start.exe"), "假游戏没有写出日志: {text}");
        assert!(text.contains(&format!("cwd={}", dir.display())), "工作目录不对: {text}");
        assert!(st.view().unwrap().games[0].last_played.is_some());

        // 主程序不在了：报错而不是崩溃
        st.lock().unwrap().games[0].exe = dir.join("不存在的程序.exe").to_string_lossy().into_owned();
        assert!(launch_game(&st, &id).is_err());
        assert!(launch_game(&st, "不存在的游戏").is_err());
        let _ = fs::remove_file(st.path());
    }

    #[test]
    fn broken_config_falls_back_to_default() {
        let path = tmp_dir().join(format!("broken-{}.json", std::process::id()));
        fs::write(&path, "{ not json").unwrap();
        let cfg = load_config(&path);
        assert_eq!(cfg.theme, "film");
        assert!(cfg.games.is_empty());
        assert_eq!(cfg.list_mask, 72);
        assert_eq!(cfg.film_clarity, 60);
        assert!(cfg.list_bg.is_none());
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn custom_cover_can_be_set_and_reset() {
        let st = tmp_store("cover");
        let exe = td().join("NoCoverGame").join("play.exe");
        add_game(&st, &exe).unwrap();
        let id = st.view().unwrap().games[0].id.clone();
        assert!(!st.view().unwrap().games[0].has_cover);

        // 用测试数据里的一张图当自定义封面
        let src = td().join("[汉化硬盘版] 星屑的约定 Ver1.05").join("cover.jpg");
        let v = set_cover(&st, &id, &src).unwrap();
        let g = &v.games[0];
        assert!(g.has_cover && g.custom_cover);
        assert_eq!((g.cover_w, g.cover_h), (Some(600), Some(800)));
        assert!(g.cover_key.is_some());
        assert!(cover_path(&st, &id).unwrap().replace('\\', "/").contains("/covers/"));
        assert!(Path::new(&cover_path(&st, &id).unwrap()).is_file());
        // 配置文件里记的是复制后的路径，不是原图
        let cfg = load_config(st.path());
        assert_ne!(cfg.games[0].cover.as_deref(), Some(src.to_string_lossy().as_ref()));
        // 换一张不同格式的，旧文件被替换掉
        let src2 = td().join("MultipleExe").join("package.png");
        set_cover(&st, &id, &src2).unwrap();
        assert!(cover_path(&st, &id).unwrap().ends_with(&format!("{id}.png")));
        // 非图片不行
        assert!(set_cover(&st, &id, &exe).is_err());
        assert!(set_cover(&st, "不存在", &src).is_err());

        // 恢复自动封面：没有可自动找到的，就回到文字封面，自定义文件被清掉
        let custom = cover_path(&st, &id).unwrap();
        let v = reset_cover(&st, &id).unwrap();
        assert!(!v.games[0].has_cover && !v.games[0].custom_cover);
        assert!(!Path::new(&custom).exists());

        // 有自动封面的游戏恢复后回到自动那张
        add_game(&st, &td().join("樱色季节").join("start.exe")).unwrap();
        let id2 = st.view().unwrap().games.iter().find(|g| g.title == "樱色季节").unwrap().id.clone();
        set_cover(&st, &id2, &src).unwrap();
        assert!(st.view().unwrap().games.iter().find(|g| g.id == id2).unwrap().custom_cover);
        let v = reset_cover(&st, &id2).unwrap();
        let g2 = v.games.iter().find(|g| g.id == id2).unwrap();
        assert!(g2.has_cover && !g2.custom_cover && g2.cover_w == Some(1280));
        assert!(cover_path(&st, &id2).unwrap().ends_with("bg01.png"));

        // 移除游戏时，自定义封面文件一并删除
        set_cover(&st, &id2, &src).unwrap();
        let custom2 = cover_path(&st, &id2).unwrap();
        remove_game(&st, &id2).unwrap();
        assert!(!Path::new(&custom2).exists());
        let _ = fs::remove_file(st.path());
    }

    #[test]
    fn list_background_and_mask_persist() {
        let st = tmp_store("listbg");
        let src = td().join("樱色季节").join("data").join("bg01.png");
        let v = set_list_bg(&st, &src).unwrap();
        assert!(v.has_list_bg && v.list_bg_key.is_some());
        assert!(asset_path(&st, "bg").unwrap().replace('\\', "/").contains("/backgrounds/list.png"));
        assert!(asset_path(&st, "bg").is_some_and(|p| Path::new(&p).is_file()));
        assert_eq!(set_list_mask(&st, 35).unwrap().list_mask, 35);
        assert_eq!(set_list_mask(&st, 250).unwrap().list_mask, 100);
        let cfg = load_config(st.path());
        assert_eq!(cfg.list_mask, 100);
        assert!(cfg.list_bg.is_some());
        let v = clear_list_bg(&st).unwrap();
        assert!(!v.has_list_bg && v.list_bg_key.is_none());
        assert!(asset_path(&st, "bg").is_none());
        assert!(set_list_bg(&st, &td().join("NoCoverGame").join("play.exe")).is_err());
        let _ = fs::remove_file(st.path());
    }

    #[test]
    fn film_clarity_persists_and_clamps() {
        let st = tmp_store("filmclarity");
        assert_eq!(st.view().unwrap().film_clarity, 60);
        assert_eq!(set_film_clarity(&st, 85).unwrap().film_clarity, 85);
        assert_eq!(load_config(st.path()).film_clarity, 85);
        assert_eq!(set_film_clarity(&st, 0).unwrap().film_clarity, 0);
        assert_eq!(set_film_clarity(&st, 250).unwrap().film_clarity, 100);
        let _ = fs::remove_file(st.path());
    }

    #[test]
    fn old_config_without_new_fields_still_loads() {
        // 另一台电脑上旧版 exe 写出的配置：没有 film_clarity / list_bg / list_mask，标题改过名、封面是自定义的
        let path = tmp_dir().join(format!("old-{}.json", std::process::id()));
        fs::write(
            &path,
            r#"{"theme":"dream","games":[{"id":"abc","title":"我改过名的游戏","exe":"E:\\games\\a.exe","dir":"E:\\games","cover":"E:\\data\\covers\\abc.png","coverW":600,"coverH":800,"addedAt":123,"lastPlayed":456}]}"#,
        )
        .unwrap();
        let st = Store::open(path.clone());
        let v = st.view().unwrap();
        assert_eq!(v.theme, "dream");
        assert_eq!(v.games.len(), 1);
        assert_eq!(v.games[0].title, "我改过名的游戏");
        assert_eq!(v.games[0].last_played, Some(456));
        assert_eq!(v.film_clarity, 60);
        assert_eq!(v.list_mask, 72);
        assert!(!v.has_list_bg);
        // 新版本保存一次（比如调了清晰度）后，原有的改名 / 封面路径不能丢
        set_film_clarity(&st, 80).unwrap();
        let cfg = load_config(&path);
        assert_eq!(cfg.games[0].title, "我改过名的游戏");
        assert_eq!(cfg.games[0].cover.as_deref(), Some("E:\\data\\covers\\abc.png"));
        assert_eq!((cfg.games[0].cover_w, cfg.games[0].cover_h), (Some(600), Some(800)));
        assert_eq!(cfg.film_clarity, 80);
        assert_eq!(cfg.list_mask, 72);
        let _ = fs::remove_file(&path);
    }
}
