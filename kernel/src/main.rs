use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Deserialize)]
struct Request {
    id: Value,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Serialize)]
struct Response {
    id: Value,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[repr(C)]
struct MemoryStatusEx {
    dw_length: u32,
    dw_memory_load: u32,
    ull_total_phys: u64,
    ull_avail_phys: u64,
    ull_total_page_file: u64,
    ull_avail_page_file: u64,
    ull_total_virtual: u64,
    ull_avail_virtual: u64,
    ull_avail_extended_virtual: u64,
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
}

fn memory_info() -> (u64, u64) {
    #[cfg(windows)]
    unsafe {
        let mut m = MemoryStatusEx {
            dw_length: std::mem::size_of::<MemoryStatusEx>() as u32,
            dw_memory_load: 0,
            ull_total_phys: 0,
            ull_avail_phys: 0,
            ull_total_page_file: 0,
            ull_avail_page_file: 0,
            ull_total_virtual: 0,
            ull_avail_virtual: 0,
            ull_avail_extended_virtual: 0,
        };
        if GlobalMemoryStatusEx(&mut m) != 0 {
            return (m.ull_total_phys, m.ull_avail_phys);
        }
    }
    (0, 0)
}

fn root() -> PathBuf {
    let home = env::var("USERPROFILE")
        .or_else(|_| env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join("MultiOS")
}

fn ensure_root() -> io::Result<PathBuf> {
    let r = root();
    fs::create_dir_all(&r)?;
    fs::canonicalize(&r)
}

fn sanitize_rel(rel: &str) -> Result<Vec<String>, String> {
    let mut parts = Vec::new();
    for seg in rel.replace('\\', "/").split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err("Выход за пределы рабочей папки запрещён".into());
        }
        if seg.contains(':') || seg.contains('\0') {
            return Err("Недопустимое имя".into());
        }
        parts.push(seg.to_string());
    }
    Ok(parts)
}

fn resolve(rel: &str) -> Result<PathBuf, String> {
    let base = ensure_root().map_err(|e| format!("Не удалось создать рабочую папку: {e}"))?;
    let parts = sanitize_rel(rel)?;
    let mut p = base.clone();
    for part in parts {
        p.push(part);
    }
    // Проверка: для существующих путей канонизируем и сверяем префикс.
    if p.exists() {
        let canon = fs::canonicalize(&p).map_err(|e| e.to_string())?;
        if !canon.starts_with(&base) {
            return Err("Выход за пределы рабочей папки запрещён".into());
        }
    } else {
        let parent = p.parent().unwrap_or(&base).to_path_buf();
        let canon_parent = fs::canonicalize(&parent).map_err(|e| format!("Путь не существует: {e}"))?;
        if !canon_parent.starts_with(&base) {
            return Err("Выход за пределы рабочей папки запрещён".into());
        }
    }
    Ok(p)
}

fn rel_string(base: &Path, p: &Path) -> String {
    match p.strip_prefix(base) {
        Ok(r) => {
            let s = r.to_string_lossy().replace('\\', "/");
            if s.is_empty() { "/".to_string() } else { format!("/{s}") }
        }
        Err(_) => p.to_string_lossy().to_string(),
    }
}

fn mtime_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn entry_json(base: &Path, p: &Path) -> Option<Value> {
    let meta = fs::metadata(p).ok()?;
    let name = p.file_name()?.to_string_lossy().to_string();
    Some(json!({
        "name": name,
        "path": rel_string(base, p),
        "is_dir": meta.is_dir(),
        "size": meta.len(),
        "modified": mtime_ms(&meta),
    }))
}

