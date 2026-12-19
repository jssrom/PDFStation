use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

const MAX_READ_BYTES: u64 = 512 * 1024 * 1024;
const MAX_SCAN_DEPTH: usize = 16;

#[derive(Default)]
struct ApprovedBatchScope {
    input_root: Option<PathBuf>,
    output_root: Option<PathBuf>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFolderRequest {
    pub input_dir: String,
    pub output_dir: String,
    pub recursive: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPdfFile {
    pub path: String,
    pub relative_path: String,
    pub file_name: String,
    pub size_bytes: u64,
}

fn is_pdf_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false)
}

fn has_parent_traversal(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
}

fn collect_pdfs(
    root: &Path,
    dir: &Path,
    recursive: bool,
    depth: usize,
    out: &mut Vec<DiscoveredPdfFile>,
) -> Result<(), String> {
    if depth > MAX_SCAN_DEPTH {
        return Ok(());
    }
    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read directory: {e}"))?;

    for entry in entries {
        let entry = entry.map_err(|e| format!("Directory entry error: {e}"))?;
        let path: PathBuf = entry.path();

        let sym_meta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if sym_meta.file_type().is_symlink() {
            continue;
        }

        if sym_meta.is_dir() && recursive {
            collect_pdfs(root, &path, true, depth + 1, out)?;
        } else if sym_meta.is_file() && is_pdf_extension(&path) {
            if sym_meta.len() > MAX_READ_BYTES {
                continue;
            }
            let canonical = match fs::canonicalize(&path) {
                Ok(c) if c.starts_with(root) => c,
                _ => continue,
            };
            let rel = canonical
                .strip_prefix(root)
                .unwrap_or(&canonical)
                .to_string_lossy()
                .replace('\\', "/");
            let file_name = canonical
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("document.pdf")
                .to_string();

            out.push(DiscoveredPdfFile {
                path: canonical.to_string_lossy().to_string(),
                relative_path: rel,
                file_name,
                size_bytes: sym_meta.len(),
            });
        }
    }
    Ok(())
}

#[tauri::command]
fn scan_pdf_folder(
    request: ScanFolderRequest,
    scope: State<'_, Mutex<ApprovedBatchScope>>,
) -> Result<Vec<DiscoveredPdfFile>, String> {
    let input_raw = Path::new(&request.input_dir);
    if !input_raw.is_dir() {
        return Err("Input path is not a valid directory.".to_string());
    }
    let canonical_input =
        fs::canonicalize(input_raw).map_err(|e| format!("Failed to resolve input directory: {e}"))?;

    let output_raw = Path::new(&request.output_dir);
    if has_parent_traversal(output_raw) {
        return Err("Output path must not contain '..' traversal segments.".to_string());
    }
    fs::create_dir_all(output_raw).map_err(|e| format!("Failed to prepare output directory: {e}"))?;
    let canonical_output = fs::canonicalize(output_raw)
        .map_err(|e| format!("Failed to resolve output directory: {e}"))?;

    if canonical_output == canonical_input || (request.recursive && canonical_output.starts_with(&canonical_input)) {
        return Err("Output directory must be different from (and outside) the input directory to protect original PDFs.".to_string());
    }
    {
        let mut guard = scope.lock().map_err(|_| "Scope lock poisoned".to_string())?;
        guard.input_root = Some(canonical_input.clone());
        guard.output_root = Some(canonical_output);
    }

    let mut files = Vec::new();
    collect_pdfs(&canonical_input, &canonical_input, request.recursive, 0, &mut files)?;
    Ok(files)
}

#[tauri::command]
fn read_local_file_bytes(
    file_path: String,
    scope: State<'_, Mutex<ApprovedBatchScope>>,
) -> Result<String, String> {
    let allowed_root = {
        let guard = scope.lock().map_err(|_| "Scope lock poisoned".to_string())?;
        guard
            .input_root
            .clone()
            .ok_or_else(|| "No approved input directory set. Run scan_pdf_folder first.".to_string())?
    };

    let candidate = Path::new(&file_path);
    let sym_meta = fs::symlink_metadata(candidate)
        .map_err(|e| format!("Unable to inspect file metadata: {e}"))?;
    if sym_meta.file_type().is_symlink() {
        return Err("Reading symbolic links is disallowed.".to_string());
    }
    if sym_meta.len() > MAX_READ_BYTES {
        return Err("File exceeds 512 MB safety ceiling.".to_string());
    }

    let canonical = fs::canonicalize(candidate)
        .map_err(|e| format!("Unable to resolve input file path: {e}"))?;
    if !canonical.starts_with(&allowed_root) {
        return Err("Access denied: file is outside the approved input directory.".to_string());
    }
    if !is_pdf_extension(&canonical) {
        return Err("Access denied: only .pdf files may be read.".to_string());
    }

    let raw = fs::read(&canonical).map_err(|e| format!("Failed to read PDF file: {e}"))?;
    Ok(BASE64.encode(raw))
}

