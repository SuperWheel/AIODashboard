//! 021 ADDED-8。门禁只读源码、命令树和空内存库，不启动桌面端。
mod source;
use clap::CommandFactory;
use dashboard_core::actions::exceptions::{exceptions, Exception, Layer};
use dashboard_core::{
    actions, preferences,
    special_day_service::{CreateSpecialDayInput, EditSpecialDay},
    tag_service::EditTag,
    todo_service::{CreateTodoInput, EditTodo},
};
use dashboard_domain::{Schedule, SpecialDay, Tag, Todo};
use source::{calls, entity, fields, handlers, members, paths, scan};
use std::collections::{BTreeMap as Map, BTreeSet, HashSet};
use std::{fs, path::Path};
use Layer::{Assistant, Cli};

type Names = BTreeSet<String>;
type Params = Map<String, Names>;
const TABLE: &str = "apps/cli/src/coverage.rs";
const LIB: &str = "apps/desktop/src-tauri/src/lib.rs";
const SPECIAL: &str = "apps/desktop/src-tauri/src/special_day_commands.rs";
const ACTIONS: &str = "crates/dashboard-core/src/actions/mod.rs";
const EXCEPTIONS: &str = "crates/dashboard-core/src/actions/exceptions.rs";
const PROMPT: &str = "crates/dashboard-assistant/src/prompt.rs";

// 取数
#[derive(Clone, Default)]
struct Inputs {
    calls: Map<String, String>,
    dynamic: Vec<String>,
    handlers: Names,
    fields: Map<&'static str, Names>,
    readonly: Names,
    tree: clap::Command,
    cli: Params,
    actions: Params,
    packed: Names,
    todo_card: Names,
    categories: Map<String, &'static str>,
    labels: Map<String, &'static str>,
    model_in_prompt: bool,
    exceptions: Vec<Exception>,
}

fn commands(tree: &clap::Command, prefix: &str, out: &mut Params) {
    for sub in tree.get_subcommands() {
        let path = format!("{prefix}{}", sub.get_name());
        commands(sub, &format!("{path} "), out);
        let ids = sub.get_arguments().map(|a| a.get_id().to_string());
        out.insert(path, ids.collect());
    }
}

fn inputs() -> Inputs {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let read = |file: &str| fs::read_to_string(root.join(file)).unwrap();
    let form = read("apps/desktop/src/next/sheet/types.ts");
    let special = read(SPECIAL);
    let db = rusqlite::Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&db).unwrap();
    let keys = |v: &serde_json::Value| v.as_object().unwrap().keys().cloned().collect();
    let prompt = read(PROMPT);
    let mut data = Inputs {
        tree: super::Cli::command(),
        handlers: handlers(&read(LIB)),
        fields: Map::from([
            ("Todo", entity::<Todo>()),
            ("SpecialDay", entity::<SpecialDay>()),
            ("Tag", entity::<Tag>()),
            ("Schedule", entity::<Schedule>()),
            ("CreateTodoInput", fields::<CreateTodoInput>()),
            ("EditTodo", fields::<EditTodo>()),
            ("CreateSpecialDayInput", fields::<CreateSpecialDayInput>()),
            ("EditSpecialDay", fields::<EditSpecialDay>()),
            ("EditTag", fields::<EditTag>()),
            ("CreateParams", members(&special, "CreateParams")),
            ("EditPatch", members(&special, "EditPatch")),
            ("TodoFormValue", members(&form, "TodoFormValue")),
            ("DayFormValue", members(&form, "DayFormValue")),
            ("preferences", keys(&preferences::current(&db).unwrap())),
        ]),
        packed: PACKED.iter().map(|(key, _)| key.to_string()).collect(),
        exceptions: exceptions().to_vec(),
        model_in_prompt: prompt.contains("\"当前模型\"")
            && prompt.contains("spec.model")
            && prompt.contains("spec.thinking"),
        ..Inputs::default()
    };
    for &(types, field, reason) in READ_ONLY {
        assert!(!reason.trim().is_empty(), "只读字段 {field} 缺少理由");
        data.readonly
            .extend(types.split_whitespace().map(|t| format!("{t}.{field}")));
    }
    scan(&root.join("apps/desktop/src/next"), &mut data);
    commands(&data.tree, "", &mut data.cli);
    for a in actions::catalog() {
        let args = paths(&a.parameters, true);
        data.actions.insert(a.name.clone(), args);
        data.categories.insert(a.name.clone(), a.category);
        data.labels.insert(a.name.clone(), a.label);
    }
    // 除参数声明外，取真实的待确认卡片，防止只登记参数而漏掉展示。
    let brief = dashboard_core::assistant_service::todo_brief(&db).unwrap();
    let proposal = dashboard_core::assistant_service::propose(
        &db,
        &actions::new_refs(&brief),
        serde_json::json!({"actions":[{"action":"todo.create","args":{"title":"覆盖检查","kind":"event","color":"青玉","schedule":{"start":{"day":"2099-01-01","time":"09:00"}},"reminders":[0,15],"remind_alarm":true}}]}),
    );
    if let Ok(actions::Proposed {
        proposal: actions::Proposal::Card(card),
        ..
    }) = proposal
    {
        data.todo_card = card
            .payload()
            .items()
            .iter()
            .flat_map(|item| item.fields.iter().map(|f| f.key.clone()))
            .collect();
    }
    data
}

