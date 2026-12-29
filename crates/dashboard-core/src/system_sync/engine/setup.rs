use super::*;

pub struct Preview {
    pub calendar: SystemCalendar,
    pub write: Vec<Key>,
    pub with_reminders: usize,
    pub skipped: Vec<(Key, Skip)>,
    pub duplicates: Vec<(Key, Vec<String>)>,
    pub claims: Vec<Key>,
    approved: Vec<(Key, String)>,
    selected: Option<String>,
    proof: String,
    items: Vec<(Key, Item)>,
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
pub enum Close {
    #[default]
    Keep,
    Clear,
}

impl<T: TimeZone> Engine<'_, T> {
    fn candidates(&self) -> CoreResult<Vec<(Key, Item)>> {
        let mut ids = self.items.candidates(self.db)?;
        ids.sort();
        ids.dedup();
        let mut items = vec![];
        for k in ids {
            if let Some(i) = self.items.get(self.db, &k)? {
                items.push((k, i));
            }
        }
        Ok(items)
    }
    pub(super) fn nearby(
        &self,
        c: &SystemCalendar,
        w: &EntryWrite,
    ) -> CoreResult<Vec<SystemEntry>> {
        let day = 86_400_000;
        let instances = self.phone.instances(
            w.begin - day,
            w.begin + 2 * day,
            std::slice::from_ref(&c.id),
        )?;
        let ids: Vec<_> = instances
            .iter()
            .filter(|r| r.calendar_id == c.id)
            .map(|r| r.event_id.clone())
            .collect();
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
        self.build_preview(selected)
    }
    fn build_preview(&self, selected: Option<&str>) -> CoreResult<Preview> {
        let calendars = self.calendars(true)?;
        let fixed = self.target()?;
        let cal = match selected {
            Some(id) => calendars.iter().find(|c| c.id == id && c.writable),
            None => default_calendar(&calendars, fixed.as_ref()),
        }
        .ok_or_else(|| CoreError::Validation("select_calendar".into()))?;
        let items = self.candidates()?;
        let mut marked = self.phone.marked(&cal.id)?;
        marked.retain(|e| {
            e.calendar_id == cal.id && e.original_id.is_none() && !e.cancelled && !e.deleted
        });
        marked.sort_by(|a, b| a.event_id.cmp(&b.event_id));
        let links = db::links(self.db, &cal.id)?;
        if links.iter().any(|l| l.event_id.is_some()) {
            self.read(cal, &[], false)?;
        }
        let mut p = Preview {
            calendar: cal.clone(),
            approved: vec![],
            selected: selected.map(str::to_owned),
            write: vec![],
            claims: vec![],
            with_reminders: 0,
            skipped: vec![],
            duplicates: vec![],
            proof: String::new(),
            items,
        };
        let mut fingerprints = vec![];
        let excluded = self.excluded()?;
        for (k, i) in &p.items {
            if i.deleted {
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
            if db::by_item(self.db, k)?.is_some() || p.approved.iter().any(|(item, _)| item == k) {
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
                .map(|e| e.event_id.clone())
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
            &p.duplicates,
            self.today(),
            self.zone,
        ))?;
        Ok(p)
    }

    pub fn confirm(&self, preview: Preview, include: &[Key]) -> CoreResult<()> {
        let _lock = self.lock()?;
        let p = self.build_preview(preview.selected.as_deref())?;
        if p.proof != preview.proof
            || include
                .iter()
                .any(|k| !p.duplicates.iter().any(|(id, _)| id == k))
        {
            return Err(CoreError::Conflict("preview_changed".into()));
        }
        with_tx(self.db, |tx| {
            if self.candidates()? != p.items {
                return Err(CoreError::Conflict("preview_changed".into()));
            }
            let mut excluded = self.excluded()?;
            for (k, _) in p.duplicates {
                excluded.insert(k);
            }
            db::clear_queue(tx)?;
            settings_repo::set(tx, TARGET, &encode(&p.calendar)?)?;
            settings_repo::set(tx, APPROVED, &encode(&p.approved)?)?;
            for k in p.claims.iter().chain(&p.write).chain(include) {
                excluded.remove(k);
                register(tx, k, self.now)?;
            }
            settings_repo::set(tx, EXCLUDED, &encode(&excluded)?)?;
            audited(tx, self.now, Actor::User, "calendar.enable", None);
            Ok(())
        })
    }

    pub fn disable(&self, mode: Close) -> CoreResult<()> {
        let _lock = self.lock()?;
        let Some(target) = self.target()? else {
            return Ok(());
        };
        if mode == Close::Clear {
            for l in db::all(self.db)?.iter().filter(|l| l.origin == "aiolist") {
                if !belongs(l, &target)? {
                    continue;
                }
                let c = self.calendar(l, true)?;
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
