use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanFolderRequest {
    pub input_dir: String,
    pub recursive: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPdfFile {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
}

fn collect_pdfs(dir: &Path, recursive: bool, out: &mut Vec<DiscoveredPdfFile>) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("Failed to read directory: {e}"))?;

    for entry in entries {
        let entry = entry.map_err(|e| format!("Directory entry error: {e}"))?;
        let path: PathBuf = entry.path();

        if path.is_dir() && recursive {
            collect_pdfs(&path, true, out)?;
        } else if path.is_file() {
            let is_pdf = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("pdf"))
                .unwrap_or(false);

            if is_pdf {
                let meta = fs::metadata(&path).map_err(|e| format!("Metadata error: {e}"))?;
                let file_name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("document.pdf")
                    .to_string();

                out.push(DiscoveredPdfFile {
                    path: path.to_string_lossy().to_string(),
                    file_name,
                    size_bytes: meta.len(),
                });
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn scan_pdf_folder(request: ScanFolderRequest) -> Result<Vec<DiscoveredPdfFile>, String> {
    let root = Path::new(&request.input_dir);
    if !root.is_dir() {
        return Err("Input path is not a valid directory.".to_string());
    }
    let mut files = Vec::new();
    collect_pdfs(root, request.recursive, &mut files)?;
    Ok(files)
}

#[tauri::command]
fn read_local_file_bytes(file_path: String) -> Result<Vec<u8>, String> {
    fs::read(&file_path).map_err(|e| format!("Failed to read file {file_path}: {e}"))
}

#[tauri::command]
fn write_local_file_bytes(output_path: String, bytes: Vec<u8>) -> Result<(), String> {
    if let Some(parent) = Path::new(&output_path).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create output dir: {e}"))?;
    }
    fs::write(&output_path, bytes).map_err(|e| format!("Failed to write file {output_path}: {e}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            scan_pdf_folder,
            read_local_file_bytes,
            write_local_file_bytes
        ])
        .run(tauri::generate_context!())
        .expect("error while running PDFToolbox Desktop Pro");
}
