use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::{DateTime, Local, Utc};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::repositories::settings as settings_repo;
use crate::error::AppError;
use crate::paths::AppPaths;
use crate::time::now_utc;

#[derive(Debug, Serialize, Deserialize)]
struct BackupManifest {
    format_version: u32,
    app_version: String,
    schema_version: i64,
    created_at: String,
    vault_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct RestoreMarker {
    staging_dir: String,
    target_vault_path: String,
    safety_backup: String,
    created_at: String,
}

fn copy_file(source: &Path, target: &Path) -> Result<(), AppError> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| AppError::io(format!("Cannot create {}", parent.display()), error))?;
    }
    fs::copy(source, target).map_err(|error| {
        AppError::io(
            format!("Cannot copy {} to {}", source.display(), target.display()),
            error,
        )
    })?;
    Ok(())
}

fn copy_directory(source: &Path, target: &Path) -> Result<(), AppError> {
    if !source.is_dir() {
        return Ok(());
    }
    for entry in WalkDir::new(source) {
        let entry = entry.map_err(|error| AppError::io("Cannot walk directory", error))?;
        let relative = entry
            .path()
            .strip_prefix(source)
            .map_err(|_| AppError::new("path", "Invalid backup path."))?;
        let destination = target.join(relative);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&destination).map_err(|error| {
                AppError::io(format!("Cannot create {}", destination.display()), error)
            })?;
        } else if entry.file_type().is_file() {
            copy_file(entry.path(), &destination)?;
        }
    }
    Ok(())
}

fn move_path(source: &Path, target: &Path) -> Result<(), AppError> {
    if !source.exists() {
        return Ok(());
    }
    if fs::rename(source, target).is_ok() {
        return Ok(());
    }
    copy_directory(source, target)?;
    if source.is_dir() {
        fs::remove_dir_all(source)
            .map_err(|error| AppError::io("Cannot remove the original directory", error))?;
    } else {
        fs::remove_file(source)
            .map_err(|error| AppError::io("Cannot remove the original file", error))?;
    }
    Ok(())
}

pub fn create_backup(
    connection: &Connection,
    paths: &AppPaths,
    vault_path: &Path,
    app_version: &str,
) -> Result<BackupInfo, AppError> {
    fs::create_dir_all(&paths.backups_dir)
        .map_err(|error| AppError::io("Cannot create the backups directory", error))?;
    let stamp = Local::now().format("%Y%m%dT%H%M%S");
    let file_name = format!("growlog-{stamp}.zip");
    let zip_path = paths.backups_dir.join(&file_name);
    let staging = paths
        .staging_dir
        .join(format!("backup-{}", uuid::Uuid::now_v7()));
    fs::create_dir_all(&staging)
        .map_err(|error| AppError::io("Cannot create backup staging", error))?;

    let result = (|| -> Result<(), AppError> {
        let snapshot_path = staging.join("growlog.sqlite3");
        {
            let mut destination = Connection::open(&snapshot_path)?;
            let backup = rusqlite::backup::Backup::new(connection, &mut destination)
                .map_err(|error| AppError::new("backup", error.to_string()))?;
            backup
                .run_to_completion(10, Duration::from_millis(20), None)
                .map_err(|error| AppError::new("backup", error.to_string()))?;
        }

        let vault_copy = staging.join("vault");
        copy_directory(vault_path, &vault_copy)?;

        let manifest = BackupManifest {
            format_version: 1,
            app_version: app_version.to_string(),
            schema_version: crate::db::schema_version(connection)?,
            created_at: now_utc(),
            vault_path: vault_path.display().to_string(),
        };
        fs::write(
            staging.join("manifest.json"),
            serde_json::to_vec_pretty(&manifest)
                .map_err(|error| AppError::new("backup", error.to_string()))?,
        )
        .map_err(|error| AppError::io("Cannot write backup manifest", error))?;

        let file = File::create(&zip_path)
            .map_err(|error| AppError::io("Cannot create the backup archive", error))?;
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        for entry in WalkDir::new(&staging) {
            let entry = entry.map_err(|error| AppError::io("Cannot walk backup staging", error))?;
            if !entry.file_type().is_file() {
                continue;
            }
            let relative = entry
                .path()
                .strip_prefix(&staging)
                .map_err(|_| AppError::new("backup", "Invalid backup staging path."))?;
            let name = relative
                .components()
                .map(|component| component.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            zip.start_file(name, options)
                .map_err(|error| AppError::new("backup", error.to_string()))?;
            let mut input = File::open(entry.path())
                .map_err(|error| AppError::io("Cannot read a backup input", error))?;
            std::io::copy(&mut input, &mut zip)
                .map_err(|error| AppError::new("backup", error.to_string()))?;
        }
        zip.finish()
            .map_err(|error| AppError::new("backup", error.to_string()))?;
        Ok(())
    })();

    let _ = fs::remove_dir_all(&staging);
    result?;

    let size = fs::metadata(&zip_path)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    Ok(BackupInfo {
        path: zip_path.display().to_string(),
        file_name,
        size_bytes: size,
        created_at: now_utc(),
    })
}

pub fn list_backups(paths: &AppPaths) -> Result<Vec<BackupInfo>, AppError> {
    if !paths.backups_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut backups = Vec::new();
    for entry in fs::read_dir(&paths.backups_dir)
        .map_err(|error| AppError::io("Cannot read the backups directory", error))?
    {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) != Some("zip") {
            continue;
        }
        let metadata = entry.metadata()?;
        let created_at = metadata
            .modified()
            .ok()
            .map(|time| DateTime::<Utc>::from(time).to_rfc3339())
            .unwrap_or_else(now_utc);
        backups.push(BackupInfo {
            path: path.display().to_string(),
            file_name: path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("backup.zip")
                .to_string(),
            size_bytes: metadata.len(),
            created_at,
        });
    }
    backups.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(backups)
}

