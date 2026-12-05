// Package marketcalendar defines the scheduled regular sessions for US equities.
package marketcalendar

import "time"

// IsTradingDay interprets the civil date in the supplied location.
func IsTradingDay(d time.Time) bool {
	y, m, day := d.Date()
	midnight := time.Date(y, m, day, 0, 0, 0, 0, d.Location())
	w := d.Weekday()
	if w == time.Saturday || w == time.Sunday {
		return false
	}
	switch m {
	case time.January:
		if day == 1 || day == 2 && w == time.Monday || y >= 1998 && w == time.Monday && day >= 15 && day <= 21 {
			return false
		}
	case time.February:
		if w == time.Monday && day >= 15 && day <= 21 {
			return false
		}
	case time.March, time.April:
		if midnight.Equal(goodFriday(y, d.Location())) {
			return false
		}
	case time.May:
		if w == time.Monday && day > 24 {
			return false
		}
	case time.June:
		if y >= 2022 && observed(day, w, 19) {
			return false
		}
	case time.July:
		if observed(day, w, 4) {
			return false
		}
	case time.September:
		if w == time.Monday && day <= 7 {
			return false
		}
	case time.November:
		if w == time.Thursday && day >= 22 && day <= 28 {
			return false
		}
	case time.December:
		if observed(day, w, 25) {
			return false
		}
	}
	// One-off exchange closures in recent historical sessions.
	switch midnight.Format(time.DateOnly) {
	case "2001-09-11", "2001-09-12", "2001-09-13", "2001-09-14", "2004-06-11", "2007-01-02", "2012-10-29", "2012-10-30", "2018-12-05", "2025-01-09":
		return false
	}
	return true
}

func observed(day int, weekday time.Weekday, holiday int) bool {
	return day == holiday || day == holiday-1 && weekday == time.Friday || day == holiday+1 && weekday == time.Monday
}

type Session struct{ Open, Close time.Time }

// RegularSession returns zero bounds on a closed date. The exchange publishes
// early closes at https://www.nyse.com/trade/hours-calendars.
func RegularSession(day time.Time) Session {
	if !IsTradingDay(day) {
		return Session{}
	}
	y, m, d := day.Date()
	hour := 16
	if m == time.July && d == 3 || m == time.November && day.Weekday() == time.Friday && d >= 23 && d <= 29 || m == time.December && d == 24 {
		hour = 13
	}
	return Session{time.Date(y, m, d, 9, 30, 0, 0, day.Location()), time.Date(y, m, d, hour, 0, 0, 0, day.Location())}
}

func (s Session) Contains(at time.Time) bool { return !at.Before(s.Open) && at.Before(s.Close) }

func goodFriday(y int, loc *time.Location) time.Time {
	a := y % 19
	b := y / 100
	c := y % 100
	dd := b / 4
	e := b % 4
	f := (b + 8) / 25
	g := (b - f + 1) / 3
	h := (19*a + b - dd - g + 15) % 30
	i := c / 4
	k := c % 4
	l := (32 + 2*e + 2*i - h - k) % 7
	m := (a + 11*h + 22*l) / 451
	month := (h + l - 7*m + 114) / 31
	day := (h+l-7*m+114)%31 + 1
	return time.Date(y, time.Month(month), day-2, 0, 0, 0, 0, loc)
}
