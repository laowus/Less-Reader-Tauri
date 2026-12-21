use std::process::{Command, Stdio};

use serde::Serialize;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Serialize, Clone)]
pub struct TtsState;

#[derive(Serialize, Clone)]
pub struct SystemVoice {
    pub index: u32,
    pub id: String,
    pub name: String,
    pub lang: String,
    pub gender: String,
}

#[cfg(windows)]
fn run_powershell(script: &str) -> Result<std::process::Output, String> {
    let mut cmd = Command::new("powershell");
    cmd.arg("-NoProfile")
        .arg("-NonInteractive")
        .arg("-Command")
        .arg(script)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);
    cmd.output().map_err(|e| format!("调用系统语音失败: {e}"))
}

#[cfg(windows)]
fn decode_console_text(raw: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw);
    text.replace('\u{feff}', "")
}

#[cfg(windows)]
const SAPI_VOICES_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$lines = @()
$sp = New-Object -ComObject SAPI.SpVoice
$list = $sp.GetVoices()
for ($i = 0; $i -lt $list.Count; $i++) {
  $v = $list.Item($i)
  if ($v.GetAttribute('Language') -eq $null) { continue }
  $lcid = 0
  try { $lcid = [int]$v.GetAttribute('Language') } catch { $lcid = 0 }
  $gender = ''
  try { $gender = [string]$v.GetAttribute('Gender') } catch { $gender = '' }
  $lines += "$($v.Id)|$($v.GetDescription())|$lcid|$gender"
}
[IO.File]::WriteAllLines($outPath, $lines, (New-Object Text.UTF8Encoding $false))
"#;

#[cfg(windows)]
#[tauri::command]
pub fn tts_system_voices() -> Result<Vec<SystemVoice>, String> {
    let dir = std::env::temp_dir();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_micros())
        .unwrap_or(0);
    let out_path = dir.join(format!("hreader-voices-{}-{}.txt", std::process::id(), stamp));
    let _ = std::fs::remove_file(&out_path);
    let out_str = out_path.to_string_lossy().replace('\'', "''");

    let script = format!("$outPath = '{out_str}'\n{SAPI_VOICES_SCRIPT}");
    let output = run_powershell(&script)?;
    if !output.status.success() {
        let _ = std::fs::remove_file(&out_path);
        let err = decode_console_text(&output.stderr);
        return Err(format!("无法读取系统语音: {}", err.trim()));
    }

    let raw = std::fs::read_to_string(&out_path).unwrap_or_default();
    let _ = std::fs::remove_file(&out_path);
    let raw = raw.replace('\u{feff}', "");

    let mut voices = Vec::new();
    for line in raw.lines() {
        let parts: Vec<&str> = line.split('|').collect();
        if parts.len() < 4 {
            continue;
        }
        let id = parts[0].trim().to_string();
        let name = parts[1].trim().to_string();
        let lcid = parts[2].trim().parse::<u32>().unwrap_or(0);
        let gender_raw = parts[3].trim();
        let lang = lang_from_lcid(lcid);
        let gender = if gender_raw.eq_ignore_ascii_case("female") {
            "女声".to_string()
        } else if gender_raw.eq_ignore_ascii_case("male") {
            "男声".to_string()
        } else {
            gender_from_name(&name)
        };
        if id.is_empty() || name.is_empty() {
            continue;
        }
        voices.push(SystemVoice {
            index: voices.len() as u32,
            id,
            name,
            lang,
            gender,
        });
    }
    Ok(voices)
}

#[cfg(windows)]
fn lang_from_lcid(lcid: u32) -> String {
    let primary = lcid & 0x3FF;
    let sub = (lcid >> 10) & 0x3F;
    match primary {
        0x04 => match sub {
            0x01 => "zh-CN".into(),
            0x02 => "zh-TW".into(),
            0x03 => "zh-HK".into(),
            _ => "zh-CN".into(),
        },
        0x09 => "en-US".into(),
        0x11 => "ja-JP".into(),
        0x12 => "ko-KR".into(),
        0x07 => "de-DE".into(),
        0x0c => "fr-FR".into(),
        _ => String::new(),
    }
}

