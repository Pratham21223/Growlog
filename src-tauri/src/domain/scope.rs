use crate::error::AppError;

const RESERVED_SLUGS: &[&str] = &["notes", "attachments", "trash"];

pub fn slugify(name: &str) -> String {
    let mut slug = String::new();
    let mut pending_separator = false;

    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            if pending_separator && !slug.is_empty() {
                slug.push('-');
            }
            pending_separator = false;
            slug.push(character.to_ascii_lowercase());
        } else {
            pending_separator = true;
        }
    }

    let slug = slug.trim_matches('-').to_string();
    let slug = if slug.is_empty() {
        "scope".to_string()
    } else {
        slug
    };
    let mut slug = slug.chars().take(48).collect::<String>();
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        slug.push_str("scope");
    }

    if RESERVED_SLUGS.contains(&slug.as_str()) {
        format!("{slug}-scope")
    } else {
        slug
    }
}

pub fn validate_name(name: &str) -> Result<String, AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::new("validation", "Scope name cannot be empty."));
    }
    if trimmed.chars().count() > 60 {
        return Err(AppError::new(
            "validation",
            "Scope name must be 60 characters or fewer.",
        ));
    }
    Ok(trimmed.to_string())
}

pub fn validate_description(description: &str) -> Result<String, AppError> {
    let trimmed = description.trim();
    if trimmed.chars().count() > 500 {
        return Err(AppError::new(
            "validation",
            "Scope description must be 500 characters or fewer.",
        ));
    }
    Ok(trimmed.to_string())
}

pub fn validate_color(color: &str) -> Result<String, AppError> {
    let valid = color.len() == 7
        && color.starts_with('#')
        && color
            .chars()
            .skip(1)
            .all(|character| character.is_ascii_hexdigit());
    if valid {
        Ok(color.to_ascii_lowercase())
    } else {
        Err(AppError::new(
            "validation",
            "Scope color must be a hex color such as #2e7d4f.",
        ))
    }
}

pub fn validate_icon(icon: &str) -> Result<String, AppError> {
    let valid = !icon.is_empty()
        && icon.len() <= 40
        && icon.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        });
    if valid {
        Ok(icon.to_string())
    } else {
        Err(AppError::new("validation", "Invalid scope icon."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugify_common_names() {
        assert_eq!(slugify("System Design"), "system-design");
        assert_eq!(slugify("  CP  "), "cp");
        assert_eq!(slugify("C++"), "c");
        assert_eq!(slugify("Python / Learning"), "python-learning");
        assert_eq!(slugify("---"), "scope");
    }

    #[test]
    fn slugify_avoids_vault_reserved_folders() {
        assert_eq!(slugify("Notes"), "notes-scope");
        assert_eq!(slugify("Attachments"), "attachments-scope");
        assert_eq!(slugify("Trash"), "trash-scope");
    }

    #[test]
    fn validation_rejects_empty_and_long_names() {
        assert!(validate_name("  ").is_err());
        assert!(validate_name(&"a".repeat(61)).is_err());
        assert_eq!(validate_name("  CP  ").expect("valid"), "CP");
    }

    #[test]
    fn validation_checks_colors() {
        assert_eq!(validate_color("#2E7D4F").expect("valid"), "#2e7d4f");
        assert!(validate_color("green").is_err());
        assert!(validate_color("#12345").is_err());
    }
}
