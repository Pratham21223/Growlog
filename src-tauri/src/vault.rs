use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use crate::error::AppError;

/// Writes a file by creating a sibling temp file, syncing it, then renaming it
/// over the destination. The rename is atomic on Linux filesystems, so a crash
/// never leaves a half-written note.
#[allow(dead_code)] // first used by the vault service in M1/M7
pub fn atomic_write(path: &Path, contents: &[u8]) -> Result<(), AppError> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::new("path", "The destination has no parent directory."))?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::io(format!("Cannot create {}", parent.display()), error))?;

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AppError::new("path", "The destination has no file name."))?;
    let temp_path = parent.join(format!(".{file_name}.growlog-tmp-{}", uuid::Uuid::now_v7()));

    let result = (|| -> Result<(), AppError> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)
            .map_err(|error| {
                AppError::io(format!("Cannot create {}", temp_path.display()), error)
            })?;
        file.write_all(contents).map_err(|error| {
            AppError::io(format!("Cannot write {}", temp_path.display()), error)
        })?;
        file.sync_all()
            .map_err(|error| AppError::io(format!("Cannot sync {}", temp_path.display()), error))?;
        drop(file);
        fs::rename(&temp_path, path)
            .map_err(|error| AppError::io(format!("Cannot replace {}", path.display()), error))?;
        Ok(())
    })();

    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

/// Joins a user-provided relative path to the vault root and rejects escapes.
#[allow(dead_code)] // first used by vault note commands in M1/M7
pub fn resolve_in_vault(vault_root: &Path, relative: &str) -> Result<PathBuf, AppError> {
    let relative_path = Path::new(relative);
    if relative_path.is_absolute() {
        return Err(AppError::new("path", "Absolute paths are not allowed."));
    }

    for component in relative_path.components() {
        if matches!(
            component,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        ) {
            return Err(AppError::new("path", "Path traversal is not allowed."));
        }
    }

    Ok(vault_root.join(relative_path))
}

fn copy_tree(source: &Path, target: &Path) -> Result<(), AppError> {
    for entry in walkdir::WalkDir::new(source) {
        let entry = entry.map_err(|error| AppError::io("Cannot read the vault", error))?;
        let relative = entry
            .path()
            .strip_prefix(source)
            .map_err(|_| AppError::new("path", "Invalid vault path."))?;
        let destination = target.join(relative);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&destination).map_err(|error| {
                AppError::io(format!("Cannot create {}", destination.display()), error)
            })?;
        } else if entry.file_type().is_file() {
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent).map_err(|error| {
                    AppError::io(format!("Cannot create {}", parent.display()), error)
                })?;
            }
            fs::copy(entry.path(), &destination).map_err(|error| {
                AppError::io(
                    format!(
                        "Cannot copy {} to {}",
                        entry.path().display(),
                        destination.display()
                    ),
                    error,
                )
            })?;
        }
    }
    Ok(())
}

