package tape

// Input updates are prepared outside the tape lock. Only completed bars and
// options observations already available at the event timestamp enter a visit.
type ReversalUpdate struct {
	Session               *ReversalSession
	Levels                []ReversalLevel
	GexAsOfUS, GexUntilUS int64
	GexSpot               float64
}

func (t *symbolTape) applyReversalUpdate(u ReversalUpdate) {
	t.mu.Lock()
	defer t.mu.Unlock()
	d := &t.reversal
	if s := u.Session; s != nil {
		t.imbalance.seed(s)
		if s.StartUS == d.session.StartUS && len(s.Minutes) > 0 && d.lastUS > 0 && s.Minutes[len(s.Minutes)-1].TimeUS > d.lastUS {
			// Returning to a previously selected ticker can leave a hole in the live tape.
			for _, b := range s.Minutes {
				if b.TimeUS >= d.structure.current.TimeUS {
					d.structure.complete(b, s)
				}
			}
			d.structure.current = s.Forming
			d.clearTape()
		}
		if s.StartUS != d.session.StartUS || d.session.EndUS == 0 {
			d.setSession(*s)
		} else if len(s.Daily) > len(d.session.Daily) {
			d.session.Daily = s.Daily
			d.three, d.five, d.daily = dailyReversalLevels(s.Daily)
			d.side = d.three
			if d.side == 0 {
				d.side = d.five
			}
			d.zones = nil
			d.visits = nil
		}
	}
	if u.GexAsOfUS >= d.session.StartUS && u.GexAsOfUS > 0 && u.GexAsOfUS < d.session.EndUS {
		d.gexSpot, d.gexAsOf = u.GexSpot, u.GexAsOfUS
		d.setGex(u.Levels, u.GexUntilUS)
	}
}
func (s *Store) SetReversalInputs(symbol string, u ReversalUpdate) {
	if t := s.getOrCreate(symbol); t != nil {
		t.applyReversalUpdate(u)
	}
}
func (r *RebuildStage) SetReversalInputs(u ReversalUpdate) { r.tape.applyReversalUpdate(u) }
func (d *reversalDetector) status() string {
	if len(d.session.Daily) < 15 {
		return "Waiting for 15 completed daily sessions"
	}
	if d.side == 0 {
		return "Flat daily slopes"
	}
	if d.side > 0 {
		return "Watching for springs"
	}
	return "Watching for upthrusts"
}
