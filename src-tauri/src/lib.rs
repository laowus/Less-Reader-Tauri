use std::collections::HashMap;
use std::sync::Mutex;

use tauri::ipc::Response;
use tauri::{Emitter, Manager, State};

mod fonts;
mod tts;

struct OpenedFile(Mutex<HashMap<String, Vec<u8>>>);

#[tauri::command]
fn open_epub(path: String, token: String, state: State<'_, OpenedFile>) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let name = std::path::Path::new(&path)
        .file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_string())
        .unwrap_or_else(|| {
            let ext = std::path::Path::new(&path)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("epub");
            format!("book.{}", ext)
        });
    state.0.lock().unwrap().insert(token, bytes);
    Ok(name)
}

#[tauri::command]
fn read_opened_file(token: String, state: State<'_, OpenedFile>) -> Result<Response, String> {
    let guard = state.0.lock().unwrap();
    let bytes = guard.get(&token).ok_or("No file opened")?;
    Ok(Response::new(bytes.clone()))
}

#[tauri::command]
fn release_opened_file(token: String, state: State<'_, OpenedFile>) {
    state.0.lock().unwrap().remove(&token);
}

#[tauri::command]
fn save_export_text(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_export_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, bytes).map_err(|e| e.to_string())
}

fn derived_epub_path(app: &tauri::AppHandle, source: &str) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("derived-epub");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    use std::hash::{Hash, Hasher};
    "v2".hash(&mut hasher);
    source.hash(&mut hasher);
    if let Ok(meta) = std::fs::metadata(source) {
        meta.len().hash(&mut hasher);
        if let Ok(modified) = meta.modified() {
            if let Ok(dur) = modified.duration_since(std::time::UNIX_EPOCH) {
                dur.as_millis().hash(&mut hasher);
            }
        }
    }
    let stem = std::path::Path::new(source)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("book");
    let safe: String = stem
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '_' })
        .collect();
    Ok(dir.join(format!("{}-{:016x}.epub", safe, hasher.finish())))
}

#[tauri::command]
fn write_derived_epub(
    app: tauri::AppHandle,
    source: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let target = derived_epub_path(&app, &source)?;
    std::fs::write(&target, bytes).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn derived_epub_of(app: tauri::AppHandle, source: String) -> Result<Option<String>, String> {
    let target = derived_epub_path(&app, &source)?;
    if std::fs::metadata(&target).map(|m| m.len() > 0).unwrap_or(false) {
        Ok(Some(target.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
fn remove_derived_epub(app: tauri::AppHandle, source: String) -> Result<(), String> {
    let target = derived_epub_path(&app, &source)?;
    if target.exists() {
        std::fs::remove_file(&target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn safe_key(key: &str, fallback: &str) -> String {
    let cleaned: String = key
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    if cleaned.is_empty() {
        fallback.to_string()
    } else {
        cleaned
    }
}

fn cache_ext(ext: Option<&str>) -> String {
    let raw = ext.unwrap_or("").trim().trim_start_matches('.');
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_lowercase();
    if cleaned.is_empty() {
        "epub".to_string()
    } else {
        cleaned
    }
}

fn book_cache_dir_of(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = current_books_cache_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn book_cache_path(
    app: &tauri::AppHandle,
    key: &str,
    ext: Option<&str>,
) -> Result<std::path::PathBuf, String> {
    let dir = book_cache_dir_of(app)?;
    let name = format!("{}.{}", safe_key(key, "book"), cache_ext(ext));
    Ok(dir.join(name))
}

fn find_book_cache(
    app: &tauri::AppHandle,
    key: &str,
) -> Result<Option<std::path::PathBuf>, String> {
    let dir = book_cache_dir_of(app)?;
    let base = safe_key(key, "book");
    let prefix = format!("{}.", base);
    let mut fallback: Option<std::path::PathBuf> = None;
    let mut epub: Option<std::path::PathBuf> = None;
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name == base {
                if fallback.is_none() {
                    fallback = Some(path.clone());
                }
                continue;
            }
            if !name.starts_with(&prefix) {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_lowercase())
                .unwrap_or_default();
            if ext == "epub" {
                if epub.is_none() {
                    epub = Some(path.clone());
                }
            } else if fallback.is_none() {
                fallback = Some(path.clone());
            }
        }
    }
    let chosen = epub.or(fallback);
    if let Some(path) = chosen {
        if std::fs::metadata(&path).map(|m| m.len() > 0).unwrap_or(false) {
            return Ok(Some(path));
        }
    }
    Ok(None)
}

fn default_books_cache_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("books-cache"))
}

fn books_cache_config_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("books-cache-dir.txt"))
}

fn current_books_cache_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    if let Ok(config) = books_cache_config_path(app) {
        if let Ok(raw) = std::fs::read_to_string(&config) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                let path = std::path::PathBuf::from(trimmed);
                if path.is_dir() {
                    return Ok(path);
                }
            }
        }
    }
    default_books_cache_dir(app)
}

