use chrono::{Datelike, NaiveDate};

use crate::error::AppError;

pub fn parse_date(value: &str) -> Result<NaiveDate, AppError> {
    NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| AppError::new("validation", "Date must be YYYY-MM-DD."))
}

pub fn validate_date(value: &str) -> Result<String, AppError> {
    parse_date(value)?;
    Ok(value.to_string())
}

pub fn days_between(start: &str, end: &str) -> Result<i64, AppError> {
    Ok((parse_date(end)? - parse_date(start)?).num_days())
}

pub fn week_bounds(date: NaiveDate) -> (NaiveDate, NaiveDate) {
    let weekday = date.weekday().num_days_from_monday() as i64;
    let start = date - chrono::Duration::days(weekday);
    (start, start + chrono::Duration::days(6))
}

pub fn month_bounds(date: NaiveDate) -> (NaiveDate, NaiveDate) {
    let start = date.with_day(1).expect("first day of month");
    let next_month = if date.month() == 12 {
        NaiveDate::from_ymd_opt(date.year() + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(date.year(), date.month() + 1, 1)
    }
    .expect("first day of next month");
    (start, next_month - chrono::Duration::days(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_measures_dates() {
        assert!(parse_date("2026-11-28").is_ok());
        assert!(parse_date("28-11-2026").is_err());
        assert_eq!(days_between("2026-11-24", "2026-11-28").expect("days"), 4);
        assert_eq!(days_between("2026-12-31", "2027-01-01").expect("days"), 1);
    }

    #[test]
    fn week_and_month_bounds() {
        let date = parse_date("2026-11-28").expect("date"); // Saturday
        let (start, end) = week_bounds(date);
        assert_eq!(start.to_string(), "2026-11-23");
        assert_eq!(end.to_string(), "2026-11-29");
        let (month_start, month_end) = month_bounds(date);
        assert_eq!(month_start.to_string(), "2026-11-01");
        assert_eq!(month_end.to_string(), "2026-11-30");
        let (december_start, december_end) = month_bounds(parse_date("2026-12-15").expect("date"));
        assert_eq!(december_start.to_string(), "2026-12-01");
        assert_eq!(december_end.to_string(), "2026-12-31");
    }
}
