use super::*;
use dashboard_domain::SpecialDayReminder;

pub(super) const DAY_COLORS: [(&str, &str); 6] = [
    ("暖金", "#C08424"),
    ("玫红", "#C4588F"),
    ("藤紫", "#6A4FBE"),
    ("湖蓝", "#4C97D8"),
    ("青玉", "#087F5B"),
    ("石墨", "#5F6875"),
];
const TAG_COLORS: [(&str, &str); 6] = [
    ("湖蓝", COLORS[0]),
    ("琥珀", COLORS[1]),
    ("藤紫", COLORS[2]),
    ("玫红", COLORS[3]),
    ("橄榄", COLORS[4]),
    ("青绿", COLORS[5]),
];

pub(super) fn normalize_color(args: &mut Value, palette: &[(&str, &str)]) -> CoreResult<()> {
    if let Some(s) = args["color"].as_str() {
        let s = s.trim();
        let hex = palette.iter().find(|p| p.0 == s).map_or(s, |p| p.1);
        args["color"] =
            json!(special_day::color(hex).map_err(|_| invalid("请填写可用的颜色名称或 #RRGGBB"))?);
    }
    Ok(())
}
pub(in crate::actions) fn normalize_special(a: &mut Value) -> CoreResult<()> {
    normalize_color(a, &DAY_COLORS)?;
    if let Some(name) = a["name"].as_str() {
        a["name"] = json!(special_day::name(name)?);
    }
    if let Some(notes) = a["notes"].as_str() {
        special_day::notes(notes.to_owned())?;
    }
    if let Some(v) = a.get("reminders") {
        let reminders = if v.is_null() {
            vec![]
        } else {
            special_day::reminders(decode(v)?)?
        };
        a["reminders"] = json!(reminders);
    }
    Ok(())
}
fn reminder_text(values: Vec<SpecialDayReminder>) -> String {
    let Some(first) = values.first() else {
        return "不提醒".into();
    };
    let same = values.iter().all(|r| r.time == first.time);
    let mut parts = vec![];
    for r in &values {
        let mut text = if r.days_before == 0 {
            "当天".into()
        } else {
            format!("提前 {} 天", r.days_before)
        };
        if !same {
            text.push_str(&format!(" {}", r.time));
        }
        parts.push(text);
    }
    let mut out = parts.join("、");
    if same {
        out.push_str(&format!(" {}", first.time));
    }
    out
}
pub(in crate::actions) fn display(key: &str, v: &Value, tag: bool) -> CoreResult<CardField> {
    let s = v.as_str().unwrap_or_default();
    let (label, kind, text) = match key {
        "kind" => (
            "类型",
            "choice",
            match s {
                "birthday" => "生日",
                "anniversary" => "纪念日",
                _ => "倒数日",
            },
        ),
        "name" => ("名称", "text", s),
        "tag" => ("原标签", "text", s),
        "day" => ("日期", "day", s),
        "notes" => ("备注", "text", if s.is_empty() { "没有备注" } else { s }),
        "color" => {
            let palette = if tag { &TAG_COLORS } else { &DAY_COLORS };
            (
                "颜色",
                "color",
                palette
                    .iter()
                    .find(|p| p.1.eq_ignore_ascii_case(s))
                    .map_or(s, |p| p.0),
            )
        }
        "repeat" => (
            "重复",
            "choice",
            if s == "yearly" { "每年" } else { "不重复" },
        ),
        "home" => ("首页", "choice", if v == true { "显示" } else { "不显示" }),
        "reminders" => {
            return Ok(field(
                key,
                "提醒",
                "choice",
                v.clone(),
                &reminder_text(decode(v)?),
            ))
        }
        _ => return Err(invalid("请检查要修改的字段")),
    };
    Ok(field(key, label, kind, v.clone(), text))
}

fn update_row(row: &mut CardItem, args: &Value, old: &Value, tag: bool) -> CoreResult<()> {
    let Some(map) = args.as_object() else {
        return Err(invalid("请填写修改项"));
    };
    for (key, v) in map {
        if key == "target"
            || key == "tag"
            || v == &old[key]
            || (key == "notes" && v.is_null() && old[key] == "")
        {
            continue;
        }
        let previous = display(key, &old[key], tag)?;
        row.fields.push(changed(
            display(key, v, tag)?,
            previous.value,
            &previous.text,
        ));
        row.args[key] = v.clone();
        row.before[key] = old[key].clone();
    }
    if row.before == json!({}) {
        return Err(invalid("请至少提供一项有变化的内容"));
    }
    Ok(())
}

