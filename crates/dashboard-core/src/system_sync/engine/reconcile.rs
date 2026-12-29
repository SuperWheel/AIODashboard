use super::*;

#[derive(Default, Debug)]
pub struct Comparison {
    pub deleted: Vec<Key>,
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

    fn round(&self, decision: Option<(&[Key], BulkChoice)>) -> CoreResult<Comparison> {
        let _lock = self.lock()?;
        let mut report = Comparison::default();
        if db::prune(self.db, self.now - Duration::days(30))? > 0 {
            audited(self.db, self.now, Actor::System, "calendar.expire", None);
        }
        let Some(target) = self.target()? else {
            return Ok(report);
        };
        let mut groups = BTreeMap::<String, Vec<Record>>::new();
        for l in db::all(self.db)? {
            if belongs(&l, &target)? && l.event_id.is_some() && l.state != "archived" {
                groups.entry(l.calendar_id.clone()).or_default().push(l);
            }
        }
        let mut pending = vec![];
        for (calendar, group) in groups {
            let c = self.calendar(&group[0], true)?;
            let key = calendar_key(&c)?;
            let ids: Vec<_> = group.iter().filter_map(|l| l.event_id.clone()).collect();
            let raw = self.phone.entries(&c, &ids)?;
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
            let mut checks = vec![];
            let mut mismatches = vec![];
            for l in &group {
                let b = base(l)?;
                let id = l.event_id.clone().ok_or_else(invalid)?;
                if l.calendar_key != key {
                    read.account = false;
                }
                if let Some(e) = entries.get(&id) {
                    if l.origin == "aiolist"
                        && (b.actual.marker.is_none()
                            || b.actual.marker != e.marker
                            || e.original_id.is_some())
                    {
                        mismatches.push(l);
                        read.by_id.insert(id.clone(), Observation::Unreadable);
                    }
                }
                let ended_at = if b.actual.rrule.is_none() {
                    b.actual.finish().and_then(DateTime::from_timestamp_millis)
                } else {
                    None
                };
                checks.push(Link {
                    event_id: id,
                    ended_at,
                    suspect_since: (l.state == "suspect_missing").then_some(l.updated_at),
                });
            }
            let result = presence(&read, &checks, self.now);
            if result.values().any(|s| {
                matches!(
                    s,
                    Presence::Unavailable | Presence::Disconnected | Presence::Blank
                )
            }) {
                if read.calendar && read.account && read.query_ok && read.live_count > 0 {
                    for l in mismatches {
                        self.state(l, "needs_check", Some("identity"))?
                    }
                }
                report.paused.push(calendar);
                continue;
            }
            // 确认期间有条目恢复时，不能把剩下的两条转回自动删除分支。
            let asking = result.values().any(|v| *v == Presence::Ask);
            if asking || decision.is_some() {
                for l in group {
                    let id = l.event_id.as_ref().ok_or_else(invalid)?;
                    if result[id] == Presence::Ask {
                        report.pending.push(l.key.clone());
                        pending.push(l);
                    }
                }
                continue;
            }
            let mut gone = vec![];
            for mut l in group {
                let id = l.event_id.clone().ok_or_else(invalid)?;
                let Some(i) = self.items.get(self.db, &l.key)? else {
                    continue;
                };
                if i.deleted {
                    if !entries.get(&id).is_some_and(|e| !e.deleted && !e.cancelled) {
                        self.unlink(&l)?
                    } else if l.origin == "system" {
                        self.state(&l, "delete_pending", None)?
                    }
                    continue;
                }
                match result[&id] {
                    Presence::Archived => self.state(&l, "archived", None)?,
                    Presence::Suspect(first) => {
                        self.state(&l, "suspect_missing", None)?;
                        let when = first + Duration::seconds(10);
                        report.recheck_at =
                            Some(report.recheck_at.map_or(when, |old| old.min(when)));
                    }
                    Presence::FlaggedDeleted | Presence::ConfirmedDeleted => gone.push(l),
                    Presence::OccurrenceRemoved => {
                        self.state(&l, "linked", Some("occurrence_removed"))?
                    }
                    Presence::Live if i.content.time.start().is_some() => {
                        self.sync_link(&c, &mut l, &i, entries.remove(&id).ok_or_else(identity)?)?;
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
        with_tx(self.db, |tx| {
            for l in rows {
                self.unlink(l)?;
                match choice {
                    BulkChoice::Delete => {
                        self.items.trash(tx, &l.key)?;
                        self.log("calendar.trash", &l.key);
                        r.deleted.push(l.key.clone());
                    }
                    BulkChoice::KeepAndRewrite => register(tx, &l.key, self.now)?,
                }
            }
            Ok(())
        })
    }
}
