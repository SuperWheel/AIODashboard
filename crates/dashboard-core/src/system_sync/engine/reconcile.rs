use super::*;

#[derive(Default, Debug)]
pub struct Comparison {
    pub deleted: Vec<Key>,
    pub failed: Vec<(Key, &'static str)>,
    pub pending: Vec<Key>,
    pub paused: Vec<String>,
    pub recheck_at: Option<DateTime<Utc>>,
}
impl Comparison {
    pub fn message(&self) -> Option<String> {
        (!self.deleted.is_empty())
            .then(|| format!("系统日历里删了 {} 条，这里也删了", self.deleted.len()))
    }
}
fn value(v: &Conflict) -> CoreResult<(&'static str, String)> {
    Ok(match v {
        Conflict::Title(x) => ("title", encode(x)?),
        Conflict::Location(x) => ("location", encode(x)?),
        Conflict::Time(x) => ("time", encode(x)?),
        Conflict::Repeat(x) => ("repeat", encode(x)?),
        Conflict::Reminders(x) => ("remind", encode(x)?),
    })
}

impl<T: TimeZone> Engine<'_, T> {
    pub(super) fn conflicts(&self, l: &Record, values: &[Conflict]) -> CoreResult<()> {
        let existing = db::conflicts(self.db)?;
        for v in values {
            let (field, system_value) = value(v)?;
            if existing
                .iter()
                .any(|r| r.link_id == l.id && r.field == field && r.system_value == system_value)
            {
                continue;
            }
            db::store_conflict(
                self.db,
                &db::SavedConflict {
                    id: new_id("scc"),
                    link_id: l.id.clone(),
                    field: field.into(),
                    system_value,
                    created_at: self.now,
                },
            )?;
            self.log("calendar.conflict", &l.key);
        }
        Ok(())
    }
    pub fn revert(&self, id: &str) -> CoreResult<()> {
        let _lock = self.lock()?;
        with_tx(self.db, |tx| {
            let r = db::conflict(tx, id)?
                .filter(|v| self.now - v.created_at <= Duration::days(30))
                .ok_or_else(invalid)?;
            let link = db::by_id(tx, &r.link_id)?.ok_or_else(invalid)?;
            let mut content = self
                .items
                .get(tx, &link.key)?
                .filter(|i| !i.deleted)
                .ok_or_else(invalid)?
                .content;
            let field = match r.field.as_str() {
                "title" => {
                    content.title = decode(&r.system_value)?;
                    Field::Title
                }
                "location" => {
                    content.location = decode(&r.system_value)?;
                    Field::Location
                }
                "time" => {
                    content.time = decode(&r.system_value)?;
                    Field::Time
                }
                "repeat" => {
                    content.repeat = decode(&r.system_value)?;
                    Field::Repeat
                }
                "remind" => {
                    content.reminders = decode(&r.system_value)?;
                    Field::Reminders
                }
                _ => return Err(invalid()),
            };
            self.plan(&content)?;
            self.items.apply(tx, &link.key, &content, &[field])?;
            register(tx, &link.key, self.now)?;
            db::resolve(tx, id)?;
            audited(
                tx,
                self.now,
                Actor::User,
                "calendar.revert",
                Some(&link.key),
            );
            Ok(())
        })
    }
    pub fn restore(&self, key: &Key) -> CoreResult<()> {
        let _lock = self.lock()?;
        with_tx(self.db, |tx| {
            if !self.items.get(tx, key)?.is_some_and(|i| i.deleted) {
                return Err(invalid());
            }
            self.items.restore(tx, key)?;
            register(tx, key, self.now)?;
            audited(tx, self.now, Actor::User, "calendar.restore", Some(key));
            Ok(())
        })
    }
    pub fn compare(&self) -> CoreResult<Comparison> {
        self.round(None)
    }
    pub fn decide(&self, shown: &[Key], choice: BulkChoice) -> CoreResult<Comparison> {
        if shown.len() < 3 {
            return Err(invalid());
        }
        self.round(Some((shown, choice)))
    }