fn patch(row: &CardItem, current: &Value) -> CoreResult<Value> {
    let mut patch = json!({});
    for f in &row.fields {
        let k = &f.key;
        if k == "tag" {
            continue;
        }
        if current[k] != row.before[k] {
            return Err(stale(&format!("{}已变化", f.label)));
        }
        if k != "home" {
            patch[k] = if k == "notes" && row.args[k].is_null() {
                json!("")
            } else {
                row.args[k].clone()
            };
        }
    }
    Ok(patch)
}

fn restore(tx: &Connection, row: &CardItem, r: &UndoItem) -> CoreResult<(Value, Vec<String>)> {
    let clocks = sync_repo::clocks(tx, &r.entity_id)?;
    let mut patch = json!({});
    let mut reasons = vec![];
    for f in &row.fields {
        if f.key == "tag" {
            continue;
        }
        let k = if f.key == "home" { "home_rank" } else { &f.key };
        if r.clocks
            .get(k)
            .is_some_and(|stamp| clocks.get(k) == Some(stamp))
        {
            patch[k] = row.before[k].clone();
        } else {
            reasons.push(format!("{}已被修改", f.label));
        }
    }
    Ok((patch, reasons))
}

pub(in crate::actions) fn special(
    c: &Connection,
    name: &str,
    mut args: Value,
    _: &mut NewTags,
) -> CoreResult<CardItem> {
    normalize_special(&mut args)?;
    if let Some(id) = args["target"].as_str() {
        let v = days::show(c, id)?;
        let d = &v.special_day;
        let mut old = json!(d);
        old["home"] = json!(v.home_position.is_some());
        let mut row = item(
            name,
            "特殊日",
            "修改",
            args["name"].as_str().unwrap_or(&d.name).into(),
            json!({"target":id}),
            navigation::detail("days", id),
        );
        update_row(&mut row, &args, &old, false)?;
        if let Some(home) = row.args["home"].as_bool() {
            let count = days::home(c)?.len();
            if home && count >= special_day::HOME_LIMIT {
                return Err(invalid("首页最多选择 5 个特殊日"));
            }
            // 与 set_home([]) 一致，最后一项取消固定后，首页恢复自动展示。
            if !home && count == 1 {
                if let Some(field) = row.fields.iter_mut().find(|f| f.key == "home") {
                    field.text = "恢复自动展示（仍可能显示）".into();
                }
            }
            row.before["home_rank"] = old["home_rank"].clone();
        }
        return Ok(row);
    }
    let input: CreateSpecialDayInput = decode(&args)?;
    args["repeat"] = json!(input
        .repeat
        .unwrap_or_else(|| days::default_repeat(input.kind)));
    args["color"] = json!(input.color.as_deref().unwrap_or(special_day::DEFAULT_COLOR));
    if args.get("reminders").is_none() {
        let offset = match args["kind"].as_str() {
            Some("birthday") => 1,
            Some("countdown") => 3,
            _ => 0,
        };
        let mut reminders = vec![];
        if offset > 0 {
            reminders.push(json!({"days_before":offset,"time":"09:00"}));
        }
        reminders.push(json!({"days_before":0,"time":"09:00"}));
        args["reminders"] = json!(reminders);
    }
    let mut row = item(
        name,
        "特殊日",
        "新建",
        input.name,
        args.clone(),
        navigation::new_special(&args),
    );
    row.tag = Some(display("kind", &args["kind"], false)?.text);
    for k in [
        "name",
        "day",
        "repeat",
        "color",
        "kind",
        "reminders",
        "notes",
    ] {
        if let Some(v) = args.get(k) {
            row.fields.push(display(k, v, false)?);
        }
    }
    Ok(row)
}