// 比对。经典界面，手机端没有入口。保留完整路径，避免新无前缀命令自动豁免。
const CLASSIC: &str = "
get_today task_wall_views list_tasks list_archived_tasks create_task update_task move_task_position
archive_task restore_task delete_task task_checkin task_decrement task_undo task_overview
list_libraries create_library update_library archive_library restore_library library_tasks
library_heatmap global_year_heatmap move_task_library list_projects create_project archive_project
update_project delete_project list_notes create_note update_note delete_note list_inbox add_inbox_item
inbox_to_task inbox_to_note delete_inbox_item search_all plugin_list plugin_import::plugin_pick_import_source
plugin_import::plugin_preview_import plugin_import::plugin_import plugin_read_manifest plugin_open_context
plugin_close_context plugin_load_source plugin_set_enabled plugin_call plugin_disable_all";

// 桌面命令、命令行、助手、输入结构、改名（字段、clap id、动作参数）。
// | 分隔多个入口，: 后是该入口还必须有的参数。--link、--child 的 id 本身就是 links、children。
type Rename = (&'static str, &'static str, &'static str);
// 一个参数里编码了多个字段，clap 只能看见参数名，增加路径时必须核对解析函数。
#[rustfmt::skip]
const PACKED: &[(&str, &[&str])] = &[
    ("schedule.start.day", &["start"]), ("schedule.start.time", &["start"]),
    ("schedule.all_day", &["all_day"]),
    // 待办到期和日程结束共用 end，两个入口都必须存在。
    ("schedule.end.day", &["end", "due"]), ("schedule.end.time", &["end", "due"]),
    ("reminders.days_before", &["remind"]), ("reminders.time", &["remind"]),
];
const REMIND: Rename = ("reminders", "remind", "reminders");
const TAG: Rename = ("tag_id", "tag", "tag");
const DAY: &[Rename] = &[REMIND];
type Binding<'a> = (&'a str, &'a str, &'a str, &'a str, &'a [Rename]);
#[rustfmt::skip]
const ROUTES: &[Binding] = &[
    ("todo_create", "todo add:no_remind", "todo.create", "CreateTodoInput", &[REMIND, TAG, ("parent_id", "parent", "parent"), ("children.title", "children", "children")]),
    // 批量复用同一个 CreateTodoInput；逐字段检查由上一行负责。
    ("todo_create_batch", "todo add:stdin", "todo.create", "", &[]),
    ("todo_edit", "todo edit:no_schedule no_remind no_tag", "todo.update", "EditTodo", &[REMIND, TAG]),
    ("todo_set_parent", "todo edit:parent no_parent", "", "", &[]),
    ("todo_set_done", "todo done|todo reopen", "todo.complete|todo.reopen:day", "", &[]),
    ("todo_move", "todo move:day", "todo.update:schedule", "", &[]),
    ("todo_set_deleted", "todo delete|todo restore", "", "", &[]),
    ("todo_set_deleted_many", "todo delete-many|todo restore-many", "", "", &[]),
    ("todo_attach_link", "todo attach-link:url", "todo.update:add_links", "", &[]),
    ("todo_attach_image todo_attach_image_bytes", "todo attach-image:file", "", "", &[]),
    ("todo_read_image", "todo export-image:out", "", "", &[]),
    ("todo_reorder_attachment", "todo move-attachment:sort_order", "", "", &[]),
    ("todo_detach", "todo detach", "", "", &[]),
    ("todo_show", "todo show", "todo.show:target", "", &[]),
    ("todo_day_agenda", "todo list:day overdue tag kind", "day.agenda:day|todo.list:scope tag kind kind=todo kind=event", "", &[]),
    ("todo_calendar todo_range", "todo list:from to", "day.agenda:day to", "", &[]),
    ("todo_undated", "todo list:undated", "todo.list:scope", "", &[]),
    ("todo_month_summary todo_range_summary", "todo summary:from to", "day.agenda:day to", "", &[]),
    ("todo_search", "todo search:query", "todo.search:q", "", &[]),
    ("todo_heatmap", "todo heatmap:weeks", "stats.summary", "", &[]),
    ("tag_list", "tag list", "tag.list", "", &[]),
    ("tag_create", "tag add:name color", "tag.create:name color", "", &[]),
    ("tag_edit", "tag edit", "tag.update:tag", "EditTag", &[]),
    ("tag_set_deleted", "tag delete|tag restore", "", "", &[]),
    ("special_day_list", "special-day list", "special_day.upcoming:past", "", &[]),
    ("special_day_home", "special-day home", "special_day.show", "", &[]),
    ("special_day_show", "special-day show", "special_day.show:target", "", &[]),
    ("special_day_create", "special-day add", "special_day.create", "CreateSpecialDayInput", DAY),
    ("special_day_edit", "special-day edit:no_remind", "special_day.update", "EditSpecialDay", DAY),
    ("special_day_reorder", "special-day reorder", "", "", &[]),
    ("special_day_set_home", "special-day set-home", "special_day.update:home", "", &[]),
    ("special_day_set_deleted", "special-day delete|special-day restore", "", "", &[]),
    ("stats_report", "stats report:scope anchor rolling", "stats.summary:scope anchor rolling", "", &[]),
    ("stats_completed", "stats completed:from to", "stats.completed:day to", "", &[]),
    ("connector_list connector_hub", "connector list", "connector.list", "", &[]),
    ("connector_show system_calendar_calendars", "connector show:name", "connector.list", "", &[]),
    ("system_calendar_range system_calendar_detail", "connector show:name", "system_calendar.agenda:day to", "", &[]),
    ("system_export_status system_export_item", "connector links", "connector.list", "", &[]),
    // CLI 只展示关联状态，写操作只能从手机的确认卡片执行。
    ("system_export_preview system_todo_withdraw_preview system_days_preview system_export_sync system_export_decide system_export_rewrite system_export_restore system_export_revert", "connector links", "system_calendar.export:targets", "", &[]),
    ("system_calendar_convert system_calendar_keep_original", "connector links", "system_calendar.to_todo:targets", "", &[]),
    ("system_calendar_edit", "connector links", "system_calendar.edit:target title location schedule reminders", "", &[]),
    ("system_calendar_delete system_calendar_confirm_delete", "connector links", "system_calendar.delete:targets", "", &[]),
    ("reminder_status reminder_refresh reminder_take_missed", "reminder upcoming:limit", "reminder.upcoming:limit", "", &[]),
    ("connector_set connector_connect connector_stop system_export_confirm system_export_disable system_todo_withdraw system_days_confirm system_days_disable", "", "", "", &[]),
    ("connector_request system_export_request reminder_request system_calendar_open system_settings_open reminder_take_opened", "", "", "", &[]),
    ("preferences_get", "settings get", "settings.get", "", &[]),
    ("preferences_set", "settings set", "settings.update", "preferences", &[]),
    ("sync_config_get", "sync config", "", "", &[]),
    ("sync_config_set", "sync config:url token_stdin", "", "", &[]),
    ("sync_run", "sync run", "", "", &[]),
    ("sync_status", "sync status", "sync.status", "", &[]),
    ("assistant_settings_get", "assistant model", "@prompt", "", &[]),
    ("assistant_sessions", "assistant sessions", "", "", &[]),
    ("assistant_session_load", "assistant show", "", "", &[]),
    ("assistant_session_delete assistant_sessions_clear assistant_include_todos_get assistant_include_todos_set", "", "", "", &[]),
    ("assistant_send assistant_cancel assistant_warm assistant_confirm assistant_undo", "", "", "", &[]),
    ("assistant_attachment_capability assistant_attachment_probe assistant_attachment_consent", "", "", "", &[]),
    ("assistant_attachment_add_image assistant_attachment_add_text assistant_attachment_remove", "", "", "", &[]),
    ("assistant_attachment_read assistant_attachment_recent_photos assistant_attachment_read_photo", "", "", "", &[]),
    ("assistant_provider_use assistant_provider_save assistant_provider_delete assistant_provider_test", "", "", "", &[]),
    ("assistant_models_list assistant_models_probe assistant_model_check", "", "", "", &[]),
    ("assistant_key_set assistant_key_clear assistant_key_hint assistant_model_set assistant_thinking_set open_external", "", "", "", &[]),
];

