use super::*;

pub struct Preview {
    pub calendar: SystemCalendar,
    pub write: Vec<Key>,
    pub with_reminders: usize,
    pub skipped: Vec<(Key, Skip)>,
    pub duplicates: Vec<(Key, Vec<String>)>,
    pub claims: Vec<Key>,
    pub remove: usize,
    pub paused: Vec<String>,
    removals: Vec<Key>,
    detach: Vec<Record>,
    links: Vec<Record>,
    approved: Vec<(Key, String)>,
    selected: Option<String>,
    proof: String,
    pub(super) items: Vec<(Key, Item)>,
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum Close {
    #[default]
    Keep,
    Clear,
}

impl<T: TimeZone> Engine<'_, T> {
    fn candidates(&self, skipped: &mut Vec<(Key, Skip)>) -> CoreResult<Vec<(Key, Item)>> {
        let mut ids = self.items.candidates(self.db)?;
        ids.sort();
        ids.dedup();
        let mut items = vec![];
        for k in ids {
            match self.items.get(self.db, &k) {
                Ok(Some(i)) if !matches!(i.content.time, Time::Todo { .. }) => items.push((k, i)),
                Ok(_) => {}
                Err(CoreError::Validation(_)) => skipped.push((k, Skip::InvalidTime)),
                Err(e) => return Err(e),
            }
        }
        Ok(items)
    }
    pub(super) fn unwritten(&self) -> CoreResult<usize> {
        let excluded = self.excluded()?;
        let mut items = vec![];
        for (k, i) in self.candidates(&mut vec![])? {
            if !i.deleted
                && !excluded.contains(&k)
                && !db::queued(self.db, &k)?
                && db::by_item(self.db, &k)?.is_none()
            {
                items.push(Candidate {
                    content: i.content,
                    child: i.child,
                    done: i.done,
                    completed: i.completed,
                });
            }
        }
        Ok(first_batch(&items, &[], self.today(), self.zone, &self.tz)
            .write
            .len())
    }
    pub(super) fn nearby(
        &self,
        c: &SystemCalendar,
        w: &EntryWrite,
    ) -> CoreResult<Vec<SystemEntry>> {
        let day = 86_400_000;
        let instances = self
            .phone
            .instances(
                w.begin - day,
                w.begin + 2 * day,
                std::slice::from_ref(&c.id),
            )
            .map_err(read_failure)?;
        let mut ids: Vec<_> = instances
            .iter()
            .filter(|r| r.calendar_id == c.id)
            .map(|r| r.event_id.clone())
            .collect();
        ids.sort();
        ids.dedup();
        if ids.is_empty() {
            return Ok(vec![]);
        }
        let entries = self.read(c, &ids, false)?;
        let mut found = vec![];
        for raw in instances.iter().filter(|r| r.calendar_id == c.id) {
            let mut e = entries
                .iter()
                .find(|e| e.event_id == raw.event_id)
                .ok_or_else(unavailable)?
                .clone();
            e.begin = raw.begin;
            e.end = Some(raw.end);
            e.duration = None;
            e.title.clone_from(&raw.title);
            e.all_day = raw.all_day;
            found.push(e);
        }
        found.sort_by_key(|e| (e.event_id.clone(), e.begin));
        Ok(found)
    }