#[tauri::command]
fn write_local_file_bytes(
    relative_output_path: String,
    base64_bytes: String,
    scope: State<'_, Mutex<ApprovedBatchScope>>,
) -> Result<(), String> {
    let allowed_out = {
        let guard = scope.lock().map_err(|_| "Scope lock poisoned".to_string())?;
        guard
            .output_root
            .clone()
            .ok_or_else(|| "No approved output directory set. Run scan_pdf_folder first.".to_string())?
    };

    let rel_path = Path::new(&relative_output_path);
    if rel_path.is_absolute() || has_parent_traversal(rel_path) {
        return Err("Access denied: output path must be relative without '..'.".to_string());
    }
    if !is_pdf_extension(rel_path) {
        return Err("Access denied: only .pdf files may be written.".to_string());
    }

    let dest = allowed_out.join(rel_path);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create output subdir: {e}"))?;
        let canonical_parent = fs::canonicalize(parent)
            .map_err(|e| format!("Failed to resolve output subdir: {e}"))?;
        if !canonical_parent.starts_with(&allowed_out) {
            return Err("Access denied: output path escapes approved directory.".to_string());
        }
    }

    let mut final_dest = dest.clone();
    if final_dest.exists() {
        let stem = dest
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("output");
        let parent_dir = dest.parent().unwrap_or(&allowed_out);
        let mut suffix: u32 = 2;
        while final_dest.exists() {
            final_dest = parent_dir.join(format!("{stem}_{suffix}.pdf"));
            suffix += 1;
        }
    }

    if (base64_bytes.len() as u64) > (MAX_READ_BYTES * 4 / 3 + 16) {
        return Err("Output payload exceeds 512 MB safety ceiling.".to_string());
    }
    let bytes = BASE64.decode(base64_bytes).map_err(|e| format!("Invalid base64 payload: {e}"))?;
    fs::write(&final_dest, bytes).map_err(|e| format!("Failed to write output PDF: {e}"))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RotateFilesActionRequest {
    pub file_path: String,
    pub page_range: String,
    pub angle_degrees: u16,
    pub destination_copy_name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RotateFilesActionResponse {
    pub accepted: bool,
    pub destination_copy_name: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AndroidSharedBatchUri {
    pub uri: String,
    pub display_name: String,
    pub order_index0: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TempCleanupResponse {
    pub removed_count: u32,
}

#[tauri::command]
fn rotate_pages_files_action(request: RotateFilesActionRequest) -> Result<RotateFilesActionResponse, String> {
    if request.angle_degrees != 90 && request.angle_degrees != 180 && request.angle_degrees != 270 {
        return Err("Invalid rotation angle; must be 90, 180, or 270 degrees.".to_string());
    }
    let path = Path::new(&request.file_path);
    if has_parent_traversal(path) || !is_pdf_extension(path) {
        return Err("Access denied: invalid PDF path for Files action.".to_string());
    }
    Ok(RotateFilesActionResponse {
        accepted: true,
        destination_copy_name: request.destination_copy_name,
    })
}

#[tauri::command]
fn receive_android_shared_batch(mut items: Vec<AndroidSharedBatchUri>) -> Vec<AndroidSharedBatchUri> {
    items.sort_by_key(|item| item.order_index0);
    items
}

#[tauri::command]
fn cleanup_protected_temp_files() -> Result<TempCleanupResponse, String> {
    let temp_dir = std::env::temp_dir().join("pdf-station-protected-tmp");
    if !temp_dir.exists() {
        return Ok(TempCleanupResponse { removed_count: 0 });
    }
    let mut removed: u32 = 0;
    let entries = fs::read_dir(&temp_dir).map_err(|e| format!("Temp dir error: {e}"))?;
    for entry in entries.flatten() {
        if entry.path().is_file() && fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }
    Ok(TempCleanupResponse { removed_count: removed })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Mutex::new(ApprovedBatchScope::default()))
        .invoke_handler(tauri::generate_handler![
            scan_pdf_folder,
            read_local_file_bytes,
            write_local_file_bytes,
            rotate_pages_files_action,
            receive_android_shared_batch,
            cleanup_protected_temp_files
        ])
        .run(tauri::generate_context!())
        .expect("error while running PDF Station Desktop");
}