fn sys_info() -> Value {
    let (total, avail) = memory_info();
    let (cpu_name, cpu_count) = cpu_info();
    let host = env::var("COMPUTERNAME").unwrap_or_else(|_| "MultiOS".to_string());
    let user = env::var("USERNAME").unwrap_or_else(|_| "user".to_string());
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    json!({
        "hostname": host,
        "username": user,
        "os": format!("{} {}", env::consts::OS, env::consts::ARCH),
        "os_version": os_version(),
        "cpu": cpu_name,
        "cpu_count": cpu_count,
        "mem_total": total,
        "mem_avail": avail,
        "mem_used_percent": if total > 0 { ((total - avail) as f64 / total as f64 * 100.0).round() } else { 0.0 },
        "time_ms": now,
    })
}

fn cpu_info() -> (String, u32) {
    #[cfg(windows)]
    {
        let out = std::process::Command::new("reg")
            .args(["query", r"HKLM\HARDWARE\DESCRIPTION\System\CentralProcessor\0", "/v", "ProcessorNameString"])
            .output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            if let Some(line) = text.lines().find(|l| l.contains("ProcessorNameString")) {
                if let Some(idx) = line.find("REG_SZ") {
                    let name = line[idx + 6..].trim().to_string();
                    if !name.is_empty() {
                        return (name, std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(1));
                    }
                }
            }
        }
    }
    ("CPU".to_string(), std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(1))
}

fn os_version() -> String {
    #[cfg(windows)]
    {
        let out = std::process::Command::new("reg")
            .args(["query", r"HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion", "/v", "DisplayVersion"])
            .output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            for line in text.lines() {
                if line.contains("DisplayVersion") {
                    if let Some(idx) = line.find("REG_SZ") {
                        let v = line[idx + 6..].trim();
                        if !v.is_empty() {
                            return format!("Windows {v}");
                        }
                    }
                }
            }
        }
        "Windows".to_string()
    }
    #[cfg(not(windows))]
    {
        "Unix".to_string()
    }
}

fn list_dir(rel: &str) -> Result<Value, String> {
    let base = ensure_root().map_err(|e| e.to_string())?;
    let path = if rel.is_empty() { base.clone() } else { resolve(rel)? };
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if !meta.is_dir() {
        return Err("Не является папкой".into());
    }
    let mut items: Vec<Value> = Vec::new();
    for entry in fs::read_dir(&path).map_err(|e| e.to_string())? {
        let Ok(entry) = entry else { continue };
        if let Some(j) = entry_json(&base, &entry.path()) {
            items.push(j);
        }
    }
    items.sort_by(|a, b| {
        let ad = a["is_dir"].as_bool().unwrap_or(false);
        let bd = b["is_dir"].as_bool().unwrap_or(false);
        bd.cmp(&ad).then_with(|| {
            a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase())
        })
    });
    Ok(json!({ "path": rel_string(&base, &path), "root": base.to_string_lossy().to_string(), "items": items }))
}

fn stat_path(rel: &str) -> Result<Value, String> {
    let base = ensure_root().map_err(|e| e.to_string())?;
    let path = if rel.is_empty() { base.clone() } else { resolve(rel)? };
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    let mut v = json!({
        "path": rel_string(&base, &path),
        "is_dir": meta.is_dir(),
        "size": meta.len(),
        "modified": mtime_ms(&meta),
        "created": meta.created().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0),
    });
    if let Some(name) = path.file_name() {
        v["name"] = json!(name.to_string_lossy().to_string());
    }
    Ok(v)
}

fn read_file(rel: &str) -> Result<Value, String> {
    let path = resolve(rel)?;
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    let content = String::from_utf8(bytes.clone()).map_err(|_| "Файл не является текстовым".to_string())?;
    Ok(json!({ "content": content, "size": bytes.len() }))
}

fn write_file(rel: &str, content: &str) -> Result<Value, String> {
    let path = resolve(rel)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())?;
    Ok(json!({ "path": rel }))
}

fn mkdir(rel: &str) -> Result<Value, String> {
    let path = resolve(rel)?;
    fs::create_dir_all(&path).map_err(|e| e.to_string())?;
    Ok(json!({ "path": rel }))
}