    pub fn preview(&self, selected: Option<&str>) -> CoreResult<Preview> {
        let _lock = self.lock()?;
        self.build_preview(selected, &self.calendars(true)?)
    }
    pub(super) fn build_preview(
        &self,
        selected: Option<&str>,
        calendars: &[SystemCalendar],
    ) -> CoreResult<Preview> {
        let fixed = self.target()?;
        let blocked = match selected {
            Some(id) => calendars.iter().any(|c| c.id == id && c.dingtalk),
            None => dingtalk_target(calendars, fixed.as_ref()),
        };
        if blocked {
            return Err(CoreError::PermissionDenied("calendar_dingtalk".into()));
        }
        let cal = match selected {
            Some(id) => calendars.iter().find(|c| c.id == id && c.writable),
            None => default_calendar(calendars, fixed.as_ref()),
        }
        .ok_or_else(|| CoreError::Validation("select_calendar".into()))?;
        let mut skipped = vec![];
        let items = self.candidates(&mut skipped)?;
        let mut marked = self.phone.marked(&cal.id)?;
        marked.retain(|e| {
            e.calendar_id == cal.id && e.original_id.is_none() && !e.cancelled && !e.deleted
        });
        marked.sort_by(|a, b| a.event_id.cmp(&b.event_id));
        let links = db::all(self.db)?;
        let mut detach = vec![];
        let mut removals = vec![];
        let mut fingerprints = vec![];
        let mut linked = BTreeSet::new();
        let mut groups = BTreeMap::<String, Vec<&Record>>::new();
        for l in &links {
            if imported_day(l)
                || legacy(l)
                    && self
                        .items
                        .get(self.db, &l.key)?
                        .is_some_and(|i| !i.deleted && matches!(i.content.time, Time::Todo { .. }))
            {
                linked.insert(l.key.clone());
                continue;
            }
            if l.origin == "aiolist" && !belongs(l, cal)? {
                // 换目标日历时只解除本机关联，绝不清除原日历。
                detach.push(l.clone());
                continue;
            }
            groups.entry(l.calendar_id.clone()).or_default().push(l);
        }
        let mut paused = vec![];
        let mut suspended = BTreeSet::new();
        for (id, group) in groups {
            let Some(c) = calendars.iter().find(|v| {
                v.id == id
                    && calendar_key(v).is_ok_and(|key| group.iter().all(|l| l.calendar_key == key))
            }) else {
                paused.push(id);
                suspended.extend(group.iter().map(|l| l.key.clone()));
                continue;
            };
            let ids: Vec<_> = group.iter().filter_map(|l| l.event_id.clone()).collect();
            let existing: BTreeMap<_, _> = self
                .read(c, &ids, fixed.is_none() || ids.is_empty())?
                .into_iter()
                .map(|e| (e.event_id.clone(), e))
                .collect();
            fingerprints.push(hash(&existing)?);
            for l in group {
                let event = l.event_id.as_ref().and_then(|id| existing.get(id));
                let verified = event.is_some_and(|e| base(l).is_ok_and(|b| matches_link(l, &b, e)));
                if l.event_id.is_some()
                    && (event.is_none()
                        || verified && event.is_some_and(|e| e.deleted || e.cancelled))
                {
                    detach.push(l.clone());
                    continue;
                }
                linked.insert(l.key.clone());
                if l.origin == "aiolist"
                    && !skipped.iter().any(|(k, _)| *k == l.key)
                    && verified
                    && event.is_some_and(|e| !e.has_guests)
                    && self
                        .items
                        .get(self.db, &l.key)?
                        .is_some_and(|i| i.deleted || i.child || i.content.time.start().is_none())
                {
                    removals.push(l.key.clone());
                }
            }
        }
        let mut p = Preview {
            calendar: cal.clone(),
            approved: vec![],
            selected: selected.map(str::to_owned),
            write: vec![],
            claims: vec![],
            paused,
            remove: removals.len(),
            removals,
            detach,
            links,
            with_reminders: 0,
            skipped,
            duplicates: vec![],
            proof: String::new(),
            items,
        };

        let excluded = self.excluded()?;
        for (k, i) in &p.items {
            if i.deleted
                || suspended.contains(k)
                || p.links.iter().any(|l| imported_day(l) && &l.key == k)
            {
                continue;
            }
            let candidate = Candidate {
                content: i.content.clone(),
                done: i.done,
                child: i.child,
                completed: i.completed.clone(),
            };
            let check = |existing: &[SystemEntry]| {
                first_batch(
                    std::slice::from_ref(&candidate),
                    existing,
                    self.today(),
                    self.zone,
                    &self.tz,
                )
            };
            let batch = check(&[]);
            if let Some((_, reason)) = batch.skipped.first() {
                p.skipped.push((k.clone(), *reason));
                continue;
            }
            let suffix = format!("?item={}", k.id);
            for mark in marked
                .iter()
                .filter_map(|e| e.marker.as_ref())
                .filter(|m| m.starts_with("aiolist://system/") && m.ends_with(&suffix))
            {
                p.approved.push((k.clone(), mark.clone()));
            }
            if linked.contains(k) || p.approved.iter().any(|(item, _)| item == k) {
                p.claims.push(k.clone());
                continue;
            }
            let nearby = self.nearby(
                cal,
                &self.plan(&self.prepare(i).map_err(|_| invalid())?)?.entry,
            )?;
            fingerprints.push(hash(&nearby)?);
            let matches: Vec<_> = nearby
                .iter()
                .filter(|e| {
                    check(std::slice::from_ref(e))
                        .skipped
                        .contains(&(0, Skip::Duplicate))
                })
                .map(|e| e.title.clone())
                .collect();
            if !matches.is_empty() || excluded.contains(k) {
                p.duplicates.push((k.clone(), matches));
                p.skipped.push((k.clone(), Skip::Duplicate));
            } else {
                p.with_reminders += batch.with_reminders;
                p.write.push(k.clone())
            }
        }
        p.proof = hash(&(
            cal,
            &p.items,
            &marked,
            fingerprints,
            &p.write,
            &p.claims,
            &p.paused,
            &p.removals,
            p.links
                .iter()
                .map(|l| (&l.id, &l.event_id, l.updated_at))
                .collect::<Vec<_>>(),
            &p.duplicates,
            self.today(),
            self.zone,
        ))?;
        Ok(p)
    }

