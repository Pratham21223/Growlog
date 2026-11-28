use chrono::{Datelike, NaiveDate};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Frequency {
    Daily,
    Weekly,
}

impl Frequency {
    pub fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "daily" => Ok(Self::Daily),
            "weekly" => Ok(Self::Weekly),
            _ => Err(AppError::new(
                "validation",
                "Recurrence frequency must be daily or weekly.",
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Daily => "daily",
            Self::Weekly => "weekly",
        }
    }
}

pub fn weekday_bit(date: NaiveDate) -> i32 {
    1 << date.weekday().num_days_from_monday()
}

pub fn validate_weekdays(mask: i32) -> Result<i32, AppError> {
    if (1..=127).contains(&mask) {
        Ok(mask)
    } else {
        Err(AppError::new(
            "validation",
            "Select at least one weekday for a weekly recurrence.",
        ))
    }
}

pub fn matches(frequency: Frequency, weekdays: i32, date: NaiveDate) -> bool {
    match frequency {
        Frequency::Daily => true,
        Frequency::Weekly => weekdays & weekday_bit(date) != 0,
    }
}

pub fn next_date(
    frequency: Frequency,
    weekdays: i32,
    start: NaiveDate,
    end: Option<NaiveDate>,
    today: NaiveDate,
    horizon_days: i64,
) -> Option<NaiveDate> {
    let mut cursor = start.max(today);
    let hard_limit = cursor + chrono::Duration::days(horizon_days);
    let stop = end.unwrap_or(hard_limit).min(hard_limit);
    while cursor <= stop {
        if matches(frequency, weekdays, cursor) {
            return Some(cursor);
        }
        cursor += chrono::Duration::days(1);
    }
    None
}

pub fn describe(frequency: Frequency, weekdays: i32) -> String {
    if frequency == Frequency::Daily {
        return "Every day".to_string();
    }
    let names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let selected: Vec<&str> = names
        .iter()
        .enumerate()
        .filter(|(index, _)| weekdays & (1 << index) != 0)
        .map(|(_, name)| *name)
        .collect();
    if selected.len() == 7 {
        "Every day".to_string()
    } else if selected == ["Mon", "Tue", "Wed", "Thu", "Fri"] {
        "Weekdays (Mon–Fri)".to_string()
    } else {
        selected.join(", ")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").expect("date")
    }

    #[test]
    fn daily_matches_every_day() {
        let frequency = Frequency::Daily;
        assert!(matches(frequency, 127, date("2026-11-28")));
        assert!(matches(frequency, 127, date("2026-11-29")));
    }

    #[test]
    fn weekly_matches_selected_weekdays() {
        let friday = date("2026-11-27");
        let saturday = date("2026-11-28");
        let monday_friday = 0b00011111;
        assert!(matches(Frequency::Weekly, monday_friday, friday));
        assert!(!matches(Frequency::Weekly, monday_friday, saturday));
        let sunday = 0b01000000;
        assert!(matches(Frequency::Weekly, sunday, date("2026-11-29")));
    }

    #[test]
    fn next_date_respects_start_and_end() {
        let next = next_date(
            Frequency::Weekly,
            0b00000001,
            date("2026-11-28"),
            Some(date("2026-12-31")),
            date("2026-11-28"),
            366,
        );
        assert_eq!(next, Some(date("2026-11-30")));
        assert_eq!(
            next_date(
                Frequency::Weekly,
                0b00000001,
                date("2026-11-28"),
                Some(date("2026-11-29")),
                date("2026-11-28"),
                366,
            ),
            None
        );
    }
}