#[rustfmt::skip]
const READ_ONLY: &[(&str, &str, &str)] = &[
    ("Todo Tag SpecialDay", "id", "由系统生成唯一编号。"),
    ("Todo Tag SpecialDay", "created_at", "由系统记录创建时间。"),
    ("Todo Tag SpecialDay", "updated_at", "写入时自动更新时间。"),
    ("Todo Tag SpecialDay", "deleted_at", "由删除和恢复命令维护。"),
    ("Todo", "status", "由完成和取消完成命令切换。"),
    ("Todo", "completed_at", "完成时自动记录时间。"),
    ("Todo", "completed_day", "根据完成时间计算本地日期。"),
    ("SpecialDay", "sort_order", "由特殊日排序命令分配。"),
    ("SpecialDay", "home_rank", "由首页选择命令分配。"),
];
#[rustfmt::skip]
const ENTITIES: &[(&str, &[&str], &str, &str)] = &[
    ("Todo", &["CreateTodoInput","EditTodo"], "todo", ""),
    ("Schedule", &["CreateTodoInput","EditTodo"], "todo", "schedule."),
    ("Tag", &["EditTag"], "tag", ""),
    ("SpecialDay", &["CreateSpecialDayInput","EditSpecialDay"], "special_day", ""),
];

fn accepts(tree: &clap::Command, path: &str, arg: &str, value: &str) -> bool {
    let command = format!("dashboard {path} 样本"); // 新建的名称或编辑的编号
    let mut argv: Vec<_> = command.split_whitespace().collect();
    if path == "special-day add" {
        argv.extend(["--day", "2099-01-02"]);
        if arg != "kind" {
            argv.extend(["--kind", "birthday"]);
        }
    }
    let flag = format!("--{}={value}", arg.replace('_', "-"));
    argv.push(&flag);
    tree.clone().try_get_matches_from(argv).is_ok()
}