fn extract_backup(archive_path: &Path, staging: &Path) -> Result<(), AppError> {
    let file = File::open(archive_path)
        .map_err(|error| AppError::io("Cannot open the backup archive", error))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|error| AppError::new("backup", format!("Invalid backup archive: {error}")))?;

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| AppError::new("backup", error.to_string()))?;
        let name = entry
            .name()
            .map_err(|error| AppError::new("backup", error.to_string()))?
            .to_string();
        let Some(enclosed) = entry.enclosed_name() else {
            return Err(AppError::new(
                "backup",
                "The archive contains an unsafe path.",
            ));
        };
        if !name.starts_with("manifest.json")
            && !name.starts_with("growlog.sqlite3")
            && !name.starts_with("vault/")
        {
            continue;
        }
        let target = staging.join(&enclosed);
        if entry.is_dir() {
            fs::create_dir_all(&target)
                .map_err(|error| AppError::io("Cannot create extracted directory", error))?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| AppError::io("Cannot create extracted directory", error))?;
        }
        let mut output = File::create(&target)
            .map_err(|error| AppError::io("Cannot write extracted file", error))?;
        std::io::copy(&mut entry, &mut output)
            .map_err(|error| AppError::io("Cannot extract the backup", error))?;
    }
    Ok(())
}

pub fn delete_backup(paths: &AppPaths, path: &Path) -> Result<(), AppError> {
    let canonical = path
        .canonicalize()
        .map_err(|_| AppError::new("not_found", "Backup not found."))?;
    let backups = paths
        .backups_dir
        .canonicalize()
        .map_err(|_| AppError::new("not_found", "Backups directory not found."))?;
    if !canonical.starts_with(&backups)
        || canonical.extension().and_then(|value| value.to_str()) != Some("zip")
    {
        return Err(AppError::new(
            "validation",
            "Only backups created by Growlog can be deleted.",
        ));
    }
    fs::remove_file(&canonical).map_err(|error| AppError::io("Cannot delete the backup", error))?;
    Ok(())
}