fn write_books_cache_dir_config(app: &tauri::AppHandle, dir: &std::path::Path) -> Result<(), String> {
    let config = books_cache_config_path(app)?;
    if let Some(parent) = config.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&config, dir.to_string_lossy().as_bytes()).map_err(|e| e.to_string())
}



#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CacheDirRelocateResult {
    moved: usize,
    skipped: usize,
    failed: usize,
}

#[tauri::command]
fn books_cache_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = current_books_cache_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn default_books_cache_dir_of(app: tauri::AppHandle) -> Result<String, String> {
    Ok(default_books_cache_dir(&app)?
        .to_string_lossy()
        .to_string())
}

#[tauri::command]
fn set_books_cache_dir(
    app: tauri::AppHandle,
    dir: String,
) -> Result<CacheDirRelocateResult, String> {
    let target = std::path::PathBuf::from(dir.trim());
    if dir.trim().is_empty() {
        return Err("缓存目录不能为空".into());
    }
    std::fs::create_dir_all(&target).map_err(|e| format!("无法创建目录：{}", e))?;
    if !target.is_dir() {
        return Err("目标路径不是文件夹".into());
    }

    let old = current_books_cache_dir(&app)?;
    let mut moved = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;

    if old != target {
        if old.is_dir() {
            if let Ok(entries) = std::fs::read_dir(&old) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !path.is_file() {
                        continue;
                    }
                    let name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("book")
                        .to_string();
                    let dest = target.join(name);
                    if dest.exists() || path == dest {
                        skipped += 1;
                        continue;
                    }
                    match std::fs::rename(&path, &dest) {
                        Ok(()) => moved += 1,
                        Err(_) => match std::fs::copy(&path, &dest) {
                            Ok(_) => {
                                let _ = std::fs::remove_file(&path);
                                moved += 1;
                            }
                            Err(_) => failed += 1,
                        },
                    }
                }
            }
        }
        write_books_cache_dir_config(&app, &target)?;
    }

    Ok(CacheDirRelocateResult {
        moved,
        skipped,
        failed,
    })
}

#[tauri::command]
fn move_books_cache_to_default(app: tauri::AppHandle) -> Result<CacheDirRelocateResult, String> {
    let target = default_books_cache_dir(&app)?;
    set_books_cache_dir(app, target.to_string_lossy().to_string())
}