fn gap(d: &Inputs, row: &Binding, field: &str, layer: Layer, path: &str) -> Option<String> {
    let (_, _, _, input, renames) = *row;
    let (leaf, value) = field.split_once('=').unwrap_or((field, ""));
    let matches = |r: &&Rename| leaf == r.0 || leaf.starts_with(&format!("{}.", r.0));
    let rename = renames.iter().filter(matches).max_by_key(|r| r.0.len());
    if layer == Assistant {
        let key = rename.map_or_else(|| field.to_owned(), |r| field.replacen(r.0, r.2, 1));
        let what = field.split_once('=').map_or("参数", |_| "可选值");
        return (!d.actions[path].contains(&key)).then(|| format!("缺少{what} {key}"));
    }
    let prefix = format!("{leaf}.");
    if d.fields[input].iter().any(|f| f.starts_with(&prefix)) {
        return None;
    }
    let arg = rename.map_or(leaf, |r| r.1);
    let args = if leaf.contains('.') && !rename.is_some_and(|r| r.0 == leaf) {
        let Some((_, ids)) = PACKED.iter().find(|r| r.0 == leaf) else {
            return Some(format!(
                "没有子字段 {leaf} 的对应参数，请核对解析函数并更新 {TABLE} 的 PACKED"
            ));
        };
        *ids
    } else {
        std::slice::from_ref(&arg)
    };
    for &arg in args {
        if !d.cli[path].contains(arg) {
            return Some(format!("缺少参数 {arg}"));
        }
        if !value.is_empty() && !accepts(&d.tree, path, arg, value) {
            return Some(format!("参数 {arg} 不接受可选值 {value}，请核对解析函数"));
        }
    }
    None
}

