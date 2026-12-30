use super::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Once(i64),
    Series,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DeleteResult {
    Deleted,
    Unlinked(&'static str),
}

pub fn seen_guard(c: &SystemCalendar, e: &SystemEntry) -> CoreResult<Guard> {
    if c.id != e.calendar_id {
        return Err(identity());
    }
    Ok(guard(
        c,
        &e.event_id,
        Proof::Seen {
            title: e.title.clone(),
            begin: e.begin,
            end: e.finish().ok_or_else(invalid)?,
        },
    ))
}

impl Base {
    // 基准记录转换时的保护条件，重新读取还要检查后来加入的参与人和权限变化。
    pub(super) fn protected_original(
        &self,
        current: Option<(&SystemCalendar, &SystemEntry)>,
    ) -> Option<&'static str> {
        if current.is_some_and(|(c, _)| c.dingtalk) {
            Some("calendar_dingtalk")
        } else if self.actual.has_guests || current.is_some_and(|(_, e)| e.has_guests) {
            Some("calendar_guests")
        } else if self.readonly || current.is_some_and(|(c, _)| !c.writable) {
            Some("calendar_readonly")
        } else {
            None
        }
    }
}

impl<T: TimeZone> Engine<'_, T> {
    pub(super) fn original_removed_locally(
        &self,
        l: &Record,
        b: &Base,
        c: &SystemCalendar,
        current: Option<&SystemEntry>,
    ) -> CoreResult<()> {
        let Some(entry) = current else {
            return self.unlink(l);
        };
        if !matches_link(l, b, entry) {
            return self.state(l, "needs_check", Some("identity"));
        }
        if entry.deleted || entry.cancelled || b.protected_original(Some((c, entry))).is_some() {
            return self.unlink(l);
        }
        self.state(l, "delete_pending", None)
    }

    fn original_calendar(&self, g: &Guard) -> CoreResult<SystemCalendar> {
        self.calendars(false)?
            .into_iter()
            .find(|c| {
                c.id == g.calendar_id
                    && c.name == g.calendar_name
                    && c.account_type == g.account_type
                    && c.account_name == g.account_name
            })
            .ok_or_else(identity)
    }
    pub(super) fn verify_instance(&self, e: &SystemEntry, at: i64) -> CoreResult<()> {
        if e.rrule.is_none() && e.rdate.is_none() {
            return Err(invalid());
        }
        if !self
            .phone
            .instances(
                at,
                at.checked_add(1).ok_or_else(invalid)?,
                std::slice::from_ref(&e.calendar_id),
            )?
            .iter()
            .any(|r| {
                r.event_id == e.event_id
                    && r.calendar_id == e.calendar_id
                    && r.begin == at
                    && r.title == e.title
            })
        {
            return Err(identity());
        }
        Ok(())
    }
    pub fn convert(
        &self,
        calendar: &SystemCalendar,
        shown: &SystemEntry,
        scope: Scope,
    ) -> CoreResult<Key> {
        let _lock = self.lock()?;
        let g = seen_guard(calendar, shown)?;
        let c = self.original_calendar(&g)?;
        let mut e = self.one(&c, &g.event_id)?;
        if e != *shown || e.marker.is_some() {
            return Err(identity());
        }
        if let Scope::Once(at) = scope {
            self.verify_instance(&e, at)?;
            let span = e
                .finish()
                .and_then(|v| v.checked_sub(e.begin))
                .ok_or_else(invalid)?;
            e.begin = at;
            e.end = Some(at.checked_add(span).ok_or_else(invalid)?);
            e.duration = None;
            e.rrule = None;
            e.rdate = None;
            e.exrule = None;
            e.exdate = None;
            e.original_id = None;
            e.original_begin = None;
        }
        let template = Content {
            time: Time::Todo {
                day: None,
                clock: None,
            },
            title: String::new(),
            location: String::new(),
            repeat: None,
            reminders: Alerts {
                minutes: vec![],
                alarm: false,
            },
        };
        let read = entry::read_entry(&e, &template, &[], self.resolve, true)?;
        if read.notes.contains(&Note::UnsupportedRule) {
            return Err(CoreError::Validation("unsupported_rule".into()));
        }
        with_tx(self.db, |tx| {
            if scope == Scope::Series && db::by_event(tx, &c.id, &e.event_id)?.is_some() {
                return Err(identity());
            }
            let k = self.items.create(tx, &read.content)?;
            if scope == Scope::Series {
                let mut link = self.new_link(&c, &k, "system")?;
                let mut b = Base::new(&read.content, &read.content, &e, self.zone);
                b.readonly = e.has_guests || !c.writable;
                link.event_id = Some(e.event_id.clone());
                link.state = "linked".into();
                link.baseline = Some(encode(&b)?);
                link.note = if e.has_guests && !c.dingtalk {
                    Some("calendar_guests".into())
                } else if !c.writable {
                    Some("calendar_readonly".into())
                } else {
                    None
                };
                db::insert(tx, &link)?;
            } else {
                let mut excluded = self.excluded()?;
                excluded.insert(k.clone());
                settings_repo::set(tx, EXCLUDED, &encode(&excluded)?)?;
            }
            audited(tx, self.now, Actor::User, "calendar.convert", Some(&k));
            Ok(k)
        })
    }

    pub fn delete_original(
        &self,
        confirmed: ConfirmedDelete,
        scope: Scope,
    ) -> CoreResult<DeleteResult> {
        let _lock = self.lock()?;
        let g = confirmed.shown().clone();
        let c = self.original_calendar(&g)?;
        if c.dingtalk {
            return Err(CoreError::PermissionDenied("calendar_dingtalk".into()));
        }
        self.require_write()?;
        let e = self.one(&c, &g.event_id)?;
        if g.proof != seen_guard(&c, &e)?.proof || e.marker.is_some() {
            return Err(identity());
        }
        let link = db::by_event(self.db, &c.id, &e.event_id)?;
        if let Some(l) = &link {
            if l.origin != "system" || l.calendar_key != calendar_key(&c)? {
                return Err(identity());
            }
        }
        let deletion = if g.guests_confirmed {
            LocalDeletion::CheckGuard
        } else {
            local_deletion(&e)
        };
        if let LocalDeletion::UnlinkOnly { reason } = deletion {
            if let Some(l) = link {
                with_tx(self.db, |tx| -> CoreResult<()> {
                    let mut excluded = self.excluded()?;
                    excluded.insert(l.key.clone());
                    settings_repo::set(tx, EXCLUDED, &encode(&excluded)?)?;
                    self.unlink(&l)
                })?;
            }
            return Ok(DeleteResult::Unlinked(reason));
        }
        if !c.writable {
            return Err(CoreError::PermissionDenied("calendar_readonly".into()));
        }
        if !allowed(confirmed, &g, (&c, &e)) {
            return Err(identity());
        }
        match scope {
            Scope::Once(at) => {
                self.verify_instance(&e, at)?;
                changed(self.phone.delete_once(&g, at)?)?;
            }
            Scope::Series => changed(self.phone.delete(&g)?)?,
        }
        with_tx(self.db, |tx| {
            if let Some(l) = &link {
                if scope == Scope::Series {
                    if self.items.get(tx, &l.key)?.is_some_and(|i| !i.deleted) {
                        self.items.trash(tx, &l.key)?;
                    }
                    self.unlink(l)?;
                } else {
                    self.state(l, "linked", Some("occurrence_removed"))?;
                }
            }
            audited(
                tx,
                self.now,
                Actor::User,
                "calendar.delete_original",
                link.as_ref().map(|l| &l.key),
            );
            Ok(DeleteResult::Deleted)
        })
    }
}