fn home_change(
    tx: &Connection,
    home: bool,
    undo: &mut UndoItem,
    author: &Author<'_>,
) -> CoreResult<Value> {
    let list = days::home(tx)?;
    if home && list.len() >= special_day::HOME_LIMIT {
        return Err(stale("首页最多选择 5 个特殊日"));
    }
    // 还没指定顺序时，先把自动展示的条目保留在原位置。
    for (i, v) in list.iter().enumerate() {
        let d = &v.special_day;
        if d.id != undo.entity_id && d.home_rank.is_none() {
            days::change(
                tx,
                &d.id,
                json!({"home_rank":i+1}),
                author.clone(),
                "special_day.set_home",
            )?;
            if let Some(stamp) = sync_repo::clocks(tx, &d.id)?.remove("home_rank") {
                undo.clocks.insert(format!("auto/{}", d.id), stamp);
            }
        }
    }
    if !home {
        return Ok(Value::Null);
    }
    let last = list
        .iter()
        .filter_map(|v| v.special_day.home_rank)
        .max()
        .unwrap_or(list.len() as i64);
    Ok(json!(last
        .checked_add(1)
        .ok_or_else(|| invalid("请先在首页重新排序"))?))
}
pub(in crate::actions) fn apply_special(
    tx: &Connection,
    row: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    let mut undo = record(row, String::new());
    let d = if let Some(id) = &row.target_id {
        let v = days::show(tx, id).map_err(|_| stale("特殊日已删除"))?;
        undo.entity_id = id.clone();
        let mut old = json!(v.special_day);
        old["home"] = json!(v.home_position.is_some());
        let mut changes = patch(row, &old)?;
        if let Some(home) = row.args["home"].as_bool() {
            if row.before["home_rank"] != old["home_rank"] {
                return Err(stale("首页顺序已变化"));
            }
            changes["home_rank"] = home_change(tx, home, &mut undo, &author)?;
        }
        days::change(tx, id, changes, author, "special_day.edit")?
    } else {
        days::insert(tx, &decode(&row.args)?, author)?
    };
    undo.entity_id = d.id.clone();
    undo.clocks.extend(sync_repo::clocks(tx, &d.id)?);
    Ok((json!(d), undo))
}
pub(in crate::actions) fn undo_special(
    tx: &Connection,
    row: &CardItem,
    r: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let id = &r.entity_id;
    if special_day_repo::get(tx, id)?.is_none_or(|d| d.deleted_at.is_some()) {
        return Ok(row.target_id.as_ref().map(|_| "特殊日已删除".into()));
    }
    if row.target_id.is_none() {
        if sync_repo::clocks(tx, id)? != r.clocks {
            return Ok(Some("特殊日已被修改".into()));
        }
        days::change(
            tx,
            id,
            json!({"deleted":true}),
            author,
            "special_day.delete",
        )?;
        return Ok(None);
    }
    let (mut changes, mut reasons) = restore(tx, row, r)?;
    if let Some(rank) = changes.get("home_rank") {
        if !rank.is_null() && days::home(tx)?.len() >= special_day::HOME_LIMIT {
            if let Some(map) = changes.as_object_mut() {
                map.remove("home_rank");
            }
            reasons.push("首页已满".into());
        } else {
            for (k, stamp) in &r.clocks {
                if let Some(other) = k.strip_prefix("auto/") {
                    if sync_repo::clocks(tx, other)?.get("home_rank") == Some(stamp) {
                        days::change(
                            tx,
                            other,
                            json!({"home_rank":null}),
                            author.clone(),
                            "special_day.set_home",
                        )?;
                    } else {
                        reasons.push("首页顺序已被修改".into());
                    }
                }
            }
        }
    }
    if changes != json!({}) {
        days::change(tx, id, changes, author, "special_day.edit")?;
    }
    Ok((!reasons.is_empty()).then(|| reasons.join("，")))
}