fn problems(d: &Inputs) -> Vec<String> {
    let mut out = vec![];
    macro_rules! issue {
        ($($arg:tt)*) => { out.push(format!($($arg)*)) };
    }
    for field in &d.packed {
        if !d.fields["CreateTodoInput"].contains(field)
            && !d.fields["CreateSpecialDayInput"].contains(field)
        {
            issue!("【PACKED 过期】{field} 已不存在，请更新 {TABLE}。");
        }
    }
    for field in ["kind", "color", "reminders", "schedule", "remind_alarm"] {
        if !d.todo_card.contains(field) {
            issue!("【缺确认卡片字段】todo.create 缺少 {field}，请核对 crates/dashboard-core/src/actions/write.rs。");
        }
    }
    let mut readonly = d.readonly.clone();
    for &(entity, inputs, module, prefix) in ENTITIES {
        for field in &d.fields[entity] {
            if entity == "Todo" && field.starts_with("schedule.") {
                continue;
            }
            let key = format!("{entity}.{field}");
            let path = format!("{prefix}{field}");
            let writable = inputs.iter().any(|i| d.fields[i].contains(&path));
            if !writable && !readonly.remove(&key) {
                let inputs = inputs.join(" 或 ");
                issue!("【领域字段未接入】{key} 没有输入入口。请在 crates/dashboard-core/src/{module}_service.rs 的 {inputs} 补上「{path}」。确实只读时，请在 {TABLE} 的 READ_ONLY 写明理由。");
            }
        }
    }
    for key in readonly {
        issue!("【只读名单过期】{key} 已不存在或已可写，请从 {TABLE} 的 READ_ONLY 删除。");
    }
    let mut classic: BTreeSet<_> = CLASSIC.split_whitespace().collect();
    let mut registered = BTreeSet::new();
    let mut modern = BTreeSet::new();
    for path in &d.handlers {
        let cmd = path.rsplit("::").next().unwrap();
        registered.insert(cmd);
        if path.contains("::") && !path.starts_with("plugin_import::") {
            modern.insert(cmd);
        } else if !classic.remove(path.as_str()) {
            issue!("【名单外命令】{path} 未列入 {TABLE} 经典名单，请在 {LIB} 使用模块前缀并补上对应表。");
        }
    }
    for path in classic {
        issue!("【经典名单过期】{LIB} 未登记 {path}，请更新 {TABLE}。");
    }
    for file in &d.dynamic {
        issue!("【动态命令】请在 {file} 把 invoke 的第一个参数改为字符串字面量。");
    }
    for (cmd, file) in &d.calls {
        if !registered.contains(cmd.as_str()) {
            issue!("【未登记】{file} 调用了 {cmd}，请在 {LIB} 的 generate_handler! 登记。");
        } else if !modern.contains(cmd.as_str()) {
            issue!("【经典命令】{file} 已调用 {cmd}，请从 {TABLE} 经典名单移到对应表。");
        }
    }
    for (desktop, core) in [
        ("CreateParams", "CreateSpecialDayInput"),
        ("EditPatch", "EditSpecialDay"),
    ] {
        let diff = d.fields[desktop].symmetric_difference(&d.fields[core]);
        for key in diff.filter(|k| !k.contains(['.', '='])) {
            issue!("【特殊日输入不一致】请核对 {SPECIAL} 的 {desktop} 与 crates/dashboard-core/src/special_day_service.rs 的 {core} 字段「{key}」。");
        }
    }
    let has = |a, b| modern.contains(a) && modern.contains(b);
    for field in &d.fields["TodoFormValue"] {
        let create = d.fields["CreateTodoInput"].contains(field);
        let valid = match field.as_str() {
            "images" => has("todo_attach_image_bytes", "todo_detach"),
            "links" => create && has("todo_attach_link", "todo_detach"),
            "children" => create && has("todo_create", "todo_set_deleted"),
            _ => create && d.fields["EditTodo"].contains(field),
        };
        if !valid {
            issue!("【表单未接入】TodoFormValue 的「{field}」缺少对应项。请核对 crates/dashboard-core/src/todo_service.rs 的新建和编辑输入，或在 {TABLE} 对应附件、子任务命令。");
        }
    }
    for field in &d.fields["DayFormValue"] {
        let key = match field.as_str() {
            "title" => "name",
            "date" => "day",
            "remind" => "reminders",
            f => f,
        };
        if !d.fields["CreateSpecialDayInput"].contains(key)
            || (key != "kind" && !d.fields["EditSpecialDay"].contains(key))
        {
            issue!("【表单未接入】DayFormValue 的「{field}」缺少对应项。请核对 {SPECIAL} 的输入或在 {TABLE} 补上改名。");
        }
    }

    // 只消费真正缺失的层，剩下的例外即为键失效或已接入。
    let mut exceptions = HashSet::new();
    for e in &d.exceptions {
        let (reason, title, keys, layer) = (e.reason, e.title, e.keys, e.layer);
        if reason.chars().filter(|c| !c.is_whitespace()).count() < 6 {
            issue!("【例外理由不足】请在 {EXCEPTIONS} 给「{title}」{keys:?} 写至少 6 个字的理由。");
        }
        for &key in keys {
            if !exceptions.insert((key.to_owned(), layer)) {
                issue!("【重复例外】请在 {EXCEPTIONS} 删去 {key} 在 {layer:?} 层的重复登记。");
            }
        }
    }
    let mut used = BTreeSet::new();
    let mut known: Names = modern.iter().map(|cmd| cmd.to_string()).collect();
    let missing =
        |key: &str| format!("确实不开放时，请在 {EXCEPTIONS} 登记 \"{key}\" 并写明理由。");
    for binding in ROUTES {
        let (cmds, cli, action, input, renames) = *binding;
        for cmd in cmds.split_whitespace() {
            if !modern.remove(cmd) {
                issue!("【对应表过期】{cmd} 未在 {LIB} 登记或重复映射，请核对 {TABLE}。");
            }
            let fields = d.fields.get(input);
            if !input.is_empty() && fields.is_none() {
                issue!("【输入不存在】{cmd} 的 {input} 未取到，请核对 {TABLE}。");
            }
            for &(field, _, _) in renames {
                if !fields.is_some_and(|s| s.contains(field)) {
                    issue!("【改名过期】{input} 没有「{field}」，请更新 {TABLE} 的 {cmd}。");
                }
            }
            let fields = fields.filter(|_| known.contains(cmd));
            known.extend(fields.into_iter().flatten().map(|f| format!("{cmd}.{f}")));
            let family = cli.split_whitespace().next().unwrap_or("assistant");
            let group = family.replace('-', "_");
            let file = format!("apps/cli/src/{group}_cmd.rs");
            for (layer, name, routes, source, params) in [
                (Cli, "命令行", cli, file.as_str(), &d.cli),
                (Assistant, "助手", action, ACTIONS, &d.actions),
            ] {
                if routes.is_empty() {
                    if known.contains(cmd) && !exceptions.remove(&(cmd.to_owned(), layer)) {
                        issue!("【缺{name}】桌面命令 {cmd} 未接入，请在 {source} 实现并更新 {TABLE}。{}", missing(cmd));
                    }
                    continue;
                }
                if routes == "@prompt" {
                    if !d.model_in_prompt {
                        issue!("【缺助手】{cmd} 的当前模型和思考强度须写入 {PROMPT}。");
                    }
                    continue;
                }
                for route in routes.split('|') {
                    let (path, required) = route.split_once(':').unwrap_or((route, ""));
                    if layer == Assistant {
                        used.insert(path);
                    }
                    let Some(args) = params.get(path) else {
                        issue!("【缺{name}】{cmd} 对应的 {path} 不存在，请在 {source} 补齐或修正 {TABLE}。{}", missing(cmd));
                        continue;
                    };
                    for key in required.split_whitespace().filter(|k| !args.contains(*k)) {
                        issue!("【缺{name}】{cmd} 对应的 {path} 缺少「{key}」，请在 {source} 补齐或修正 {TABLE}。{}", missing(cmd));
                    }
                    for field in fields.into_iter().flatten() {
                        let key = format!("{cmd}.{field}");
                        let label = d.labels.get(action).copied().unwrap_or(input);
                        let Some(reason) = gap(d, binding, field, layer, path) else {
                            continue;
                        };
                        if !exceptions.remove(&(key.clone(), layer)) {
                            issue!("【缺{name}】{label}的「{field}」（桌面命令 {cmd}）：{path} {reason}。请在 {source} 补齐。{}", missing(&key));
                        }
                    }
                }
            }
        }
    }
    for cmd in modern {
        issue!("【缺对应表】桌面命令 {cmd} 已登记，请在 {TABLE} 补上子命令和动作，不开放的层在 {EXCEPTIONS} 写明理由。");
    }
    for (key, layer) in exceptions {
        let why = if known.contains(&key) {
            "例外过期，已接入"
        } else {
            "例外键不存在"
        };
        issue!("【{why}】{key}（{layer:?}），请核对并删除 {EXCEPTIONS} 中的失效登记。");
    }
    for action in d.actions.keys() {
        let exempt = matches!(d.categories.get(action), Some(&"link" | &"sensitive"));
        if !exempt && !used.contains(action.as_str()) && action != "capabilities.list" {
            issue!("【动作未引用】{ACTIONS} 的 {action} 没有桌面命令对应，请补入 {TABLE}。");
        }
    }
    out.sort();
    out
}