    fn ensure_queued(&self, key: &Key) -> CoreResult<()> {
        if db::ensure_queued(self.db, key)? {
            self.log("calendar.enqueue", key);
        }
        Ok(())
    }

    fn round(&self, decision: Option<(&[Key], BulkChoice)>) -> CoreResult<Comparison> {
        let _lock = self.lock()?;
        let mut report = Comparison::default();
        if db::prune(self.db, self.now - Duration::days(30))? > 0 {
            audited(self.db, self.now, Actor::System, "calendar.expire", None);
        }
        let target = self.target()?;
        let days = days_enabled(self.db)?;
        let mut groups = BTreeMap::<String, Vec<Record>>::new();
        for l in db::all(self.db)? {
            let active = if imported_day(&l) {
                days
            } else if let Some(t) = &target {
                belongs(&l, t)?
            } else {
                false
            };
            if active && l.event_id.is_some() {
                groups.entry(l.calendar_id.clone()).or_default().push(l);
            }
        }
        let mut pending = vec![];
        for (calendar, group) in groups {
            let Some(c) = self.calendars(true)?.into_iter().find(|c| c.id == calendar) else {
                report.paused.push(calendar);
                continue;
            };
            let key = calendar_key(&c)?;
            if group
                .iter()
                .any(|l| l.calendar_key != key || c.dingtalk && l.origin == "aiolist")
            {
                report.paused.push(calendar);
                continue;
            }
            let ids: Vec<_> = group.iter().filter_map(|l| l.event_id.clone()).collect();
            let raw = self.phone.entries(&c, &ids).map_err(read_failure)?;
            let mut read = CalendarRead {
                permission: true,
                query_ok: true,
                account: true,
                calendar: raw.calendar,
                live_count: raw.live_count,
                by_id: ids
                    .iter()
                    .map(|id| (id.clone(), Observation::Missing))
                    .collect(),
            };
            let mut entries = BTreeMap::new();
            for e in raw.entries {
                if e.calendar_id != c.id
                    || !read.by_id.contains_key(&e.event_id)
                    || entries.contains_key(&e.event_id)
                {
                    read.query_ok = false;
                    break;
                }
                let observed = if e.deleted || e.cancelled {
                    Observation::Deleted
                } else if e.exdate.as_ref().is_some_and(|x| !x.is_empty()) {
                    Observation::OccurrenceRemoved
                } else {
                    Observation::Live
                };
                read.by_id.insert(e.event_id.clone(), observed);
                entries.insert(e.event_id.clone(), e);
            }
            if !read.calendar || !read.query_ok || read.live_count == 0 {
                report.paused.push(calendar);
                continue;
            }
            let mut checks = vec![];
            let mut active = vec![];
            let mut mismatched = false;
            for l in group {
                let id = l.event_id.clone().ok_or_else(invalid)?;
                let Ok(b) = base(&l) else {
                    self.state(&l, "needs_check", Some("identity"))?;
                    report.failed.push((l.key, "invalid"));
                    continue;
                };
                let row = entries.get(&id);
                let i = match self.items.get(self.db, &l.key) {
                    Ok(Some(i)) => i,
                    Ok(None) => continue,
                    Err(err) => {
                        report.failed.push((l.key, code(&err)));
                        continue;
                    }
                };
                if l.origin == "aiolist"
                    && !i.deleted
                    && matches!(i.content.time, Time::Todo { .. })
                {
                    if matches!(b.source.time, Time::Todo { .. }) {
                        if row.is_none_or(|e| e.deleted || e.cancelled) {
                            self.unlink(&l)?;
                        }
                    } else {
                        self.ensure_queued(&l.key)?;
                    }
                    continue;
                }
                if row.is_some_and(|e| !matches_link(&l, &b, e))
                    || (row.is_none() && l.note.as_deref() == Some("identity"))
                {
                    mismatched = true;
                    self.state(&l, "needs_check", Some("identity"))?;
                    continue;
                }
                let live = row.is_some_and(|e| !e.deleted && !e.cancelled);
                if i.deleted || i.child || i.content.time.start().is_none() {
                    if imported_day(&l) && b.protected_original(row.map(|e| (&c, e))).is_some() {
                        with_tx(self.db, |_| self.skip_original(&l))?;
                    } else if l.origin == "system" {
                        self.original_removed_locally(&l, &b, &c, row)?;
                    } else if !live {
                        self.unlink(&l)?;
                    } else {
                        self.ensure_queued(&l.key)?;
                    }
                    continue;
                }
                // 长期不再跟踪的期间没有删除证据。改期和重新写出都由执行器核对。
                if !imported_day(&l) && (l.state == "archived" || expired(&b, self.now)) {
                    if i.content != b.source {
                        self.ensure_queued(&l.key)?;
                    } else {
                        self.state(&l, "archived", None)?;
                    }
                    continue;
                }
                checks.push(Link {
                    event_id: id,
                    ended_at: None,
                    suspect_since: (l.state == "suspect_missing").then_some(l.updated_at),
                });
                active.push((l, i));
            }
            let result = presence(&read, &checks, self.now);
            // 所有能读到的旧编号都已被复用时，缺号也不能当作系统删除。
            let reset = mismatched
                && !result
                    .values()
                    .any(|s| matches!(s, Presence::Live | Presence::OccurrenceRemoved));
            let mut gone = vec![];
            for (mut l, i) in active {
                let id = l.event_id.clone().ok_or_else(invalid)?;
                if reset {
                    continue;
                }
                if result[&id] == Presence::Ask {
                    report.pending.push(l.key.clone());
                    pending.push(l);
                    continue;
                }
                if decision.is_some() {
                    continue;
                }
                match result[&id] {
                    Presence::Suspect(first) => {
                        self.state(&l, "suspect_missing", None)?;
                        let when = first + Duration::seconds(10);
                        report.recheck_at =
                            Some(report.recheck_at.map_or(when, |old| old.min(when)));
                    }
                    Presence::FlaggedDeleted | Presence::ConfirmedDeleted => gone.push(l),
                    Presence::Live | Presence::OccurrenceRemoved => {
                        if let Err(err) = self.sync_link(
                            &c,
                            &mut l,
                            &i,
                            entries.remove(&id).ok_or_else(identity)?,
                        ) {
                            if stops_batch(&err) {
                                return Err(err);
                            }
                            report.failed.push((l.key.clone(), code(&err)));
                            if !imported_day(&l) {
                                self.ensure_queued(&l.key)?;
                            }
                        }
                    }
                    _ => {}
                }
            }
            self.apply_missing(&gone, BulkChoice::Delete, &mut report)?;
        }
        if let Some((shown, choice)) = decision {
            if shown != report.pending {
                return Err(CoreError::Conflict("preview_changed".into()));
            }
            self.apply_missing(&pending, choice, &mut report)?;
            report.pending.clear();
        }
        if days && report.paused.is_empty() {
            self.auto_days()?;
        }
        Ok(report)
    }
    fn apply_missing(
        &self,
        rows: &[Record],
        choice: BulkChoice,
        r: &mut Comparison,
    ) -> CoreResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        for l in rows {
            let result = with_tx(self.db, |tx| -> CoreResult<()> {
                self.unlink(l)?;
                match choice {
                    BulkChoice::Delete => {
                        self.items.trash(tx, &l.key)?;
                        self.log("calendar.trash", &l.key);
                    }
                    BulkChoice::KeepAndRewrite => register(tx, &l.key, self.now)?,
                }
                Ok(())
            });
            match result {
                Ok(()) if choice == BulkChoice::Delete => r.deleted.push(l.key.clone()),
                Ok(()) => {}
                Err(e) => r.failed.push((l.key.clone(), code(&e))),
            }
        }
        Ok(())
    }
}