#[tauri::command]
fn import_book(
    app: tauri::AppHandle,
    source: String,
    key: String,
    ext: Option<String>,
    bytes: Option<Vec<u8>>,
) -> Result<String, String> {
    let ext_ref = ext.as_deref();
    let target = book_cache_path(&app, &key, ext_ref)?;
    match bytes {
        Some(mut data) => {
            if data.is_empty() {
                return Err("缓存内容为空".into());
            }
            std::fs::write(&target, &data).map_err(|e| e.to_string())?;
            data.clear();
        }
        None => {
            let src = std::path::Path::new(&source);
            if !src.is_file() {
                return Err(format!("原文件不存在：{}", source));
            }
            std::fs::copy(src, &target).map_err(|e| e.to_string())?;
        }
    }
    if std::fs::metadata(&target).map(|m| m.len() == 0).unwrap_or(true) {
        return Err("缓存写入失败".into());
    }
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
fn book_cache_of(app: tauri::AppHandle, key: String) -> Result<Option<String>, String> {
    Ok(find_book_cache(&app, &key)?.map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
fn remove_book_cache(app: tauri::AppHandle, key: String) -> Result<(), String> {
    let dir = book_cache_dir_of(&app)?;
    let base = safe_key(&key, "book");
    let prefix = format!("{}.", base);
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name == base || name.starts_with(&prefix) {
                std::fs::remove_file(&path).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn open_books_cache_dir(app: tauri::AppHandle) -> Result<(), String> {
    let dir = current_books_cache_dir(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("当前平台不支持打开目录".into())
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    let dir = if p.is_dir() {
        p.clone()
    } else {
        p.parent()
            .map(|d| d.to_path_buf())
            .ok_or_else(|| "无法定位所在文件夹".to_string())?
    };
    if !dir.exists() {
        return Err("所在文件夹不存在".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        if p.is_file() {
            std::process::Command::new("explorer")
                .arg("/select,")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
            return Ok(());
        }
        std::process::Command::new("explorer")
            .arg(dir.to_string_lossy().to_string())
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(dir.to_string_lossy().to_string())
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(dir.to_string_lossy().to_string())
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("当前平台不支持打开目录".into())
}

#[derive(Clone, serde::Serialize)]
struct UpdateProgress {
    received: u64,
    total: u64,
}

#[tauri::command]
async fn download_update(
    app: tauri::AppHandle,
    urls: Vec<String>,
    filename: String,
) -> Result<String, String> {
    if urls.is_empty() {
        return Err("没有可用的下载地址".into());
    }
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("updates");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe_name: String = filename
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let target = dir.join(if safe_name.is_empty() { "update.exe".into() } else { safe_name });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    let mut last_err = String::from("下载失败");
    for url in urls.iter() {
        let resp = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("连接下载地址失败: {e}");
                continue;
            }
        };
        if !resp.status().is_success() {
            last_err = format!("下载地址返回 HTTP {}", resp.status());
            continue;
        }
        let total = resp.content_length().unwrap_or(0);
        let mut stream = resp.bytes_stream();
        use futures_util::StreamExt;
        let mut file = match tokio::fs::File::create(&target).await {
            Ok(f) => f,
            Err(e) => {
                last_err = format!("创建文件失败: {e}");
                continue;
            }
        };
        use tokio::io::AsyncWriteExt;
        let mut received: u64 = 0;
        let mut failed = false;
        while let Some(chunk) = stream.next().await {
            match chunk {
                Ok(bytes) => {
                    if let Err(e) = file.write_all(&bytes).await {
                        last_err = format!("写入文件失败: {e}");
                        failed = true;
                        break;
                    }
                    received += bytes.len() as u64;
                    let _ = app.emit("hreader:update-progress", UpdateProgress { received, total });
                }
                Err(e) => {
                    last_err = format!("下载数据中断: {e}");
                    failed = true;
                    break;
                }
            }
        }
        let _ = file.flush().await;
        if !failed {
            return Ok(target.to_string_lossy().to_string());
        }
        let _ = std::fs::remove_file(&target);
    }
    Err(last_err)
}

#[tauri::command]
fn launch_installer(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).exists() {
        return Err("安装包不存在".into());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", ""])
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("当前平台不支持启动安装包".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_websocket::init())
        .manage(OpenedFile(Mutex::new(HashMap::new())))
        .manage(tts::init())
        .invoke_handler(tauri::generate_handler![
            open_epub,
            read_opened_file,
            release_opened_file,
            save_export_text,
            save_export_bytes,
            write_derived_epub,
            derived_epub_of,
            remove_derived_epub,
            import_book,
            book_cache_of,
            remove_book_cache,
            books_cache_dir,
            default_books_cache_dir_of,
            set_books_cache_dir,
            move_books_cache_to_default,
            open_books_cache_dir,
            reveal_in_explorer,
            fonts::list_system_fonts,
            tts::tts_system_voices,
            tts::tts_system_speak,
            download_update,
            launch_installer
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| match event {
            tauri::RunEvent::Exit => {
                if let Some(state) = app.try_state::<tts::TtsState>() {
                    tts::shutdown(&state);
                }
            }
            tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::Destroyed,
                ..
            } => {
                if label.starts_with("reader") {
                    let others = app.webview_windows().iter().any(|(other, win)| {
                        other != &label && win.is_visible().unwrap_or(false)
                    });
                    if !others {
                        if let Some(main) = app.get_webview_window("main") {
                            let _ = main.show();
                            let _ = main.unminimize();
                            let _ = main.set_focus();
                        }
                    }
                }
            }
            _ => {}
        });
}