pub fn prepare_restore(
    connection: &Connection,
    paths: &AppPaths,
    vault_path: &Path,
    backup_path: &Path,
    app_version: &str,
) -> Result<String, AppError> {
    let canonical_backup = backup_path
        .canonicalize()
        .map_err(|_| AppError::new("not_found", "Backup not found."))?;
    let canonical_backups = paths
        .backups_dir
        .canonicalize()
        .map_err(|_| AppError::new("not_found", "Backups directory not found."))?;
    if !canonical_backup.starts_with(&canonical_backups) {
        return Err(AppError::new(
            "validation",
            "Only backups created by Growlog can be restored.",
        ));
    }

    let staging = paths
        .staging_dir
        .join(format!("restore-{}", uuid::Uuid::now_v7()));
    fs::create_dir_all(&staging)
        .map_err(|error| AppError::io("Cannot create restore staging", error))?;
    extract_backup(&canonical_backup, &staging)?;

    let manifest_path = staging.join("manifest.json");
    let manifest_data = fs::read(&manifest_path)
        .map_err(|_| AppError::new("backup", "The backup is missing its manifest."))?;
    let manifest: BackupManifest = serde_json::from_slice(&manifest_data)
        .map_err(|_| AppError::new("backup", "The backup manifest is invalid."))?;
    if manifest.format_version != 1 {
        let _ = fs::remove_dir_all(&staging);
        return Err(AppError::new(
            "backup",
            "This backup format is not supported by this version of Growlog.",
        ));
    }
    if manifest.schema_version > crate::db::schema_version(connection)? {
        let _ = fs::remove_dir_all(&staging);
        return Err(AppError::new(
            "backup",
            "This backup was created by a newer schema. Upgrade Growlog first.",
        ));
    }

    let staged_db = staging.join("growlog.sqlite3");
    if !staged_db.is_file() {
        let _ = fs::remove_dir_all(&staging);
        return Err(AppError::new("backup", "The backup has no database."));
    }
    {
        let staged = Connection::open(&staged_db)?;
        let integrity: String = staged.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;
        if integrity != "ok" {
            let _ = fs::remove_dir_all(&staging);
            return Err(AppError::new("backup", "The backup database is corrupt."));
        }
        // Keep the restored database pointing at the current vault location.
        settings_repo::set(&staged, "vault_path", &vault_path.display().to_string())?;
    }

    let safety = create_backup(connection, paths, vault_path, app_version)?;
    let marker = RestoreMarker {
        staging_dir: staging.display().to_string(),
        target_vault_path: vault_path.display().to_string(),
        safety_backup: safety.path.clone(),
        created_at: now_utc(),
    };
    fs::write(
        paths.app_data_dir.join("restore-pending.json"),
        serde_json::to_vec_pretty(&marker)
            .map_err(|error| AppError::new("backup", error.to_string()))?,
    )
    .map_err(|error| AppError::io("Cannot write the restore marker", error))?;

    Ok(safety.path)
}

pub fn apply_pending_restore(app_data_dir: &Path) -> Result<Option<String>, AppError> {
    let marker_path = app_data_dir.join("restore-pending.json");
    if !marker_path.is_file() {
        return Ok(None);
    }
    let marker_data = fs::read(&marker_path)
        .map_err(|error| AppError::io("Cannot read the restore marker", error))?;
    let marker: RestoreMarker = serde_json::from_slice(&marker_data)
        .map_err(|_| AppError::new("backup", "The restore marker is invalid."))?;
    let staging = PathBuf::from(&marker.staging_dir);
    let target_vault = PathBuf::from(&marker.target_vault_path);
    let db_path = app_data_dir.join("growlog.sqlite3");
    let staged_db = staging.join("growlog.sqlite3");
    let staged_vault = staging.join("vault");
    if !staged_db.is_file() {
        let _ = fs::remove_file(&marker_path);
        return Err(AppError::new(
            "backup",
            "The staged restore database is missing.",
        ));
    }

    let stamp = Local::now().format("%Y%m%dT%H%M%S");
    let safety_dir = app_data_dir.join(format!("pre-restore-{stamp}"));
    fs::create_dir_all(&safety_dir)
        .map_err(|error| AppError::io("Cannot create restore safety directory", error))?;

    let db_existed = db_path.exists();
    let vault_existed = target_vault.exists();
    let mut db_moved = false;
    let mut vault_moved = false;

    let result = (|| -> Result<(), AppError> {
        if db_existed {
            move_path(&db_path, &safety_dir.join("growlog.sqlite3"))?;
            db_moved = true;
        }
        if vault_existed {
            move_path(&target_vault, &safety_dir.join("vault"))?;
            vault_moved = true;
        }
        move_path(&staged_db, &db_path)?;
        if staged_vault.is_dir() {
            move_path(&staged_vault, &target_vault)?;
        } else {
            fs::create_dir_all(&target_vault)
                .map_err(|error| AppError::io("Cannot create the restored vault", error))?;
        }
        Ok(())
    })();

    if let Err(error) = result {
        // Best-effort rollback: put the original database and vault back.
        if db_path.exists() && db_existed {
            let _ = fs::remove_file(&db_path);
            let _ = move_path(&safety_dir.join("growlog.sqlite3"), &db_path);
        }
        if target_vault.exists() && vault_existed {
            let _ = fs::remove_dir_all(&target_vault);
            let _ = move_path(&safety_dir.join("vault"), &target_vault);
        }
        let _ = db_moved;
        let _ = vault_moved;
        return Err(error);
    }

    let _ = fs::remove_file(&marker_path);
    let _ = fs::remove_dir_all(&staging);
    Ok(Some(format!(
        "Restored from {}. Safety copy: {}",
        marker.created_at, marker.safety_backup
    )))
}
