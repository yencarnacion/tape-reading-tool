package marketcalendar

import "time"

// Times passed to these functions are in America/New_York. The consolidated
// equities session first opens Sunday 2026-12-06 at 21:00 for Monday's trade date.
func HasOvernight(day time.Time) bool {
	y, m, d := day.Date()
	return y > 2026 || y == 2026 && m == time.December && d >= 7
}

// TradeDay returns the civil date that labels the data, including late on
// the evening before a trading day. Holidays never borrow a later session.
func TradeDay(at time.Time) time.Time {
	if at.Hour() >= 21 {
		next := at.AddDate(0, 0, 1)
		if HasOvernight(next) && IsTradingDay(next) {
			return next
		}
	}
	return at
}

// EquitySession returns half-open stock feed bounds for a trade date.
func EquitySession(day time.Time) Session {
	regular := RegularSession(day)
	if regular.Open.IsZero() {
		return Session{}
	}
	start := regular.Open.Add(-5*time.Hour - 30*time.Minute)
	if HasOvernight(day) {
		start = start.Add(-7 * time.Hour)
	}
	lateClose := 20
	if regular.Close.Hour() == 13 {
		lateClose = 17
	}
	end := time.Date(day.Year(), day.Month(), day.Day(), lateClose, 0, 0, 0, day.Location())
	return Session{start, end}
}

// TradeClock resolves a wall clock specified against a trade-date label.
func TradeClock(at time.Time) time.Time {
	if HasOvernight(at) && at.Hour() >= 21 && IsTradingDay(at) {
		return at.AddDate(0, 0, -1)
	}
	return at
}