// 自测
#[test]
fn real_coverage() {
    let data = inputs();
    let errors = problems(&data);
    assert!(errors.is_empty(), "\n{}", errors.join("\n"));
    assert!(!data.calls.is_empty(), "{TABLE} 未取到 invoke 调用");
}

#[test]
fn scanner_coverage() {
    let mut d = Inputs::default();
    let src = r#"// invoke("comment")
        invoke<Promise<{result: Array<{ ok: boolean }> }>>
            ('nested', {}); invoke("plain");
        invoke(variable); invoke<string>("prefix" + name);"#;
    calls(src, "test.ts", &mut d);
    assert_eq!(d.calls.keys().collect::<Vec<_>>(), ["nested", "plain"]);
    assert_eq!(d.dynamic, ["test.ts", "test.ts"]);
    let commands = handlers("generate_handler![#[cfg(any(a,b))] foo::bar, baz]");
    assert_eq!(commands, Names::from(["foo::bar".into(), "baz".into()]));
}

#[test]
fn broken_coverage() {
    let real = inputs();
    macro_rules! check {
        ($d:ident, $change:expr => $(($kind:expr, $key:expr, $file:expr)),+) => {{
            let mut $d = real.clone();
            $change;
            let errors = problems(&$d);
            let expected = [$(($kind, $key, $file)),+];
            assert_eq!(errors.len(), expected.len(), "{errors:#?}");
            for (kind, key, file) in expected {
                assert!(errors.iter().any(|e| e.contains(kind) && e.contains(key) && e.contains(file)),
                    "应含 {kind} {key} {file}，实际 {errors:#?}");
            }
        }};
    }
    let todo = "apps/cli/src/todo_cmd.rs";
    let core = "crates/dashboard-core/src/todo_service.rs";
    check!(d, d.packed.insert("schedule.start.period".into()) => ("PACKED 过期","schedule.start.period",TABLE));
    check!(d, d.todo_card.remove("reminders") => ("缺确认卡片字段","reminders","actions/write.rs"));
    check!(d, d.actions.get_mut("todo.list").unwrap().remove("kind=event") => ("缺助手","kind=event",ACTIONS));
    check!(d, d.fields.get_mut("CreateTodoInput").unwrap().insert("schedule.start.zone".into())
        => ("缺命令行", "todo_create.schedule.start.zone", todo), ("缺助手", "todo_create.schedule.start.zone", ACTIONS));
    check!(d, d.fields.get_mut("CreateTodoInput").unwrap().insert("repeat=biweekly".into())
        => ("缺命令行", "todo_create.repeat=biweekly", todo), ("缺助手", "todo_create.repeat=biweekly", ACTIONS));
    check!(d, d.fields.get_mut("EditTodo").unwrap().insert("schedule.start.period=noon".into())
        => ("缺命令行", "todo_edit.schedule.start.period=noon", todo), ("缺助手", "todo_edit.schedule.start.period=noon", ACTIONS));
    check!(d, d.actions.get_mut("todo.create").unwrap().remove("repeat=daily") => ("缺助手", "todo_create.repeat=daily", ACTIONS));
    check!(d, d.actions.get_mut("todo.update").unwrap().remove("kind=event")
        => ("缺助手", "todo_edit.kind=event", ACTIONS));
    check!(d, d.actions.get_mut("todo.create").unwrap().remove("kind")
        => ("缺助手", "todo_create.kind", ACTIONS));
    check!(d, d.cli.get_mut("todo add").unwrap().remove("color")
        => ("缺命令行", "todo_create.color", todo));
    check!(d, d.actions.get_mut("special_day.update").unwrap().remove("reminders.time") => ("缺助手", "special_day_edit.reminders.time", ACTIONS));
    check!(d, d.fields.get_mut("Todo").unwrap().insert("priority".into()) => ("领域字段未接入", "Todo.priority", core));
    check!(d, d.fields.get_mut("Schedule").unwrap().insert("zone".into()) => ("领域字段未接入", "Schedule.zone", core));
    check!(d, d.readonly.insert("Tag.ghost".into()) => ("只读名单过期", "Tag.ghost", TABLE));
    check!(d, {
        d.fields.get_mut("EditTodo").unwrap().insert("repeat=biweekly".into());
        d.exceptions.push(Exception { keys: &["todo_edit.repeat=biweekly"], layer: Assistant, ..d.exceptions[0] });
    } => ("缺命令行", "todo_edit.repeat=biweekly", todo));
    check!(d, d.handlers.remove("todo_commands::tag_edit")
        => ("对应表过期", "tag_edit", TABLE), ("例外键不存在", "tag_edit.sort_order", EXCEPTIONS));
    check!(d, d.actions.get_mut("todo.create").unwrap().remove("reminders") => ("缺助手", "todo_create.reminders", ACTIONS));
    check!(d, d.cli.get_mut("todo add").unwrap().remove("remind") => ("缺命令行", "缺少参数 remind", todo));
    check!(d, d.fields.get_mut("CreateTodoInput").unwrap().insert("priority".into())
        => ("缺命令行", "priority", todo), ("缺助手", "priority", ACTIONS));
    check!(d, d.fields.get_mut("TodoFormValue").unwrap().insert("pinned".into()) => ("表单未接入", "pinned", TABLE));
    check!(d, d.handlers.insert("todo_commands::todo_pin".into()) => ("缺对应表", "todo_pin", TABLE));
    check!(d, d.handlers.insert("todo_pin".into()) => ("名单外命令", "todo_pin", TABLE));
    check!(d, d.calls.insert("todo_unknown".into(), "api.ts".into()) => ("未登记", "todo_unknown", LIB));
    check!(d, d.exceptions[0].reason = "" => ("例外理由不足", real.exceptions[0].title, EXCEPTIONS));
    check!(d, d.actions.get_mut("todo.update").unwrap().insert("sort_order".into()) => ("例外过期", "todo_edit.sort_order", EXCEPTIONS));
    check!(d, d.fields.get_mut("preferences").unwrap().insert("locale".into())
        => ("缺命令行", "locale", "apps/cli/src/settings_cmd.rs"), ("缺助手", "locale", ACTIONS));
    check!(d, d.exceptions.retain(|e| !e.keys.contains(&"todo_detach")) => ("缺助手", "todo_detach", ACTIONS));
    check!(d, d.exceptions.push(Exception { keys: &["ghost"], ..real.exceptions[0] }) => ("例外键不存在", "ghost", EXCEPTIONS));
    check!(d, d.exceptions.push(Exception { keys: &["todo_detach"], layer: Assistant, ..real.exceptions[0] })
        => ("重复例外", "todo_detach", EXCEPTIONS));
    check!(d, d.fields.get_mut("EditPatch").unwrap().insert("ghost".into()) => ("特殊日输入不一致", "ghost", SPECIAL));
    check!(d, d.cli.remove("todo show") => ("缺命令行", "todo show", todo));
    check!(d, d.actions.remove("todo.show") => ("缺助手", "todo.show", ACTIONS));
    check!(d, d.actions.insert("todo.pin".into(), Names::new()) => ("动作未引用", "todo.pin", TABLE));
}

