//! 登记只携带设备、本机关联和接手标志。服务器的顺序来自操作历史，不能用最后一次字段值代替。
use super::*;
use crate::sync_merge;
use dashboard_storage::sync_repo;
use serde_json::json;

fn history(
    c: &Connection,
    k: &Key,
    field: &str,
) -> CoreResult<Vec<(sync_merge::Owner, dashboard_domain::SyncOp)>> {
    let ops = sync_repo::calendar_registrations(c, &k.kind, &k.id, field)?;
    Ok(ops
        .into_iter()
        .filter_map(|op| Some((sync_merge::owner(&op, field).ok()?, op)))
        .collect())
}
fn register_owner<T: TimeZone>(
    e: &Engine<T>,
    k: &Key,
    device: &str,
    field: &str,
    takeover: bool,
) -> CoreResult<()> {
    let _round = e.lock()?;
    with_tx(e.db, |tx| {
        if !enabled(tx)? {
            return Ok(());
        }
        let l = db::by_item(tx, k)?
            .filter(|l| {
                l.origin == "aiolist"
                    && l.event_id.is_none()
                    && field == format!("calendar_owner:{}", l.calendar_key)
            })
            .ok_or_else(identity)?;
        if history(tx, k, field)?
            .iter()
            .any(|(o, _)| o.device == device && o.link == l.id && o.takeover == takeover)
        {
            return Ok(());
        }
        sync_merge::local_change(
            tx,
            &k.kind,
            &k.id,
            json!({(field):{"device":device,"link":l.id,"takeover":takeover}}),
            Actor::System,
            "calendar.register",
        )?;
        Ok(())
    })
}

fn duplicate(l: &Record, marks: &[SystemEntry]) -> bool {
    if l.origin != "aiolist" || l.event_id.is_none() {
        return false;
    }
    let suffix = format!("?item={}", l.key.id);
    marks
        .iter()
        .filter(|m| {
            m.original_id.is_none()
                && !m.deleted
                && !m.cancelled
                && m.marker.as_ref().is_some_and(|v| v.ends_with(&suffix))
        })
        .nth(1)
        .is_some()
}

pub(crate) fn coordinated<T: TimeZone>(
    e: &Engine<T>,
    foreground: bool,
    mut exchange: impl FnMut(&Connection) -> CoreResult<()>,
) -> CoreResult<()> {
    let Some(cal) = e.target()? else {
        return Ok(());
    };
    let hash = calendar_key(&cal)?;
    // 修改和删除不需要登记顺序。先处理全部到期任务，只有真正等新建的占位才参选。
    let mut waiting = BTreeSet::new();
    for (key, outcome) in e.run(foreground, Coordination::Offline, &BTreeMap::new())? {
        if outcome == JobOutcome::Pending(Creation::Wait)
            && db::by_item(e.db, &key)?.is_some_and(|l| {
                l.origin == "aiolist"
                    && l.state == "creating"
                    && l.event_id.is_none()
                    && l.calendar_id == cal.id
                    && l.calendar_key == hash
            })
        {
            waiting.insert(key);
        }
    }
    if waiting.is_empty() {
        // 账号可能在没有本地任务时带回副本，这时也需要最新登记顺序。
        let linked = db::links(e.db, &cal.id)?;
        if !linked
            .iter()
            .any(|l| l.origin == "aiolist" && l.event_id.is_some())
        {
            return Ok(());
        }
        let marks = e.phone.marked(&cal.id).map_err(read_failure)?;
        if !linked.iter().any(|l| duplicate(l, &marks)) {
            return Ok(());
        }
    }
    let field = format!("calendar_owner:{hash}");
    let device = settings_repo::get(e.db, "device_id")?.ok_or_else(invalid)?;
    for key in &waiting {
        register_owner(e, key, &device, &field, false)?;
    }
    if !enabled(e.db)? || exchange(e.db).is_err() {
        return Ok(());
    }
    for pass in 0..2 {
        if !enabled(e.db)? {
            break;
        }
        let mut needs_sync = false;
        let marks = e.phone.marked(&cal.id).map_err(read_failure)?;
        let mut keys = waiting.clone();
        for l in db::links(e.db, &cal.id)? {
            if duplicate(&l, &marks) {
                keys.insert(l.key);
            }
        }
        for key in keys {
            let ops = history(e.db, &key, &field)?;
            let mut order = BTreeMap::new();
            let mut registrations = vec![];
            for (o, op) in &ops {
                let Some(seq) = op
                    .server_seq
                    .and_then(|n| u64::try_from(n).ok())
                    .filter(|v| *v > 0)
                else {
                    continue;
                };
                registrations.push(Registration {
                    device: &o.device,
                    server_seq: seq,
                    registered_at: op.created_at,
                    takeover: o.takeover,
                });
                let m = format!("aiolist://system/{}?item={}", o.link, key.id);
                for entry in marks
                    .iter()
                    .filter(|e| e.calendar_id == cal.id && e.marker.as_ref() == Some(&m))
                {
                    order.entry(entry.event_id.clone()).or_insert(seq);
                }
            }
            let coord = Coordination::Synced {
                device: &device,
                registrations: &registrations,
            };
            if waiting.contains(&key) {
                match e.run_one(&key, foreground, coord, &order) {
                    Ok(Some(v @ (Creation::Register | Creation::RegisterTakeover)))
                        if pass == 0 =>
                    {
                        register_owner(e, &key, &device, &field, v == Creation::RegisterTakeover)?;
                        needs_sync = true;
                    }
                    Err(err) if stops_batch(&err) => return Err(err),
                    _ => {}
                }
            }
            if order.len() > 1 {
                if let Err(err) = e.reconcile_copies(&key, coord, &order) {
                    if stops_batch(&err) {
                        return Err(err);
                    }
                }
            }
        }
        if !needs_sync || !enabled(e.db)? || exchange(e.db).is_err() {
            break;
        }
    }
    Ok(())
}
