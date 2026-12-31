//! 极简 galgame 启动器 —— 这一层只负责窗口和与界面的通信，逻辑都在 `launcher-core` 里。

use std::borrow::Cow;
use std::fs;
use std::path::{Path, PathBuf};

use launcher_core::{PickResult, StateView, Store};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

const IMAGE_EXTS: [&str; 6] = ["jpg", "jpeg", "png", "webp", "bmp", "gif"];

/* ---------- 命令 ---------- */

#[tauri::command]
fn get_state(store: State<'_, Store>) -> Result<StateView, String> {
    store.view()
}

#[tauri::command]
fn set_theme(store: State<'_, Store>, theme: String) -> Result<StateView, String> {
    launcher_core::set_theme(&store, &theme)
}

/// 在主线程上弹系统的选择框：0 = 文件夹，1 = exe 文件，2 = 图片文件
async fn pick_path(app: AppHandle, kind: u8) -> Option<PathBuf> {
    let (tx, rx) = std::sync::mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let dlg = handle.dialog().file();
        let cb = move |p: Option<tauri_plugin_dialog::FilePath>| {
            let _ = tx.send(p);
        };
        match kind {
            0 => dlg.pick_folder(cb),
            1 => dlg.add_filter("可执行文件", &["exe"]).pick_file(cb),
            _ => dlg.add_filter("图片", &IMAGE_EXTS).pick_file(cb),
        }
    })
    .ok()?;
    let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
        .await
        .ok()
        .flatten()?;
    picked.into_path().ok()
}

#[tauri::command]
async fn pick_folder(app: AppHandle, store: State<'_, Store>) -> Result<PickResult, String> {
    // 自测版：测试脚本预设了选择结果（selftest_set_pick）时，不弹系统对话框，直接按预设走
    #[cfg(feature = "e2e")]
    {
        let preset = app.state::<SelftestPick>().0.lock().ok().and_then(|mut p| p.take());
        if let Some(p) = preset {
            let v: serde_json::Value = serde_json::from_str(&p).map_err(|e| e.to_string())?;
            if let Some(exe) = v.get("exe").and_then(|x| x.as_str()) {
                return launcher_core::add_game(&store, Path::new(exe));
            }
            if let Some(dir) = v.get("none").and_then(|x| x.as_str()) {
                return Ok(PickResult::None { dir: dir.to_string() });
            }
            if let Some(c) = v.get("choose") {
                let dir = c.get("dir").and_then(|x| x.as_str()).unwrap_or_default().to_string();
                let candidates = serde_json::from_value(c.get("candidates").cloned().unwrap_or_default())
                    .map_err(|e| e.to_string())?;
                return Ok(PickResult::Choose { dir, candidates });
            }
            return Ok(PickResult::Cancelled);
        }
    }
    let Some(dir) = pick_path(app, 0).await else {
        return Ok(PickResult::Cancelled);
    };
    launcher_core::add_from_dir(&store, &dir)
}

#[tauri::command]
async fn pick_exe(app: AppHandle, store: State<'_, Store>) -> Result<PickResult, String> {
    let Some(exe) = pick_path(app, 1).await else {
        return Ok(PickResult::Cancelled);
    };
    launcher_core::add_game(&store, &exe)
}

#[tauri::command]
fn add_game(store: State<'_, Store>, exe: String) -> Result<PickResult, String> {
    launcher_core::add_game(&store, Path::new(&exe))
}

#[tauri::command]
fn remove_game(store: State<'_, Store>, id: String) -> Result<StateView, String> {
    launcher_core::remove_game(&store, &id)
}

#[tauri::command]
fn rename_game(store: State<'_, Store>, id: String, title: String) -> Result<StateView, String> {
    launcher_core::rename_game(&store, &id, &title)
}

#[tauri::command]
fn reveal_game(store: State<'_, Store>, id: String) -> Result<(), String> {
    launcher_core::reveal_game(&store, &id)
}

#[tauri::command]
fn launch_game(store: State<'_, Store>, id: String) -> Result<(), String> {
    launcher_core::launch_game(&store, &id)
}

#[tauri::command]
fn launch_game_admin(store: State<'_, Store>, id: String) -> Result<(), String> {
    launcher_core::launch_game_admin(&store, &id)
}