fn delete(rel: &str, recursive: bool) -> Result<Value, String> {
    let path = resolve(rel)?;
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.is_dir() {
        if recursive {
            fs::remove_dir_all(&path).map_err(|e| e.to_string())?;
        } else {
            fs::remove_dir(&path).map_err(|e| e.to_string())?;
        }
    } else {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(json!({ "deleted": rel }))
}

fn rename(from: &str, to: &str) -> Result<Value, String> {
    let a = resolve(from)?;
    let b = resolve(to)?;
    if b.exists() {
        return Err("Файл или папка с таким именем уже существует".into());
    }
    fs::rename(&a, &b).map_err(|e| e.to_string())?;
    Ok(json!({ "from": from, "to": to }))
}

fn run_cmd(program: &str, args: &[&str]) -> (bool, String) {
    match std::process::Command::new(program).args(args).output() {
        Ok(o) => {
            let out = String::from_utf8_lossy(&o.stdout).to_string();
            let err = String::from_utf8_lossy(&o.stderr).to_string();
            (o.status.success(), format!("{out}{err}"))
        }
        Err(_) => (false, String::new()),
    }
}

fn vm_info() -> Value {
    // Наличие инструментов разработки (без запуска тяжёлых процессов).
    let has_git = std::process::Command::new("git").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
    let has_code = std::process::Command::new("cmd").args(["/C", "where", "code"]).output().map(|o| o.status.success()).unwrap_or(false);
    let has_python = std::process::Command::new("python").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
    let has_rust = std::process::Command::new(if cfg!(windows) { "cargo" } else { "cargo" }).arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
    let has_node = std::process::Command::new("node").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
    let has_docker = std::process::Command::new("docker").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
    let vm = detect_vm();
    json!({
        "tools": {
            "git": has_git,
            "vscode": has_code,
            "python": has_python,
            "rust": has_rust,
            "node": has_node,
            "docker": has_docker,
        },
        "vm": vm,
    })
}

fn detect_vm() -> Value {
    // WSL: пытаемся узнать статус через `wsl --status`.
    let (ok, out) = run_cmd("wsl", &["--status"]);
    let text = out.to_lowercase();
    let has_wsl = which_exists("wsl");
    let wsl_installed = has_wsl && (text.contains("default distribution") || text.contains("default version") || text.contains("ubuntu"));
    // Virtualization enabled: проверяем HypervisorPresent в реестре/сисdl.
    let virt = detect_virtualization();
    json!({
        "wsl_present": has_wsl,
        "wsl_installed": wsl_installed,
        "wsl_status": if wsl_installed { format!("Установлен ({}): {}", if ok { "ok" } else { "сообщение" }, out.trim().chars().take(200).collect::<String>()) } else { "Не установлен".to_string() },
        "hypervisor": virt,
        "ready": wsl_installed && virt,
    })
}

fn which_exists(program: &str) -> bool {
    std::process::Command::new("cmd")
        .args(["/C", "where", program])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn detect_virtualization() -> bool {
    #[cfg(windows)]
    {
        let out = std::process::Command::new("reg")
            .args(["query", r"HKLM\SYSTEM\CurrentControlSet\Control\DeviceGuard", "/v", "EnableVirtualizationBasedSecurity"])
            .output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            if text.contains("0x1") { return true; }
        }
        // HypervisorPresent — наиболее прямой признак.
        let out = std::process::Command::new("reg")
            .args(["query", r"HKLM\SYSTEM\CurrentControlSet\Control", "/v", "HypervisorPresent"])
            .output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            if text.contains("0x1") { return true; }
        }
        // Fallback: CPU-инструкция виртуализации (через wmic).
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", "(Get-CimInstance Win32_Processor | Select-Object -First 1).VirtualizationFirmwareEnabled"])
            .output();
        if let Ok(o) = out {
            let text = String::from_utf8_lossy(&o.stdout);
            if text.to_lowercase().contains("true") { return true; }
        }
    }
    false
}