/// Moves an existing vault to a new, empty directory. The source is left
/// untouched if the copy fails.
pub fn relocate_vault(source: &Path, target: &Path) -> Result<(), AppError> {
    let source = source
        .canonicalize()
        .map_err(|error| AppError::io("Cannot resolve the current vault", error))?;
    if !source.is_dir() {
        return Err(AppError::new(
            "not_found",
            "The current vault directory does not exist.",
        ));
    }

    let file_name = target
        .file_name()
        .ok_or_else(|| AppError::new("path", "Choose a folder for the vault."))?;
    let target_parent = target
        .parent()
        .ok_or_else(|| AppError::new("path", "Choose a folder for the vault."))?;
    fs::create_dir_all(target_parent)
        .map_err(|error| AppError::io("Cannot create the new vault parent", error))?;
    let canonical_parent = target_parent
        .canonicalize()
        .map_err(|error| AppError::io("Cannot resolve the new vault parent", error))?;
    let target = canonical_parent.join(file_name);

    if target == source {
        return Ok(());
    }
    if target.starts_with(&source) || source.starts_with(&target) {
        return Err(AppError::new(
            "path",
            "The new vault must be outside the current vault (and must not contain it).",
        ));
    }

    if target.exists() {
        if !target.is_dir() {
            return Err(AppError::new(
                "path",
                "The selected vault path is not a directory.",
            ));
        }
        let mut entries = fs::read_dir(&target)
            .map_err(|error| AppError::io("Cannot read the selected folder", error))?;
        if entries.next().is_some() {
            return Err(AppError::new(
                "path",
                "Choose an empty folder for the new vault.",
            ));
        }
        fs::remove_dir(&target)
            .map_err(|error| AppError::io("Cannot prepare the new vault folder", error))?;
    }

    if fs::rename(&source, &target).is_ok() {
        return Ok(());
    }

    if let Err(error) = copy_tree(&source, &target) {
        let _ = fs::remove_dir_all(&target);
        return Err(error);
    }
    if let Err(error) = fs::remove_dir_all(&source) {
        tracing::warn!(
            source = %source.display(),
            target = %target.display(),
            "vault copied but the old directory could not be removed: {error}"
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_write_creates_and_replaces_markdown() {
        let directory = tempfile::tempdir().expect("temp dir");
        let note = directory.path().join("Notes").join("example.md");

        atomic_write(&note, b"# First\n").expect("first write");
        assert_eq!(fs::read_to_string(&note).expect("read"), "# First\n");

        atomic_write(&note, b"# Second\n").expect("replace write");
        assert_eq!(fs::read_to_string(&note).expect("read"), "# Second\n");

        let leftovers = fs::read_dir(note.parent().expect("parent"))
            .expect("read dir")
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().contains("growlog-tmp"))
            .count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn attachment_bytes_round_trip() {
        let directory = tempfile::tempdir().expect("temp dir");
        let attachment = directory
            .path()
            .join("Attachments")
            .join("note-id")
            .join("image.png");
        let bytes = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

        atomic_write(&attachment, &bytes).expect("attachment write");
        assert_eq!(fs::read(&attachment).expect("attachment read"), bytes);
    }

    #[test]
    fn path_guard_rejects_traversal_and_absolute_paths() {
        let vault = Path::new("/home/user/Growlog");
        assert!(resolve_in_vault(vault, "CP/note.md").is_ok());
        assert!(resolve_in_vault(vault, "../outside.md").is_err());
        assert!(resolve_in_vault(vault, "/etc/passwd").is_err());
    }

    #[test]
    fn relocating_a_vault_moves_every_file() {
        let directory = tempfile::tempdir().expect("temp dir");
        let source = directory.path().join("old-vault");
        let target = directory.path().join("new-vault");
        fs::create_dir_all(source.join("CP/Notes")).expect("notes");
        fs::create_dir_all(source.join("Attachments/note")).expect("attachments");
        fs::create_dir_all(source.join(".trash")).expect("trash");
        fs::write(source.join("CP/Notes/example.md"), b"# Example\n").expect("note");
        fs::write(source.join("Attachments/note/image.png"), b"png").expect("image");
        fs::write(source.join(".trash/old.md"), b"old").expect("trash file");

        relocate_vault(&source, &target).expect("relocate");

        assert!(!source.exists());
        assert_eq!(
            fs::read_to_string(target.join("CP/Notes/example.md")).expect("note"),
            "# Example\n"
        );
        assert!(target.join("Attachments/note/image.png").is_file());
        assert!(target.join(".trash/old.md").is_file());
    }

    #[test]
    fn relocation_refuses_a_non_empty_target() {
        let directory = tempfile::tempdir().expect("temp dir");
        let source = directory.path().join("old-vault");
        let target = directory.path().join("new-vault");
        fs::create_dir_all(source.join("Notes")).expect("source");
        fs::write(source.join("Notes/note.md"), b"note").expect("note");
        fs::create_dir_all(&target).expect("target");
        fs::write(target.join("existing.txt"), b"existing").expect("existing");

        let error = relocate_vault(&source, &target).expect_err("error");
        assert_eq!(error.code, "path");
        assert!(source.join("Notes/note.md").is_file());
    }
}