#[test]
fn i13_split_cli_bindings() {
    let mut d = inputs();
    assert!(!PACKED
        .iter()
        .any(|(field, _)| *field == "schedule.start.period"));
    for path in ["todo add", "todo edit"] {
        for arg in ["kind", "color", "due", "remind", "no_remind"] {
            assert!(d.cli[path].contains(arg), "{path} 缺少 {arg}");
        }
        for arg in ["color", "due", "end", "remind"] {
            assert!(d.cli.get_mut(path).unwrap().remove(arg));
            let errors = problems(&d);
            assert!(
                errors
                    .iter()
                    .any(|e| e.contains(&format!("{path} 缺少参数 {arg}"))),
                "{errors:#?}"
            );
            d.cli.get_mut(path).unwrap().insert(arg.into());
        }
    }
    assert!(d.cli["todo list"].contains("kind"));
}

#[test]
fn j12_split_assistant_bindings() {
    let data = inputs();
    for action in ["todo.create", "todo.update", "todo.list"] {
        for key in ["kind", "kind=todo", "kind=event"] {
            assert!(data.actions[action].contains(key), "{action} 缺少 {key}");
        }
    }
    assert!(data.actions["open.new"].contains("type=event"));
    for (field, _) in PACKED {
        assert!(
            data.fields["CreateTodoInput"].contains(*field)
                || data.fields["CreateSpecialDayInput"].contains(*field),
            "PACKED 过期 {field}"
        );
    }
}

