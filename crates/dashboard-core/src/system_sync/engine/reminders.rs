use super::*;

pub(super) fn matching(e: &SystemEntry, minutes: &[i64]) -> Vec<String> {
    minutes
        .iter()
        .filter_map(|m| {
            e.reminders
                .iter()
                .find(|r| r.alert && r.minutes == *m)
                .map(|r| r.id.clone())
        })
        .collect()
}

impl<T: TimeZone> Engine<'_, T> {
    /// 仅返回当前设备核对过的开关值，不能据此推断实际是否响铃。
    pub fn alarm_status(&self, k: &Key) -> CoreResult<Option<bool>> {
        let _lock = self.lock()?;
        if self.target()?.is_none() {
            return Ok(None);
        }
        let Some(l) =
            db::by_item(self.db, k)?.filter(|l| l.origin == "aiolist" && l.state == "linked")
        else {
            return Ok(None);
        };
        let c = self.calendar(&l, true)?;
        let b = base(&l)?;
        let e = self.one(&c, &b.actual.event_id)?;
        if e.marker.is_none()
            || e.marker != b.actual.marker
            || e.has_guests
            || !c.visible
            || b.pending.is_some()
        {
            return Ok(None);
        }
        Ok(e.alarm)
    }
    fn alert_start(&self, begin: i64, all_day: bool) -> CoreResult<DateTime<Utc>> {
        let at = DateTime::from_timestamp_millis(begin).ok_or_else(invalid)?;
        if all_day {
            self.tz
                .from_local_datetime(&at.naive_utc())
                .earliest()
                .map(|t| t.with_timezone(&Utc))
                .ok_or_else(invalid)
        } else {
            Ok(at)
        }
    }

    fn delta(
        &self,
        c: &SystemCalendar,
        g: &Guard,
        ids: &mut Vec<String>,
        e: &mut SystemEntry,
        d: ReminderDelta,
        link: &Record,
    ) -> CoreResult<()> {
        if d.add.is_empty() && d.remove.is_empty() {
            return Ok(());
        }
        if !allowed(Automatic::Update, g.written().ok_or_else(identity)?, (c, e)) {
            return Err(identity());
        }
        // 系统提交和本机存基准不能在同一事务，先记下将改变哪些编号。
        if link.baseline.is_some() {
            let mut persisted = base(link)?;
            persisted.pending = Some(PendingAlerts {
                event_id: g.event_id.clone(),
                before: e.reminders.iter().map(|r| r.id.clone()).collect(),
                add: d.add.clone(),
                remove: d.remove.clone(),
            });
            self.persist(&mut link.clone(), &persisted)?;
        }
        changed(self.phone.set_reminders(g, &d.add, &d.remove)?)?;
        self.log("calendar.reminders", &link.key);
        let fresh = self.one(c, &g.event_id)?;
        if fresh.marker != e.marker || fresh.has_guests {
            return Err(identity());
        }
        ids.retain(|id| fresh.reminders.iter().any(|r| r.id == *id));
        for r in &fresh.reminders {
            if r.alert
                && d.add.contains(&r.minutes)
                && !e.reminders.iter().any(|old| old.id == r.id)
            {
                ids.push(r.id.clone());
            }
        }
        *e = fresh;
        Ok(())
    }

    pub(super) fn clear_exceptions(
        &self,
        c: &SystemCalendar,
        b: &Base,
        key: &Key,
    ) -> CoreResult<()> {
        for (at, child) in &b.exceptions {
            let Some(e) = self
                .read(c, std::slice::from_ref(&child.id), false)?
                .pop()
                .filter(|e| !e.deleted)
            else {
                continue;
            };
            if e.original_id.as_ref() != Some(&b.actual.event_id) || e.original_begin != Some(*at) {
                return Err(identity());
            }
            self.delete_marked(
                c,
                &child.id,
                b.actual.marker.as_deref().ok_or_else(identity)?,
                key,
            )?;
        }
        Ok(())
    }

    pub(super) fn set_alerts(
        &self,
        c: &SystemCalendar,
        l: &mut Record,
        b: &mut Base,
        i: &Item,
        g: &Guard,
        plan: &WritePlan,
    ) -> CoreResult<()> {
        let single = plan.entry.rrule.is_none() && matches!(i.content.time, Time::Todo { .. });
        let e = &mut b.actual;
        let delta = if single && (i.done || b.done) {
            let job = Completion {
                target: ReminderTarget::Single,
                start: self.alert_start(e.begin, e.all_day)?,
                done: i.done,
            };
            completion_reminders(job, &e.reminders, &b.managed, &plan.minutes, self.now)
                .map(|v| v.delta)
                .unwrap_or_default()
        } else {
            reminder_delta(&e.reminders, &b.managed, &plan.minutes)
        };
        self.delta(c, g, &mut b.managed, e, delta, l)?;
        if !single || !i.done {
            if !reminder_delta(&e.reminders, &b.managed, &plan.minutes)
                .add
                .is_empty()
            {
                l.note = Some("reminder_unavailable".into());
            } else if l.note.as_deref() == Some("reminder_unavailable") {
                l.note = None;
            }
        }
        if let Some(on) = e.alarm {
            if on != plan.alarm
                && (l.note.as_deref() != Some("alarm_unavailable")
                    || plan.alarm != b.logical.reminders.alarm)
            {
                if !allowed(Automatic::Update, g.written().ok_or_else(identity)?, (c, e)) {
                    return Err(identity());
                }
                let result = self.phone.set_alarm(g, plan.alarm)?;
                self.log("calendar.alarm", &l.key);
                *e = self.one(c, &g.event_id)?;
                if e.marker.as_ref()
                    != match &g.proof {
                        Proof::Marker(m) => Some(m),
                        _ => None,
                    }
                    || e.has_guests
                {
                    return Err(identity());
                }
                if result != Some(plan.alarm) || e.alarm != Some(plan.alarm) {
                    l.note = Some("alarm_unavailable".into())
                }
            }
        }
        if plan.alarm && e.alarm.is_none() {
            l.note = Some("alarm_unavailable".into());
        }
        if e.alarm == Some(plan.alarm) && l.note.as_deref() == Some("alarm_unavailable") {
            l.note = None;
        }
        if plan.entry.rrule.is_none() || !matches!(i.content.time, Time::Todo { .. }) {
            return Ok(());
        }
        let mut completed = i.completed.clone();
        if let (true, Time::Todo { day: Some(day), .. }) = (i.done, i.content.time) {
            completed.push(day)
        }
        let mut targets = BTreeSet::new();
        for day in completed {
            let mut instance = i.content.clone();
            let Time::Todo { clock, .. } = instance.time else {
                continue;
            };
            instance.time = Time::Todo {
                day: Some(day),
                clock,
            };
            instance.repeat = None;
            let at = self.plan(&instance)?.entry.begin;
            if at < e.begin
                || !i
                    .content
                    .repeat
                    .as_ref()
                    .is_some_and(|s| s.rule().is_ok_and(|r| r.contains(day)))
            {
                continue;
            }
            targets.insert(at);
            let job = Completion {
                target: ReminderTarget::Occurrence { original_begin: at },
                start: self.alert_start(at, e.all_day)?,
                done: true,
            };
            if b.exceptions.contains_key(&at)
                || completion_reminders(job, &e.reminders, &b.managed, &plan.minutes, self.now)
                    .is_none()
            {
                continue;
            }
            let id = self.phone.occurrence(g, at)?;
            self.log("calendar.occurrence", &l.key);
            let child = self.one(c, &id)?;
            if child.original_id.as_ref() != Some(&e.event_id)
                || child.original_begin != Some(at)
                || child.marker != e.marker
                || child.has_guests
            {
                return Err(identity());
            }
            let managed_minutes: Vec<_> = e
                .reminders
                .iter()
                .filter(|r| b.managed.contains(&r.id))
                .map(|r| r.minutes)
                .collect();
            b.exceptions.insert(
                at,
                Child {
                    id,
                    managed: matching(&child, &managed_minutes),
                },
            );
        }
        for (&at, child) in &mut b.exceptions {
            let Some(mut row) = self
                .read(c, std::slice::from_ref(&child.id), false)?
                .pop()
                .filter(|r| !r.deleted && !r.cancelled)
            else {
                l.note = Some("occurrence_removed".into());
                continue;
            };
            if row.original_id.as_ref() != Some(&e.event_id)
                || row.original_begin != Some(at)
                || row.marker != e.marker
                || row.has_guests
            {
                return Err(identity());
            }
            if let Some(pending) = &b.pending {
                pending.recover(&row, &mut child.managed);
            }
            let job = Completion {
                target: ReminderTarget::Occurrence { original_begin: at },
                start: self.alert_start(at, e.all_day)?,
                done: targets.contains(&at),
            };
            if let Some(change) =
                completion_reminders(job, &row.reminders, &child.managed, &plan.minutes, self.now)
            {
                let proof = guard(c, &child.id, g.proof.clone());
                self.delta(c, &proof, &mut child.managed, &mut row, change.delta, l)?;
            }
        }
        Ok(())
    }
}

impl PendingAlerts {
    pub(super) fn recover(&self, e: &SystemEntry, ids: &mut Vec<String>) -> bool {
        if self.event_id != e.event_id || e.reminders.iter().any(|r| self.remove.contains(&r.id)) {
            return false;
        }
        let mut added = vec![];
        for minutes in &self.add {
            let mut found = e
                .reminders
                .iter()
                .filter(|r| r.alert && r.minutes == *minutes && !self.before.contains(&r.id));
            let Some(r) = found.next() else { return false };
            if found.next().is_some() {
                return false;
            }
            added.push(r.id.clone());
        }
        ids.retain(|id| !self.remove.contains(id));
        ids.extend(added);
        true
    }
}