fn unique(tags: &[Tag], id: &str, name: &str) -> CoreResult<()> {
    if tags
        .iter()
        .any(|t| t.id != id && t.name.to_lowercase() == name.to_lowercase())
    {
        return Err(invalid("标签重名，请换一个名称"));
    }
    Ok(())
}
pub(in crate::actions) fn tag(
    c: &Connection,
    name: &str,
    mut args: Value,
    new_tags: &mut NewTags,
) -> CoreResult<CardItem> {
    normalize_color(&mut args, &TAG_COLORS)?;
    let tags = tag_service::list(c)?;
    if let Some(s) = args["name"].as_str() {
        if s.trim().starts_with("tag_") {
            return Err(invalid("请填写标签名称，不能用编号"));
        }
        args["name"] = json!(s.trim());
    }
    if let Some(current) = args["tag"].as_str() {
        let t = find_tag(&tags, current.trim())
            .ok_or_else(|| invalid("请先查 tag.list 并填写现有标签名称"))?;
        unique(&tags, &t.id, &t.name)?;
        let title = args["name"].as_str().unwrap_or(&t.name);
        unique(&tags, &t.id, title)?;
        let mut row = item(
            name,
            "标签",
            "修改",
            title.into(),
            json!({"tag":t.name}),
            "aiolist://todo".into(),
        );
        row.target_id = Some(t.id.clone());
        row.fields.push(display("tag", &json!(t.name), true)?);
        update_row(&mut row, &args, &json!(t), true)?;
        return Ok(row);
    }
    let title = args["name"].as_str().unwrap_or_default().to_owned();
    unique(&tags, "", &title)?;
    if new_tags
        .iter()
        .any(|(n, _)| n.to_lowercase() == title.to_lowercase())
    {
        return Err(invalid("标签重名，请只新建一次"));
    }
    let value = tag_value(&tags, &args["name"], new_tags)?;
    if let Some(color) = args["color"].as_str() {
        if let Some(last) = new_tags.last_mut() {
            last.1 = color.to_owned();
        }
    } else {
        args["color"] = value["color"].clone();
    }
    let mut row = item(
        name,
        "标签",
        "新建",
        title,
        args.clone(),
        "aiolist://todo".into(),
    );
    for key in ["name", "color"] {
        row.fields.push(display(key, &args[key], true)?);
    }
    Ok(row)
}

pub(in crate::actions) fn apply_tag_action(
    tx: &Connection,
    row: &CardItem,
    author: Author<'_>,
) -> CoreResult<(Value, UndoItem)> {
    let all = tag_service::list(tx)?;
    let t = if let Some(id) = &row.target_id {
        let t = all
            .iter()
            .find(|t| t.id == *id && row.args["tag"] == t.name)
            .ok_or_else(|| stale("标签已删除或改名"))?;
        let changes = patch(row, &json!(t))?;
        unique(&all, id, &row.title).map_err(stale_validation)?;
        tag_service::change(tx, id, changes, author, "tag.edit")?
    } else {
        unique(&all, "", &row.title).map_err(stale_validation)?;
        tag_service::insert(
            tx,
            &row.title,
            row.args["color"].as_str().unwrap_or_default(),
            author,
        )?
    };
    let mut undo = record(row, t.id.clone());
    undo.clocks = sync_repo::clocks(tx, &t.id)?;
    Ok((json!(t), undo))
}
pub(in crate::actions) fn undo_tag(
    tx: &Connection,
    row: &CardItem,
    r: &UndoItem,
    author: Author<'_>,
) -> CoreResult<Option<String>> {
    let id = &r.entity_id;
    if tag_repo::get(tx, id)?.is_none_or(|t| t.deleted_at.is_some()) {
        return Ok(row.target_id.as_ref().map(|_| "标签已删除".into()));
    }
    if row.target_id.is_none() {
        if todo_repo::uses_tag(tx, id)? {
            return Ok(Some("仍有待办在使用这个标签".into()));
        }
        if sync_repo::clocks(tx, id)? != r.clocks {
            return Ok(Some("标签已被修改".into()));
        }
        tag_service::change(tx, id, json!({"deleted":true}), author, "tag.delete")?;
        return Ok(None);
    }
    let (mut changes, mut reasons) = restore(tx, row, r)?;
    if let Some(old) = changes["name"].as_str() {
        if unique(&tag_service::list(tx)?, id, old).is_err() {
            if let Some(map) = changes.as_object_mut() {
                map.remove("name");
            }
            reasons.push("原标签名已被占用".into());
        }
    }
    if changes != json!({}) {
        tag_service::change(tx, id, changes, author, "tag.edit")?;
    }
    Ok((!reasons.is_empty()).then(|| reasons.join("，")))
}