#[test]
fn system_coverage_tracks_each_binding() {
    let real = inputs();
    for (path,param,cli,commands) in [
        ("connector links","",true,"system_export_status system_export_item system_export_preview system_todo_withdraw_preview system_days_preview system_export_sync system_export_decide system_export_rewrite system_export_restore system_export_revert system_calendar_convert system_calendar_keep_original system_calendar_edit system_calendar_delete system_calendar_confirm_delete"),
        ("reminder upcoming","limit",true,"reminder_status reminder_refresh reminder_take_missed"),
        ("system_calendar.edit","target",false,"system_calendar_edit"),
        ("system_calendar.delete","targets",false,"system_calendar_delete system_calendar_confirm_delete"),
        ("system_calendar.to_todo","targets",false,"system_calendar_convert system_calendar_keep_original"),
        ("system_calendar.export","targets",false,"system_export_preview system_todo_withdraw_preview system_days_preview system_export_sync system_export_decide system_export_rewrite system_export_restore system_export_revert"),
    ]{
        let mut d=real.clone();
        let layer=if cli{&mut d.cli}else{&mut d.actions};
        if param.is_empty(){assert!(layer.remove(path).is_some());}
        else{assert!(layer.get_mut(path).unwrap().remove(param));}
        let errors=problems(&d);
        assert_eq!(errors.len(),commands.split_whitespace().count(),"{errors:?}");
        for cmd in commands.split_whitespace(){
            assert!(errors.iter().any(|e|e.contains(cmd)&&e.contains(path)&&e.contains(param)),"{cmd} {errors:?}");
        }
    }
}

#[test]
fn r025_b8_coverage_reminders_are_optional_on_create() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    dashboard_storage::migrate(&db).unwrap();
    let brief = dashboard_core::assistant_service::todo_brief(&db).unwrap();
    let proposal = dashboard_core::assistant_service::propose(
        &db,
        &actions::new_refs(&brief),
        serde_json::json!({"actions":[{"action":"todo.create","args":{"title":"覆盖检查","schedule":{"end":{"day":"2099-01-01"}}}}]}),
    ).unwrap();
    let actions::Proposal::Card(card) = proposal.proposal else {
        panic!("缺确认卡片")
    };
    let item = &card.payload().items()[0];
    assert!(item.args.get("reminders").is_none());
    assert!(!item.fields.iter().any(|f| f.key == "reminders"));
}