    pub fn confirm(&self, preview: Preview, include: &[Key]) -> CoreResult<()> {
        let _lock = self.lock()?;
        let p = self.build_preview(preview.selected.as_deref(), &self.calendars(true)?)?;
        if p.proof != preview.proof
            || include
                .iter()
                .any(|k| !p.duplicates.iter().any(|(id, _)| id == k))
        {
            return Err(CoreError::Conflict("preview_changed".into()));
        }
        with_tx(self.db, |tx| {
            if self.candidates(&mut vec![])? != p.items || db::all(tx)? != p.links {
                return Err(CoreError::Conflict("preview_changed".into()));
            }
            let mut excluded = self.excluded()?;
            for (k, _) in p.duplicates {
                excluded.insert(k);
            }
            db::clear_queue(tx)?;
            for l in &p.detach {
                self.unlink(l)?;
            }
            settings_repo::set(tx, TARGET, &encode(&p.calendar)?)?;
            settings_repo::set(tx, APPROVED, &encode(&p.approved)?)?;
            for k in p
                .claims
                .iter()
                .chain(&p.write)
                .chain(include)
                .chain(&p.removals)
            {
                excluded.remove(k);
                register(tx, k, self.now)?;
            }
            settings_repo::set(tx, EXCLUDED, &encode(&excluded)?)?;
            audited(tx, self.now, Actor::User, "calendar.enable", None);
            Ok(())
        })
    }

    /// 仅在用户明确确认整本为空后调用；有内容时须重新比对，不能批量重建。
    pub fn rewrite_all(&self) -> CoreResult<()> {
        let _lock = self.lock()?;
        let target = self.target()?.ok_or_else(invalid)?;
        let calendars = self.calendars(true)?;
        let cal = default_calendar(&calendars, Some(&target)).ok_or_else(unavailable)?;
        let batch = self.phone.entries(cal, &[])?;
        if !batch.calendar
            || batch.live_count != 0
            || !batch.entries.is_empty()
            || !self.phone.marked(&cal.id)?.is_empty()
        {
            return Err(unavailable());
        }
        let key = calendar_key(cal)?;
        with_tx(self.db, |tx| {
            let mut excluded = self.excluded()?;
            for l in db::links(tx, &cal.id)? {
                if imported_day(&l) {
                    continue;
                }
                if l.calendar_key != key {
                    return Err(unavailable());
                }
                self.unlink(&l)?;
                if l.origin == "aiolist" {
                    excluded.remove(&l.key);
                    register(tx, &l.key, self.now)?;
                } else {
                    excluded.insert(l.key);
                }
            }
            settings_repo::set(tx, EXCLUDED, &encode(&excluded)?)?;
            settings_repo::set(tx, APPROVED, "[]")?;
            audited(tx, self.now, Actor::User, "calendar.rewrite", None);
            Ok(())
        })
    }

    pub fn disable(&self, mode: Close) -> CoreResult<()> {
        let _lock = self.lock()?;
        if mode == Close::Clear {
            let Some(target) = self.target()? else {
                return Ok(());
            };
            let mut checked = false;
            for l in db::all(self.db)?.iter().filter(|l| l.origin == "aiolist") {
                if !belongs(l, &target)? && !legacy(l) {
                    continue;
                }
                if target.dingtalk && l.calendar_id == target.id {
                    continue;
                }
                let c = self
                    .calendars(false)?
                    .into_iter()
                    .find(|c| c.id == l.calendar_id)
                    .ok_or_else(unavailable)?;
                if c.dingtalk {
                    continue;
                }
                if calendar_key(&c)? != l.calendar_key {
                    return Err(unavailable());
                }
                self.require_write()?;
                if !checked {
                    self.check_book(&c)?;
                    checked = true;
                }
                self.remove_written(&c, l)?;
            }
        }
        with_tx(self.db, |tx| {
            settings_repo::set(tx, TARGET, "null")?;
            db::clear_queue(tx)?;
            audited(tx, self.now, Actor::User, "calendar.disable", None);
            Ok(())
        })
    }
}
