use chrono::{Local, SecondsFormat, Utc};

pub fn now_utc() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn today_local() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

/// Captures the completion instant and its local calendar day from a single
/// `Local::now()` call so midnight cannot split the two values.
pub fn completion_stamp() -> (String, String) {
    let now = Local::now();
    (
        now.with_timezone(&Utc)
            .to_rfc3339_opts(SecondsFormat::Millis, true),
        now.format("%Y-%m-%d").to_string(),
    )
}