/// 自测版里，图片选择框直接返回预设的图片路径
#[cfg(feature = "e2e")]
fn selftest_image(app: &AppHandle) -> Option<PathBuf> {
    app.state::<SelftestAsset>().0.lock().ok().and_then(|mut p| p.take()).map(PathBuf::from)
}

#[tauri::command]
async fn pick_cover(app: AppHandle, store: State<'_, Store>, id: String) -> Result<StateView, String> {
    #[cfg(feature = "e2e")]
    let picked = selftest_image(&app);
    #[cfg(not(feature = "e2e"))]
    let picked = None;
    // 注意：不能写成 picked.or(pick_path(..).await)，那样即使已有预设也会弹选择框
    let src = match picked {
        Some(p) => Some(p),
        None => pick_path(app, 2).await,
    };
    let Some(src) = src else {
        return store.view();
    };
    launcher_core::set_cover(&store, &id, &src)
}

#[tauri::command]
fn reset_cover(store: State<'_, Store>, id: String) -> Result<StateView, String> {
    launcher_core::reset_cover(&store, &id)
}

#[tauri::command]
async fn pick_list_bg(app: AppHandle, store: State<'_, Store>) -> Result<StateView, String> {
    #[cfg(feature = "e2e")]
    let picked = selftest_image(&app);
    #[cfg(not(feature = "e2e"))]
    let picked = None;
    let src = match picked {
        Some(p) => Some(p),
        None => pick_path(app, 2).await,
    };
    let Some(src) = src else {
        return store.view();
    };
    launcher_core::set_list_bg(&store, &src)
}

#[tauri::command]
fn clear_list_bg(store: State<'_, Store>) -> Result<StateView, String> {
    launcher_core::clear_list_bg(&store)
}

#[tauri::command]
fn set_list_mask(store: State<'_, Store>, value: u8) -> Result<StateView, String> {
    launcher_core::set_list_mask(&store, value)
}

#[tauri::command]
fn set_film_clarity(store: State<'_, Store>, value: u8) -> Result<StateView, String> {
    launcher_core::set_film_clarity(&store, value)
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

// 自测版专用：测试脚本通过它拿到测试数据目录、把结果写成文件
#[cfg(feature = "e2e")]
#[tauri::command]
fn selftest_info() -> serde_json::Value {
    let td = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_string_lossy().into_owned()));
    serde_json::json!({ "td": td, "restart": std::env::var("GAL_SELFTEST_RESTART").is_ok() })
}

#[cfg(feature = "e2e")]
#[tauri::command]
fn selftest_report(text: String) -> Result<(), String> {
    let out = std::env::var("GAL_SELFTEST_OUT").unwrap_or_else(|_| "selftest-report.json".to_string());
    fs::write(out, text).map_err(|e| e.to_string())
}

// 自测版专用：记住测试脚本预设的“文件夹选择结果”
#[cfg(feature = "e2e")]
#[derive(Default)]
struct SelftestPick(std::sync::Mutex<Option<String>>);

#[cfg(feature = "e2e")]
#[tauri::command]
fn selftest_set_pick(app: AppHandle, pick: String) {
    if let Ok(mut slot) = app.state::<SelftestPick>().0.lock() {
        *slot = Some(pick);
    }
}

// 自测版专用：预设“图片选择框”返回的图片路径
#[cfg(feature = "e2e")]
#[derive(Default)]
struct SelftestAsset(std::sync::Mutex<Option<String>>);

#[cfg(feature = "e2e")]
#[tauri::command]
fn selftest_set_asset(app: AppHandle, path: String) {
    if let Ok(mut slot) = app.state::<SelftestAsset>().0.lock() {
        *slot = Some(path);
    }
}

#[cfg(not(feature = "e2e"))]
fn handlers() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        get_state,
        set_theme,
        pick_folder,
        pick_exe,
        add_game,
        remove_game,
        rename_game,
        reveal_game,
        launch_game,
        launch_game_admin,
        pick_cover,
        reset_cover,
        pick_list_bg,
        clear_list_bg,
        set_list_mask,
        set_film_clarity,
        quit
    ]
}

