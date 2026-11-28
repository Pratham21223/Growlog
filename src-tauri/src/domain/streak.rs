use chrono::NaiveDate;
use std::collections::BTreeSet;

/// A day is active when at least one task was completed on that local date.
/// `dates` may contain duplicates; they are deduplicated.
pub fn current_streak(dates: &[NaiveDate], today: NaiveDate) -> i64 {
    let days: BTreeSet<NaiveDate> = dates.iter().copied().collect();
    let mut cursor = if days.contains(&today) {
        today
    } else {
        let yesterday = today - chrono::Duration::days(1);
        if days.contains(&yesterday) {
            yesterday
        } else {
            return 0;
        }
    };

    let mut streak = 0;
    while days.contains(&cursor) {
        streak += 1;
        cursor -= chrono::Duration::days(1);
    }
    streak
}

pub fn longest_streak(dates: &[NaiveDate]) -> i64 {
    let days: BTreeSet<NaiveDate> = dates.iter().copied().collect();
    let mut longest = 0;
    let mut current = 0;
    let mut previous: Option<NaiveDate> = None;

    for day in days {
        current = match previous {
            Some(previous) if day == previous + chrono::Duration::days(1) => current + 1,
            _ => 1,
        };
        longest = longest.max(current);
        previous = Some(day);
    }
    longest
}

pub fn total_active_days(dates: &[NaiveDate]) -> i64 {
    dates.iter().copied().collect::<BTreeSet<_>>().len() as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").expect("date")
    }

    fn dates(values: &[&str]) -> Vec<NaiveDate> {
        values.iter().map(|value| date(value)).collect()
    }

    #[test]
    fn no_activity_has_no_streak() {
        assert_eq!(current_streak(&[], date("2026-11-28")), 0);
        assert_eq!(longest_streak(&[]), 0);
        assert_eq!(
            current_streak(&dates(&["2026-11-20"]), date("2026-11-28")),
            0
        );
    }

    #[test]
    fn today_is_given_grace_until_midnight() {
        assert_eq!(
            current_streak(&dates(&["2026-11-27", "2026-11-26"]), date("2026-11-28")),
            2
        );
        assert_eq!(
            current_streak(&dates(&["2026-11-28", "2026-11-27"]), date("2026-11-28")),
            2
        );
    }

    #[test]
    fn counts_consecutive_days_and_duplicates_once() {
        let values = dates(&[
            "2026-11-24",
            "2026-11-25",
            "2026-11-26",
            "2026-11-27",
            "2026-11-28",
            "2026-11-28",
        ]);
        assert_eq!(current_streak(&values, date("2026-11-28")), 5);
        assert_eq!(longest_streak(&values), 5);
        assert_eq!(total_active_days(&values), 5);
    }

    #[test]
    fn broken_streak_only_counts_the_latest_run() {
        let values = dates(&["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-27"]);
        assert_eq!(current_streak(&values, date("2026-11-28")), 1);
        assert_eq!(longest_streak(&values), 3);
    }

    #[test]
    fn crosses_month_and_year_boundaries() {
        let values = dates(&["2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02"]);
        assert_eq!(longest_streak(&values), 4);
        assert_eq!(current_streak(&values, date("2026-01-02")), 4);
        assert_eq!(current_streak(&values, date("2026-01-03")), 4);
        assert_eq!(current_streak(&values, date("2026-01-04")), 0);
    }
}