#[cfg(windows)]
fn gender_from_name(name: &str) -> String {
    let lower = name.to_lowercase();
    if lower.contains("huihui")
        || lower.contains("yaoyao")
        || lower.contains("xiaoxiao")
        || lower.contains("xiaoyi")
        || lower.contains("zira")
        || lower.contains("hanhan")
        || lower.contains("xiaobei")
        || lower.contains("xiaoni")
        || lower.contains("hiugaai")
        || lower.contains("hsiaochen")
        || lower.contains("jenny")
    {
        "女声".into()
    } else if lower.contains("kangkang")
        || lower.contains("yunxi")
        || lower.contains("yunjian")
        || lower.contains("yunyang")
        || lower.contains("wanlung")
        || lower.contains("yunjhe")
        || lower.contains("david")
        || lower.contains("mark")
        || lower.contains("guy")
    {
        "男声".into()
    } else {
        "语音".into()
    }
}

#[cfg(not(windows))]
#[tauri::command]
pub fn tts_system_voices() -> Result<Vec<SystemVoice>, String> {
    Ok(Vec::new())
}

#[cfg(windows)]
#[tauri::command]
pub fn tts_system_speak(text: String, id: Option<String>, rate: Option<String>) -> Result<String, String> {
    let clean = text
        .replace('\u{feff}', "")
        .replace(['\n', '\r', '\t'], " ")
        .trim()
        .to_string();
    if clean.is_empty() {
        return Err("文本为空".into());
    }

    let rate_num = rate
        .as_deref()
        .and_then(|r| r.trim_end_matches('%').parse::<f32>().ok())
        .unwrap_or(0.0);
    let sapi_rate = ((rate_num / 100.0) * 10.0).round().clamp(-10.0, 10.0) as i32;
    let voice_id = id.unwrap_or_default().replace('\'', "''");

    let dir = std::env::temp_dir();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_micros())
        .unwrap_or(0);
    let wav_path = dir.join(format!("hreader-tts-{}-{}.wav", std::process::id(), stamp));
    let _ = std::fs::remove_file(&wav_path);
    let wav_str = wav_path.to_string_lossy().replace('\'', "''");

    let text_b64 = {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(clean.as_bytes())
    };

    let select_voice = if voice_id.is_empty() {
        String::new()
    } else {
        format!(
            "$list = $sp.GetVoices()\n$bound = $false\nfor ($i = 0; $i -lt $list.Count; $i++) {{\n  $item = $list.Item($i)\n  if ($item.Id -like '*{voice_id}') {{ $sp.Voice = $item; $bound = $true; break }}\n}}\nif (-not $bound) {{ throw 'NO_VOICE' }}"
        )
    };

    let script = format!(
        r#"
$ErrorActionPreference = 'Stop'
$textBytes = [Convert]::FromBase64String('{text_b64}')
$text = [Text.Encoding]::UTF8.GetString($textBytes)
$sp = New-Object -ComObject SAPI.SpVoice
{select_voice}
$stream = New-Object -ComObject SAPI.SpFileStream
$stream.Open('{wav_str}', 3, $false)
$sp.AudioOutputStream = $stream
$sp.Rate = {sapi_rate}
$sp.Speak($text, 0) | Out-Null
$stream.Close()
[Console]::Out.Write('OK')
"#,
    );

    let output = run_powershell(&script)?;
    let err_text = decode_console_text(&output.stderr);
    if !output.status.success() {
        let _ = std::fs::remove_file(&wav_path);
        if err_text.trim().is_empty() {
            return Err("系统语音合成失败".into());
        }
        return Err(format!("系统语音合成失败: {}", err_text.trim()));
    }

    let bytes = match std::fs::read(&wav_path) {
        Ok(b) => b,
        Err(e) => {
            let _ = std::fs::remove_file(&wav_path);
            return Err(format!("读取音频失败: {e}"));
        }
    };
    let _ = std::fs::remove_file(&wav_path);
    if bytes.len() < 1024 {
        return Err("系统语音返回音频过小".into());
    }
    Ok(base64_encode(&bytes))
}

fn base64_encode(bytes: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[cfg(not(windows))]
#[tauri::command]
pub fn tts_system_speak(_text: String, _voice: Option<u32>, _rate: Option<String>) -> Result<String, String> {
    Err("当前平台不支持系统语音".into())
}

pub fn shutdown(_state: &TtsState) {}

pub fn init() -> TtsState {
    TtsState
}