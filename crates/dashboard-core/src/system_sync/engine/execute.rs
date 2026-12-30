use super::*;

fn written_guard(
    c: &SystemCalendar,
    id: &str,
    m: &str,
    e: &SystemEntry,
    action: Automatic,
) -> CoreResult<Guard> {
    let g = guard(c, id, Proof::Marker(m.into()));
    if !allowed(action, g.written().ok_or_else(identity)?, (c, e)) {
        return Err(identity());
    }
    Ok(g)
}

fn current_has_exception(e: &SystemEntry) -> bool {
    e.exdate.as_ref().is_some_and(|x| !x.is_empty())
}

fn previous(l: &Record) -> CoreResult<Recent> {
    l.recent
        .as_deref()
        .map(decode)
        .transpose()
        .map(Option::unwrap_or_default)
}

impl<T: TimeZone> Engine<'_, T> {
    /// 账号晚到的副本也要用登记顺序选主。先切到保留的编号，崩溃后仍能安全重试清理。
    pub fn reconcile_copies(
        &self,
        key: &Key,
        coord: Coordination<'_>,
        order: &BTreeMap<String, u64>,
    ) -> CoreResult<()> {
        let _lock = self.lock()?;
        let Some(target) = self.target()? else {
            return Ok(());
        };
        if !matches!(coord, Coordination::Synced { .. }) {
            return Ok(());
        }
        let Some(mut l) = db::by_item(self.db, key)?
            .filter(|l| l.origin == "aiolist" && l.event_id.is_some() && l.state != "archived")
        else {
            return Ok(());
        };
        if legacy(&l) {
            return Ok(());
        }
        if !belongs(&l, &target)? {
            return Err(identity());
        }
        let mut b = base(&l)?;
        let Some(mark) = &b.actual.marker else {
            return Ok(());
        };
        let c = self.calendar(&l, true)?;
        let entries = self.phone.marked(&c.id).map_err(read_failure)?;
        let found: Vec<_> = entries
            .iter()
            .filter(|e| e.original_id.is_none())
            .map(|entry| Found {
                entry,
                server_seq: order.get(&entry.event_id).copied(),
            })
            .collect();
        let plan = self.plan(&b.logical)?;
        let Creation::Claim { event_id, remove } =
            creation(&c.id, mark, &plan.entry, &found, coord, self.now)
        else {
            return Ok(());
        };
        let keep = found
            .iter()
            .find(|v| v.entry.event_id == event_id)
            .ok_or_else(identity)?
            .entry;
        let fresh = self.one(&c, &event_id)?;
        if fresh.marker != keep.marker || fresh.has_guests || fresh.original_id.is_some() {
            return Err(identity());
        }
        if event_id != b.actual.event_id {
            if let Some(old) = self
                .read(&c, std::slice::from_ref(&b.actual.event_id), false)?
                .pop()
            {
                if old.marker != b.actual.marker
                    || old.has_guests
                    || (!old.deleted && !remove.contains(&old.event_id))
                {
                    return Err(identity());
                }
            }
            b.actual = fresh;
            b.managed = reminders::matching(&b.actual, &plan.minutes);
            b.exceptions.clear();
            b.pending = None;
            l.event_id = Some(event_id);
            l.state = "linked".into();
            l.note = None;
            self.persist(&mut l, &b)?;
        }
        for id in remove {
            let m = found
                .iter()
                .find(|v| v.entry.event_id == id)
                .and_then(|v| v.entry.marker.as_deref())
                .ok_or_else(identity)?;
            self.delete_marked(&c, &id, m, key)?;
        }
        Ok(())
    }
    /// 多设备登记按条目传入，调用方用返回的 Register / RegisterTakeover 登记后再执行。
    pub fn run_one(
        &self,
        key: &Key,
        foreground: bool,
        coord: Coordination<'_>,
        order: &BTreeMap<String, u64>,
    ) -> CoreResult<Option<Creation>> {
        let _lock = self.lock()?;
        let Some(target) = self.target()? else {
            return Ok(None);
        };
        let Some(job) = db::due(self.db, self.now, foreground)?
            .into_iter()
            .find(|q| q.key == *key)
        else {
            return Ok(None);
        };
        self.attempt(&target, &job, coord, order)
    }
    /// 整批共享同一登记顺序时可用。各条的顺序不同时用 run_one。
    pub fn run(
        &self,
        foreground: bool,
        coord: Coordination<'_>,
        order: &BTreeMap<String, u64>,
    ) -> CoreResult<Vec<(Key, JobOutcome)>> {
        let _lock = self.lock()?;
        let Some(target) = self.target()? else {
            return Ok(vec![]);
        };
        let mut results = vec![];
        for q in db::due(self.db, self.now, foreground)? {
            let outcome = match self.attempt(&target, &q, coord, order) {
                Ok(Some(v)) => JobOutcome::Pending(v),
                Ok(None) => JobOutcome::Finished,
                Err(e) if stops_batch(&e) => return Err(e),
                Err(e) => JobOutcome::Failed(code(&e)),
            };
            results.push((q.key, outcome));
        }
        Ok(results)
    }
    // 清空后第一条排队的可能是新建，不能等到修改旧编号时才发现日历存储已重置。
    pub(super) fn check_book(&self, c: &SystemCalendar) -> CoreResult<()> {
        let records = db::links(self.db, &c.id)?;
        let key = calendar_key(c)?;
        let mut ids = Vec::new();
        let mut expected = BTreeMap::new();
        for l in &records {
            if l.calendar_key != key {
                return Err(unavailable());
            }
            if let Some(id) = &l.event_id {
                ids.push(id.clone());
                expected.insert(id, l);
            }
        }
        for e in self.read(c, &ids, ids.is_empty())? {
            if let Some(l) = expected.get(&e.event_id) {
                if !base(l).is_ok_and(|b| matches_link(l, &b, &e)) {
                    self.state(l, "needs_check", Some("identity"))?;
                }
            }
        }
        Ok(())
    }
    fn attempt(
        &self,
        target: &SystemCalendar,
        q: &Job,
        coord: Coordination<'_>,
        order: &BTreeMap<String, u64>,
    ) -> CoreResult<Option<Creation>> {
        match self.process(target, &q.key, coord, order) {
            Ok(None) => {
                if db::finish(self.db, q)? {
                    self.log("calendar.finish", &q.key)
                }
                Ok(None)
            }
            Ok(v) => Ok(v),
            Err(err) => {
                let next = match retry_after_failure(q.attempts.saturating_add(1), self.now) {
                    Retry::At(t) => Some(t),
                    Retry::Foreground => None,
                };
                if db::failure(self.db, q, next, code(&err))? {
                    self.log("calendar.retry", &q.key)
                }
                Err(err)
            }
        }
    }
    fn process(
        &self,
        target: &SystemCalendar,
        k: &Key,
        coord: Coordination<'_>,
        order: &BTreeMap<String, u64>,
    ) -> CoreResult<Option<Creation>> {
        if self.excluded()?.contains(k) {
            return Ok(None);
        }
        let Some(i) = self.items.get(self.db, k)? else {
            return Ok(None);
        };
        let mut existing = db::by_item(self.db, k)?;
        let todo = matches!(i.content.time, Time::Todo { .. }) && !i.deleted;
        if todo && existing.as_ref().is_none_or(legacy) {
            return Ok(None);
        }
        if let Some(l) = &existing {
            if imported_day(l) {
                // 读入的特殊日只在比对时写回。
                return Ok(None);
            }
            if l.origin == "system"
                && !self.calendars(true)?.iter().any(|c| {
                    c.id == l.calendar_id && calendar_key(c).as_ref().ok() == Some(&l.calendar_key)
                })
            {
                return Ok(Some(Creation::Wait));
            }
            if !belongs(l, target)? {
                return Ok(Some(Creation::Review));
            }
            if l.event_id.is_none() && l.note.as_deref() == Some("identity") {
                return Ok(Some(Creation::Review));
            }
            if l.state == "archived" && !i.deleted && base(l)?.source == i.content {
                return Ok(None);
            }
        }
        if i.deleted
            || i.child
            || i.content.time.start().is_none()
            || todo && existing.as_ref().is_some_and(|l| l.origin == "aiolist")
        {
            if let Some(l) = existing {
                if l.origin == "system" {
                    let c = self.calendar(&l, true)?;
                    let b = base(&l)?;
                    let id = l.event_id.as_ref().ok_or_else(invalid)?;
                    let current = self.read(&c, std::slice::from_ref(id), false)?.pop();
                    self.original_removed_locally(&l, &b, &c, current.as_ref())?;
                } else if !write_due(i.change, self.now) {
                    return Ok(Some(Creation::Wait));
                } else {
                    let c = self.calendar(&l, true)?;
                    self.remove_written(&c, &l)?;
                }
            }
            return Ok(None);
        }
        if let Some(mut l) = existing.clone().filter(|l| l.event_id.is_some()) {
            let b = base(&l)?;
            if l.state == "linked"
                && b.pending.is_none()
                && b.source == i.content
                && b.done == i.done
                && b.completed == i.completed
                && b.zone == self.zone
            {
                return Ok(None);
            }
            let c = self.calendar(&l, true)?;
            let id = l.event_id.as_deref().ok_or_else(invalid)?;
            let found = self.read(&c, &[id.into()], false)?.pop();
            if let Some(e) = found {
                if !matches_link(&l, &b, &e) {
                    self.state(&l, "needs_check", Some("identity"))?;
                    return Ok(Some(Creation::Review));
                }
                if !e.deleted && !e.cancelled {
                    return self.sync_link(&c, &mut l, &i, e);
                }
            }
            if !expired(&b, self.now) && l.state != "archived" {
                return Ok(Some(Creation::Wait));
            }
            self.unlink(&l)?;
            existing = None;
        }
        if !write_due(i.change, self.now) {
            return Ok(Some(Creation::Wait));
        }
        let candidate = Candidate {
            content: i.content.clone(),
            child: i.child,
            done: i.done,
            completed: i.completed.clone(),
        };
        if first_batch(&[candidate], &[], self.today(), self.zone, &self.tz)
            .write
            .is_empty()
        {
            return Ok(None);
        }
        let logical = self.prepare(&i).map_err(|_| invalid())?;
        let plan = self.plan(&logical)?;
        let calendars = self.calendars(true)?;
        let c = default_calendar(&calendars, Some(target)).ok_or_else(unavailable)?;
        self.check_book(c)?;
        let mut l = match existing {
            Some(l) if l.calendar_id == c.id && l.calendar_key == calendar_key(c)? => l,
            Some(_) => return Err(identity()),
            None => {
                let l = self.new_link(c, k, "aiolist")?;
                db::insert(self.db, &l)?;
                self.log("calendar.creating", k);
                l
            }
        };
        let mut candidates = self.phone.marked(&c.id).map_err(read_failure)?;
        candidates.retain(|e| {
            e.original_id.is_none() && e.calendar_id == c.id && !e.deleted && !e.cancelled
        });
        let mut mark = marker(&l);
        // 重装后没有旧关联编号，只能从应用自己的主条目标记找回。
        if matches!(coord, Coordination::Standalone) {
            let approved: Vec<(Key, String)> =
                decode(&settings_repo::get(self.db, APPROVED)?.unwrap_or_else(|| "[]".into()))?;
            let mut matches = candidates
                .iter()
                .filter_map(|e| e.marker.as_ref())
                .filter(|m| {
                    **m == mark
                        || approved
                            .iter()
                            .any(|(item, proof)| item == k && proof == *m)
                });
            if let Some(m) = matches.next() {
                if matches.next().is_some() {
                    self.state(&l, "needs_check", Some("duplicate"))?;
                    return Ok(Some(Creation::Review));
                }
                mark = m.clone();
            }
        }
        if matches!(coord, Coordination::Synced { .. }) {
            for e in self
                .nearby(c, &plan.entry)?
                .into_iter()
                .filter(|e| e.marker.is_none() && e.original_id.is_none())
            {
                candidates.push(e)
            }
        }
        let found: Vec<_> = candidates
            .iter()
            .map(|entry| Found {
                entry,
                server_seq: order.get(&entry.event_id).copied(),
            })
            .collect();
        let decision = creation(&c.id, &mark, &plan.entry, &found, coord, self.now);
        let claimed = matches!(decision, Creation::Claim { .. });
        let id = match decision {
            Creation::Insert => {
                let id = self
                    .phone
                    .insert(c, &mark, &plan.entry)
                    .map_err(write_failure)?;
                self.log("calendar.insert", k);
                id
            }
            Creation::Claim { event_id, remove } => {
                let keep = candidates
                    .iter()
                    .find(|e| e.event_id == event_id)
                    .ok_or_else(identity)?;
                let fresh = self.one(c, &event_id)?;
                if fresh.marker != keep.marker {
                    return Err(identity());
                }
                if let Some(m) = &keep.marker {
                    mark = m.clone()
                }
                for id in remove {
                    let m = candidates
                        .iter()
                        .find(|e| e.event_id == id)
                        .and_then(|e| e.marker.as_deref())
                        .ok_or_else(identity)?;
                    self.delete_marked(c, &id, m, k)?;
                }
                event_id
            }
            other => {
                if other == Creation::Review {
                    self.state(&l, "needs_check", Some("duplicate"))?
                }
                return Ok(Some(other));
            }
        };
        let e = self.one(c, &id)?;
        if e.original_id.is_some()
            || e.marker.as_deref() != Some(&mark)
                && (!matches!(coord, Coordination::Synced { .. })
                    || e.marker.is_some()
                    || e.title != plan.entry.title
                    || e.begin != plan.entry.begin
                    || e.finish() != plan.entry.finish())
        {
            return Err(identity());
        }
        // 日历存储重置后，新建返回的编号也可能恰好占用本机旧编号。
        // 保留旧基准供检查，但移走旧编号，不能让旧关联指向新事件。
        if let Some(mut old) = db::by_event(self.db, &c.id, &id)? {
            if old.id != l.id {
                if old.calendar_key != l.calendar_key
                    || e.marker.as_deref() != Some(&mark)
                    || base(&old).is_ok_and(|b| matches_link(&old, &b, &e))
                {
                    return Err(identity());
                }
                old.event_id = None;
                old.state = "needs_check".into();
                old.note = Some("identity".into());
                old.updated_at = self.now;
                db::save(self.db, &old)?;
                self.log("calendar.state", &old.key);
            }
        }
        let mut b = Base::new(&i.content, &logical, &e, self.zone);
        b.done = i.done;
        b.completed = i.completed.clone();
        b.managed = reminders::matching(&e, &plan.minutes);
        l.event_id = Some(id);
        l.state = "linked".into();
        if e.marker.is_none() || e.has_guests {
            b.readonly = true;
            l.state = "needs_check".into();
            l.note = Some(
                if e.has_guests {
                    "calendar_guests"
                } else {
                    "identity"
                }
                .into(),
            );
        } else {
            let g = written_guard(c, &e.event_id, &mark, &e, Automatic::Update)?;
            self.set_alerts(c, &mut l, &mut b, &i, &g, &plan)?;
        }
        b.actual = self.one(c, l.event_id.as_deref().ok_or_else(invalid)?)?;
        if b.actual.marker != e.marker {
            return Err(identity());
        }
        let mut recent = Recent::default();
        recent.record(logical, self.now);
        l.recent = Some(encode(&recent)?);
        self.persist(&mut l, &b)?;
        if claimed && !b.readonly {
            let current = entry::read_entry(&b.actual, &b.logical, &b.managed, self.resolve, true)?;
            if current.content != b.logical && current.notes.is_empty() {
                b.source = current.content.clone();
                b.logical = current.content;
                self.persist(&mut l, &b)?;
                return self.sync_link(c, &mut l, &i, b.actual);
            }
        }
        Ok(None)
    }

    pub(super) fn delete_marked(
        &self,
        c: &SystemCalendar,
        id: &str,
        m: &str,
        k: &Key,
    ) -> CoreResult<()> {
        let e = self.one(c, id)?;
        let g = written_guard(c, id, m, &e, Automatic::Delete)?;
        changed(self.phone.delete(&g).map_err(write_failure)?)?;
        self.log("calendar.delete", k);
        Ok(())
    }

    pub(super) fn remove_written(&self, c: &SystemCalendar, l: &Record) -> CoreResult<()> {
        if l.origin != "aiolist" {
            return Err(identity());
        }
        let (id, m) = if let Some(id) = &l.event_id {
            let b = base(l)?;
            let Some(m) = b.actual.marker else {
                return self.state(l, "needs_check", Some("identity"));
            };
            (id.clone(), m)
        } else {
            let m = marker(l);
            let Some(e) = self
                .phone
                .marked(&c.id)
                .map_err(read_failure)?
                .into_iter()
                .find(|e| e.original_id.is_none() && e.marker.as_ref() == Some(&m))
            else {
                return self.unlink(l);
            };
            (e.event_id, m)
        };
        let Some(e) = self
            .read(c, std::slice::from_ref(&id), false)?
            .pop()
            .filter(|e| !e.deleted)
        else {
            return self.unlink(l);
        };
        if e.marker.as_ref() != Some(&m) || e.original_id.is_some() {
            return self.state(l, "needs_check", Some("identity"));
        }
        if matches!(local_deletion(&e), LocalDeletion::UnlinkOnly { .. }) {
            return self.unlink(l);
        }
        if l.baseline.is_some() {
            self.clear_exceptions(c, &base(l)?, &l.key)?;
        }
        self.delete_marked(c, &id, &m, &l.key)?;
        self.unlink(l)
    }

    pub(super) fn sync_link(
        &self,
        c: &SystemCalendar,
        l: &mut Record,
        i: &Item,
        e: SystemEntry,
    ) -> CoreResult<Option<Creation>> {
        let mut b = base(l)?;
        let written = l.origin == "aiolist";
        if !matches_link(l, &b, &e) {
            self.state(l, "needs_check", Some("identity"))?;
            return Ok(Some(Creation::Review));
        }
        if imported_day(l) {
            b.readonly = !c.writable || e.has_guests;
        }
        let readonly = b.readonly || !c.writable || e.has_guests;
        let read = |entry: &SystemEntry| {
            let row = if matches!(b.logical.time, Time::Special { .. }) {
                crate::system_sync::days::annual_entry(entry)
            } else {
                std::borrow::Cow::Borrowed(entry)
            };
            entry::read_entry(&row, &b.logical, &b.managed, self.resolve, true)
        };
        let mut remote = read(&e)?;
        let old = read(&b.actual)?;
        let mut ours = i.content.clone();
        if let (Time::Special { day, .. }, Time::Special { day: prior, .. }) =
            (ours.time, b.source.time)
        {
            use chrono::Datelike;
            let same = day == prior
                || (ours.repeat.is_some()
                    && day.month() == prior.month()
                    && day.day() == prior.day());
            if same && ours.repeat.is_some() == b.source.repeat.is_some() {
                ours.time = b.logical.time;
                ours.repeat.clone_from(&b.logical.repeat);
            } else {
                ours = self.prepare(i).map_err(|_| invalid())?;
                // 读入的特殊日保留原日程的起始年份，它常常就是出生年。
                if let (true, Time::Special { kind, day }, Time::Special { day: first, .. }) =
                    (imported_day(l), ours.time, b.logical.time)
                {
                    if let (Some(series), Some(_)) = (&mut ours.repeat, &b.logical.repeat) {
                        let day = crate::system_sync::days::preserve_year(first, day)
                            .ok_or_else(invalid)?;
                        ours.time = Time::Special { kind, day };
                        series.anchor = day;
                    }
                }
            }
        } else if i.content.time == b.source.time && i.content.repeat == b.source.repeat {
            ours.time = b.logical.time;
        }
        let mut recent = previous(l)?;
        // 云端补的默认值和已完成时去掉的提醒都不是用户修改。
        for f in [
            Field::Title,
            Field::Time,
            Field::Location,
            Field::Repeat,
            Field::Reminders,
        ] {
            if f.value(&remote.content) == f.value(&old.content) {
                f.copy(&b.logical, &mut remote.content);
            }
        }
        if b.pending
            .as_ref()
            .is_some_and(|p| p.recover(&e, &mut b.managed))
        {
            remote.content.reminders.clone_from(&b.logical.reminders);
        }
        if written && b.logical.reminders.alarm && e.alarm == Some(false) {
            remote.content.reminders.alarm = true
        }
        if remote.content != b.logical
            && remote.content != ours
            && recent.is_late(&remote.content, self.now)
        {
            return Ok(Some(Creation::Wait));
        }
        if !written {
            remote.content.reminders.clone_from(&b.logical.reminders);
            ours.reminders.clone_from(&b.logical.reminders);
        }
        if matches!(ours.time, Time::Special { .. }) {
            remote.content.location.clear();
        }
        let mut merged = merge(&b.logical, &ours, &remote);
        if !write_due(i.change, self.now)
            && (!merged.to_system.is_empty() || b.done != i.done || b.completed != i.completed)
        {
            return Ok(Some(Creation::Wait));
        }
        if b.zone != self.zone
            && needs_rezone(&e, self.zone, self.now)
            && !merged.to_system.contains(&Field::Time)
        {
            merged.to_system.push(Field::Time)
        }
        if readonly {
            merged.to_system.clear();
            merged.conflicts.clear();
        }
        if matches!(ours.time, Time::Special { .. })
            && merged.to_system.contains(&Field::Repeat)
            && !merged.to_system.contains(&Field::Time)
        {
            merged.to_system.push(Field::Time);
        }
        let plan = self.plan(&merged.new_base)?;
        let update = entry_update(&e, &plan, &merged).map_err(|_| invalid())?;
        let mut source = i.content.clone();
        for f in &merged.to_aio {
            f.copy(&merged.new_base, &mut source)
        }
        if !merged.conflicts.is_empty() {
            self.conflicts(l, &merged.conflicts)?;
        }
        let before = l.clone();
        let mut current = e.clone();
        if !readonly {
            let g = if written {
                written_guard(
                    c,
                    &b.actual.event_id,
                    b.actual.marker.as_deref().ok_or_else(identity)?,
                    &e,
                    Automatic::Update,
                )?
            } else {
                seen_guard(c, &b.actual)?
            };
            if let Some(w) = update {
                if !written && !allowed(Converted::Update, &g, (c, &e)) {
                    self.state(l, "needs_check", Some("identity"))?;
                    return Ok(Some(Creation::Review));
                }
                if written && (w.begin != e.begin || w.rrule != e.rrule) {
                    self.clear_exceptions(c, &b, &l.key)?;
                    b.exceptions.clear();
                }
                changed(self.phone.update(&g, &w).map_err(write_failure)?)?;
                self.log("calendar.update", &l.key);
                current = self.one(c, &g.event_id)?;
                if current.marker != e.marker || current.has_guests {
                    return Err(identity());
                }
            }
            if written {
                b.actual = current.clone();
                self.set_alerts(c, l, &mut b, i, &g, &plan)?;
                current = b.actual.clone();
            }
        }
        b.pending = None;
        b.source = source;
        b.logical = merged.new_base;
        b.actual = current;
        b.zone = self.zone.into();
        b.completed = i.completed.clone();
        b.done = i.done;
        l.state = "linked".into();
        if current_has_exception(&b.actual)
            && !readonly
            && !matches!(
                l.note.as_deref(),
                Some("alarm_unavailable" | "reminder_unavailable")
            )
        {
            l.note = Some("occurrence_removed".into());
        } else if readonly {
            l.note = Some(
                if e.has_guests && !c.dingtalk {
                    "calendar_guests"
                } else {
                    "calendar_readonly"
                }
                .into(),
            );
        } else if !matches!(
            l.note.as_deref(),
            Some("alarm_unavailable" | "reminder_unavailable")
        ) {
            l.note = merged
                .notes
                .first()
                .or(plan.notes.first())
                .map(|n| note_code(n).into());
        }
        if b.logical != base(&before)?.logical {
            recent.record(b.logical.clone(), self.now);
            l.recent = Some(encode(&recent)?);
        }
        if before.baseline.as_deref() == Some(&encode(&b)?)
            && before.state == l.state
            && before.note == l.note
            && merged.to_aio.is_empty()
        {
            return Ok(None);
        }
        with_tx(self.db, |tx| {
            if !merged.to_aio.is_empty() {
                if self.items.get(tx, &l.key)?.as_ref() != Some(i) {
                    return Err(CoreError::Conflict("item_changed".into()));
                }
                self.items.apply(tx, &l.key, &b.source, &merged.to_aio)?;
                if matches!(b.source.time, Time::Special { .. }) {
                    b.source = self.items.get(tx, &l.key)?.ok_or_else(invalid)?.content;
                }
                self.log("calendar.import", &l.key);
            }
            self.persist(l, &b)
        })?;
        Ok(None)
    }
}