#[cfg(feature = "e2e")]
fn handlers() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        get_state,
        set_theme,
        pick_folder,
        pick_exe,
        add_game,
        remove_game,
        rename_game,
        reveal_game,
        launch_game,
        launch_game_admin,
        pick_cover,
        reset_cover,
        pick_list_bg,
        clear_list_bg,
        set_list_mask,
        set_film_clarity,
        quit,
        selftest_info,
        selftest_report,
        selftest_set_pick,
        selftest_set_asset
    ]
}

/* ---------- 图片读取：http://cover.localhost/<游戏 id 或 bg> ---------- */

fn serve_cover(app: &AppHandle, request: tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Cow<'static, [u8]>> {
    let empty = || {
        tauri::http::Response::builder()
            .status(404)
            .header("Access-Control-Allow-Origin", "*")
            .body(Cow::Borrowed(&[][..]))
            .unwrap()
    };
    let key = request.uri().path().trim_start_matches('/');
    let state = app.state::<Store>();
    let Some(path) = launcher_core::asset_path(state.inner(), key) else { return empty() };
    let Ok(bytes) = fs::read(&path) else { return empty() };
    let mime = match Path::new(&path).extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("bmp") => "image/bmp",
        Some("gif") => "image/gif",
        _ => "image/jpeg",
    };
    tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", mime)
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "no-store")
        .body(Cow::Owned(bytes))
        .unwrap_or_else(|_| empty())
}

/* ---------- 启动 ---------- */

/// exe 旁边的 GalLauncher-data 文件夹；那里写不了就返回 None（退回系统的应用数据目录）
fn portable_data_dir() -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.join("GalLauncher-data");
    fs::create_dir_all(&dir).ok()?;
    let probe = dir.join(".write-test");
    fs::write(&probe, b"").ok()?;
    let _ = fs::remove_file(&probe);
    Some(dir)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("cover", |ctx, request| serve_cover(ctx.app_handle(), request))
        .setup(|app| {
            // 数据默认放在 exe 旁边（便携）；可用环境变量改到别处：GAL_LAUNCHER_DATA_DIR（整个数据文件夹）、
            // GAL_LAUNCHER_CONFIG（只改配置文件）、GAL_LAUNCHER_DATA（只改 WebView2 缓存）
            let env_config = std::env::var("GAL_LAUNCHER_CONFIG").ok().filter(|p| !p.is_empty());
            let env_webview = std::env::var("GAL_LAUNCHER_DATA").ok().filter(|p| !p.is_empty());
            let base = match std::env::var("GAL_LAUNCHER_DATA_DIR") {
                Ok(p) if !p.is_empty() => Some(PathBuf::from(p)),
                // 配置文件和缓存都单独指定了，就不必在 exe 旁边建数据文件夹
                _ if env_config.is_some() || env_webview.is_some() => None,
                _ => portable_data_dir(),
            };
            let path = match env_config {
                Some(p) => PathBuf::from(p),
                _ => match &base {
                    Some(b) => b.join("config.json"),
                    None => app.path().app_config_dir()?.join("config.json"),
                },
            };
            app.manage(Store::open(path));
            #[cfg(feature = "e2e")]
            {
                app.manage(SelftestPick::default());
                app.manage(SelftestAsset::default());
            }

            // 主窗口在这里创建（而不是写在配置文件里），这样可以按需要决定是否打开调试端口
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("游戏启动器")
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 600.0)
                .resizable(true)
                .decorations(false)
                .center();
            if let Some(dir) = env_webview.map(PathBuf::from).or_else(|| base.as_ref().map(|b| b.join("webview"))) {
                window = window.data_directory(dir);
            }
            // 排查问题用：命令行带 --debug-port=端口号（或设置环境变量 GAL_LAUNCHER_DEBUG_PORT）后，可以用浏览器调试工具连接这个窗口
            let debug_port = std::env::args()
                .find_map(|a| a.strip_prefix("--debug-port=").map(str::to_string))
                .or_else(|| std::env::var("GAL_LAUNCHER_DEBUG_PORT").ok());
            if let Some(port) = debug_port {
                if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) {
                    window = window.additional_browser_args(&format!("--remote-debugging-port={port}"));
                }
            }
            #[cfg(feature = "e2e")]
            {
                window = window.initialization_script(include_str!("../selftest/selftest.js"));
            }
            window.build()?;
            Ok(())
        })
        .invoke_handler(handlers())
        .run(tauri::generate_context!())
        .expect("启动器启动失败");
}