fn handle(method: &str, params: &Value) -> Result<Value, String> {
    let s = |key: &str| params.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
    match method {
        "ping" => Ok(json!({ "pong": true, "kernel": "multios-kernel" })),
        "sys.info" => Ok(sys_info()),
        "vm.info" => Ok(vm_info()),
        "fs.root" => {
            let base = ensure_root().map_err(|e| e.to_string())?;
            Ok(json!({ "root": base.to_string_lossy().to_string(), "display": "~/MultiOS" }))
        }
        "fs.list" => list_dir(&s("path")),
        "fs.stat" => stat_path(&s("path")),
        "fs.exists" => {
            let p = resolve(&s("path"))?;
            Ok(json!({ "exists": p.exists() }))
        }
        "fs.read" => read_file(&s("path")),
        "fs.write" => write_file(&s("path"), &s("content")),
        "fs.mkdir" => mkdir(&s("path")),
        "fs.delete" => delete(&s("path"), params.get("recursive").and_then(|v| v.as_bool()).unwrap_or(false)),
        "fs.rename" => rename(&s("from"), &s("to")),
        "fs.seed" => seed(&s("path")),
        _ => Err(format!("Неизвестный метод: {method}")),
    }
}

fn seed(rel: &str) -> Result<Value, String> {
    let base = ensure_root().map_err(|e| e.to_string())?;
    let dir = if rel.is_empty() { base.clone() } else { resolve(rel)? };
    fs::create_dir_all(dir.join("Документы")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("Картинки")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("Загрузки")).map_err(|e| e.to_string())?;
    let readme = dir.join("Документы").join("Добро пожаловать.txt");
    if !readme.exists() {
        fs::write(
            &readme,
            "Добро пожаловать в MultiOS!\n\nЭто настоящая папка на вашем диске:\n%USERPROFILE%\\MultiOS\n\nЕё содержимым управляет Rust-ядро, а окно показывает Python.\nПопробуйте создать файл, переименовать папку или открыть этот текст в TextEdit.\n",
        )
        .map_err(|e| e.to_string())?;
    }
    let note = dir.join("Документы").join("список дел.txt");
    if !note.exists() {
        fs::write(&note, "— открыть Finder\n— посчитать 15% от 2400\n— записать заметку\n").map_err(|e| e.to_string())?;
    }
    let calc = dir.join("Документы").join("расчёт.txt");
    if !calc.exists() {
        fs::write(&calc, "Бюджет на месяц\nАренда: 30000\nИнтернет: 700\nПродукты: 12000\nИтого: 42700\n").map_err(|e| e.to_string())?;
    }
    let pic = dir.join("Картинки").join("обои.txt");
    if !pic.exists() {
        fs::write(&pic, "Папка для изображений. Можно хранить что угодно.\n").map_err(|e| e.to_string())?;
    }
    Ok(json!({ "seeded": true }))
}

fn respond(id: Value, ok: bool, result: Option<Value>, error: Option<String>) {
    let resp = Response { id, ok, result, error };
    let out = serde_json::to_string(&resp).unwrap_or_else(|_| "{\"ok\":false,\"error\":\"serialize\"}".into());
    let mut stdout = io::stdout().lock();
    let _ = writeln!(stdout, "{out}");
    let _ = stdout.flush();
}

fn main() {
    let stdin = io::stdin();
    let reader = stdin.lock();
    for line in reader.lines() {
        let Ok(line) = line else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        match serde_json::from_str::<Request>(trimmed) {
            Ok(req) => match handle(&req.method, &req.params) {
                Ok(result) => respond(req.id, true, Some(result), None),
                Err(err) => respond(req.id, false, None, Some(err)),
            },
            Err(e) => {
                respond(Value::Null, false, None, Some(format!("Некорректный запрос: {e}")));
            }
        }
    }
}
