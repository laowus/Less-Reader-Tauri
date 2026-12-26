use std::collections::HashMap;
use std::sync::Mutex;

use tauri::ipc::Response;
use tauri::{Manager, State};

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

fn book_cache_path(app: &tauri::AppHandle, key: &str) -> Result<std::path::PathBuf, String> {
    let dir = current_books_cache_dir(app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = format!("{}.epub", safe_key(key, "book"));
    Ok(dir.join(name))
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

fn rebase_cache_file_name(path: &std::path::Path) -> String {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("book");
    if name.to_lowercase().ends_with(".epub") {
        name.to_string()
    } else {
        format!("{}.epub", name)
    }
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
                    let name = rebase_cache_file_name(&path);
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
    bytes: Option<Vec<u8>>,
) -> Result<String, String> {
    let target = book_cache_path(&app, &key)?;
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
    let target = book_cache_path(&app, &key)?;
    if std::fs::metadata(&target).map(|m| m.len() > 0).unwrap_or(false) {
        Ok(Some(target.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[tauri::command]
fn remove_book_cache(app: tauri::AppHandle, key: String) -> Result<(), String> {
    let target = book_cache_path(&app, &key)?;
    if target.exists() {
        std::fs::remove_file(&target).map_err(|e| e.to_string())?;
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
            fonts::list_system_fonts,
            tts::tts_system_voices,
            tts::tts_system_speak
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