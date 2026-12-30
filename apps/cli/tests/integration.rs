//! 端到端链路验证（对应设计文档 §31）：
//!
//! 链路一：CLI 创建 Task → SQLite → Core 能读取（= GUI 视角）
//! 链路二：Core/GUI 创建 Task → SQLite → CLI --json 能读取
//! 链路三：AI 视角：--json 信封稳定、exit code 正确
//!
//! 运行方式：`cargo test -p dashboard-cli`

use std::path::PathBuf;
use std::process::Command;

use serde_json::Value;
use tempfile::TempDir;

struct Env {
    _dir: TempDir,
    db_path: PathBuf,
    snap_path: PathBuf,
    plugins_dir: PathBuf,
}

impl Env {
    fn new() -> Self {
        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("dashboard.db");
        let snap_path = dir.path().join("widget-snapshot.json");
        let plugins_dir = dir.path().join("plugins");
        Self {
            _dir: dir,
            db_path,
            snap_path,
            plugins_dir,
        }
    }

    fn output(&self, args: &[&str]) -> std::process::Output {
        Command::new(env!("CARGO_BIN_EXE_dashboard"))
            .args(args)
            .env("DASHBOARD_DB_PATH", &self.db_path)
            .env("DASHBOARD_WIDGET_SNAPSHOT_PATH", &self.snap_path)
            .env("DASHBOARD_PLUGINS_DIR", &self.plugins_dir)
            .output()
            .expect("run cli")
    }

    fn cli(&self, args: &[&str]) -> (i32, String) {
        let out = self.output(args);
        (
            out.status.code().unwrap_or(-1),
            String::from_utf8_lossy(&out.stdout).to_string(),
        )
    }

    /// 在测试插件目录里写一个插件（manifest.json + main.js）。
    fn write_plugin(&self, dir_name: &str, manifest_json: &str, entry_js: &str) {
        let p = self.plugins_dir.join(dir_name);
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("manifest.json"), manifest_json).unwrap();
        std::fs::write(p.join("main.js"), entry_js).unwrap();
    }

    /// 模拟 GUI / AI 直接调用 Core（与 Tauri Command 完全相同的代码路径）。
    /// 注意使用显式路径，避免依赖进程级环境变量（测试并行安全）。
    fn core_conn(&self) -> rusqlite::Connection {
        dashboard_storage::open(&self.db_path).unwrap()
    }

    fn core_create_task(&self, title: &str) -> dashboard_domain::Task {
        let conn = self.core_conn();
        let input = dashboard_core::task_service::CreateTaskInput {
            title: title.to_string(),
            ..Default::default()
        };
        dashboard_core::task_service::create_task(&conn, &input, dashboard_domain::Actor::User)
            .unwrap()
    }

    fn today_str() -> String {
        chrono::Local::now().format("%Y-%m-%d").to_string()
    }
}

#[test]
fn chain_cli_create_then_core_read() {
    let env = Env::new();
    let (code, out) = env.cli(&["task", "create", "--title", "CLI 建的任务", "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["success"], true);
    let id = v["data"]["id"].as_str().unwrap().to_string();

    // GUI（Core）视角能读到
    let conn = env.core_conn();
    let q = dashboard_storage::task_repo::TaskQuery::with_limit(100);
    let tasks = dashboard_core::task_service::list_tasks(&conn, &q).unwrap();
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0].id, id);
    assert_eq!(tasks[0].title, "CLI 建的任务");
}

#[test]
fn chain_task_priority_flags() {
    let env = Env::new();
    // create --priority 4
    let (code, out) = env.cli(&[
        "task",
        "create",
        "--title",
        "带星级",
        "--priority",
        "4",
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["priority"], 4);
    assert_eq!(v["meta"]["schema_version"], "21");
    let id = v["data"]["id"].as_str().unwrap().to_string();

    // update --priority 2
    let (code, out) = env.cli(&["task", "update", &id, "--priority", "2", "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["priority"], 2);

    // 越界拒绝：exit code 2（参数错误）
    let (code, _out) = env.cli(&["task", "update", &id, "--priority", "9", "--json"]);
    assert_eq!(code, 2, "priority=9 应报参数错误");

    // task list 按星级降序
    env.cli(&[
        "task",
        "create",
        "--title",
        "高星",
        "--priority",
        "5",
        "--json",
    ]);
    let (code, out) = env.cli(&["task", "list", "--json"]);
    assert_eq!(code, 0);
    let v: Value = serde_json::from_str(&out).unwrap();
    let items = v["data"].as_array().unwrap();
    assert_eq!(items[0]["priority"], 5);
    assert_eq!(items[0]["title"], "高星");
}

#[test]
fn chain_core_create_then_cli_read_json() {
    let env = Env::new();
    let task = env.core_create_task("GUI 建的任务");

    let (code, out) = env.cli(&["task", "list", "--json"]);
    assert_eq!(code, 0);
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["success"], true);
    assert_eq!(v["meta"]["schema_version"], "21");
    let items = v["data"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], task.id.as_str());
    assert_eq!(items[0]["title"], "GUI 建的任务");
    // 协议字段稳定性抽查
    assert!(items[0].get("status").is_some());
}

#[test]
fn chain_checkin_then_core_read() {
    let env = Env::new();
    let task = env.core_create_task("打卡任务");

    // CLI 打卡（模拟 AI 通过 CLI 操作），幂等键重放不重复计数
    let (code, _) = env.cli(&["task", "checkin", &task.id, "--operation-id", "op_test_1"]);
    assert_eq!(code, 0);
    let (code, _) = env.cli(&["task", "checkin", &task.id, "--operation-id", "op_test_1"]);
    assert_eq!(code, 0);

    // GUI（Core）视角看到今日 count=1 且已完成（默认目标 1）
    let conn = env.core_conn();
    let v = dashboard_core::checkin_service::task_day_view(&conn, &task.id).unwrap();
    assert_eq!(v.count, 1);
    assert_eq!(v.state, "completed");
}

#[test]
fn chain_complete_compat_deprecated() {
    let env = Env::new();
    let task = env.core_create_task("兼容任务");
    let (code, out) = env.cli(&["task", "complete", &task.id, "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["deprecated"], true);
    assert_eq!(v["data"]["task_day"]["state"], "completed");
}

#[test]
fn chain_library_create_move_archive() {
    let env = Env::new();
    let today = Env::today_str();
    // 创建纪念日重要日
    let (code, out) = env.cli(&[
        "library",
        "create",
        "--title",
        "健身年",
        "--kind",
        "anniversary",
        "--anchor",
        &today,
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    let lib_id = v["data"]["id"].as_str().unwrap().to_string();
    assert!(lib_id.starts_with("dlb_"));

    // 建任务并移入
    let (code, out) = env.cli(&[
        "task", "create", "--title", "深蹲", "--target", "3", "--unit", "组", "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    let task_id = v["data"]["id"].as_str().unwrap().to_string();
    let (code, out) = env.cli(&["task", "move", &task_id, "--library", &lib_id, "--json"]);
    assert_eq!(code, 0, "{out}");

    // 重要日 show：直属任务 1 个
    let (code, out) = env.cli(&["library", "show", &lib_id, "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(v["data"]["day_info"]["day_count"], 1);

    // 归档 detach
    let (code, out) = env.cli(&["library", "archive", &lib_id, "--mode", "detach", "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["status"], "archived");

    // 任务已转独立
    let conn = env.core_conn();
    let view = dashboard_core::checkin_service::task_day_view(&conn, &task_id).unwrap();
    assert!(view.library_id.is_none());
}

#[test]
fn chain_project_update_roundtrip() {
    let env = Env::new();
    let (code, out) = env.cli(&[
        "project",
        "create",
        "--name",
        "旧名字",
        "--description",
        "旧描述",
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    let id = v["data"]["id"].as_str().unwrap().to_string();

    // 重命名 + 改描述
    let (code, out) = env.cli(&[
        "project",
        "update",
        &id,
        "--name",
        "新名字",
        "--description",
        "新描述",
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["name"], "新名字");
    assert_eq!(v["data"]["description"], "新描述");

    // GUI（Core）视角读到新名字，且审计有 project.update
    let conn = env.core_conn();
    let p = dashboard_core::project_service::get_project(&conn, &id).unwrap();
    assert_eq!(p.name, "新名字");
    assert_eq!(p.description, "新描述");

    // 参数校验：空名字 / 不给任何字段 → exit code 2
    let (code, _) = env.cli(&["project", "update", &id, "--name", "  "]);
    assert_eq!(code, 2);
    let (code, _) = env.cli(&["project", "update", &id]);
    assert_eq!(code, 2);
}

#[test]
fn ai_error_protocol_not_found_exit_code_3() {
    let env = Env::new();
    let (code, out) = env.cli(&["task", "show", "tsk_does_not_exist", "--json"]);
    assert_eq!(code, 3);
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["success"], false);
    assert_eq!(v["error"]["code"], "not_found");
    assert_eq!(v["meta"]["schema_version"], "21");
}

#[test]
fn context_today_envelope_and_snapshot_file() {
    let env = Env::new();
    let today = Env::today_str();
    let _ = today; // 日期边界由 core 单测覆盖，这里只验证链路
    let (code, out) = env.cli(&["task", "create", "--title", "今日任务", "--json"]);
    assert_eq!(code, 0, "{out}");

    let (code, out) = env.cli(&["context", "today", "--json"]);
    assert_eq!(code, 0);
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["success"], true);
    assert!(v["data"]["stats"]["task_total"].as_i64().unwrap() >= 1);

    // 任务变更后 Widget Snapshot 文件已生成
    let raw = std::fs::read_to_string(&env.snap_path).unwrap();
    let s: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(s["schema"], "widget.snapshot/v1");
    assert!(s["today"]["task_total"].as_i64().unwrap() >= 1);
}

#[test]
fn dry_run_reports_without_deleting() {
    let env = Env::new();
    let task = env.core_create_task("不要真的删我");

    let (code, out) = env.cli(&["task", "delete", &task.id, "--dry-run"]);
    assert_eq!(code, 0);
    assert!(out.contains("dry-run") || out.contains("将删除"));

    let conn = env.core_conn();
    assert!(dashboard_core::task_service::get_task(&conn, &task.id).is_ok());
}

// ---------------- 插件链路（plugin-system/v1）----------------

/// T4：list 展示磁盘新发现插件（enabled=null）→ enable 自动登记 → disable → 审计齐全。
#[test]
fn plugin_list_enable_disable_roundtrip() {
    let env = Env::new();
    env.write_plugin(
        "com.test.echo",
        r#"{"id":"com.test.echo","name":"Echo","version":"0.1.0","entry":"main.js","api_version":"plugin.protocol/v2"}"#,
        "export function onload() {}",
    );

    // 新发现：已列出但未注册
    let (code, out) = env.cli(&["plugin", "list", "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["success"], true);
    let items = v["data"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], "com.test.echo");
    assert!(items[0]["enabled"].is_null());

    // enable：未注册但磁盘合法 → 自动登记并启用
    let (code, out) = env.cli(&["plugin", "enable", "com.test.echo", "--json"]);
    assert_eq!(code, 0, "{out}");

    let (code, out) = env.cli(&["plugin", "list", "--json"]);
    assert_eq!(code, 0);
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"][0]["enabled"], true);

    // disable
    let (code, out) = env.cli(&["plugin", "disable", "com.test.echo", "--json"]);
    assert_eq!(code, 0, "{out}");
    let conn = env.core_conn();
    let reg = dashboard_core::plugin_service::get_registration(&conn, "com.test.echo").unwrap();
    assert!(!reg.enabled);

    // 审计：register / enable / disable 三条齐全
    let (code, out) = env.cli(&["activity", "--json", "--limit", "50"]);
    assert_eq!(code, 0, "{out}");
    assert!(out.contains("plugin.registered"), "{out}");
    assert!(out.contains("plugin.enable"), "{out}");
    assert!(out.contains("plugin.disable"), "{out}");
}

/// T4：未知插件 id → exit 3 + not_found 信封。
#[test]
fn plugin_unknown_id_exit_code_3() {
    let env = Env::new();
    let (code, out) = env.cli(&["plugin", "disable", "com.missing.thing", "--json"]);
    assert_eq!(code, 3, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["success"], false);
    assert_eq!(v["error"]["code"], "not_found");
    assert_eq!(v["meta"]["schema_version"], "21");
}

/// T4：manifest 非法的目录在 list 中以 error 呈现，不影响整体。
#[test]
fn plugin_list_reports_invalid_manifest() {
    let env = Env::new();
    env.write_plugin("com.test.bad", "{{broken", "// noop");

    let (code, out) = env.cli(&["plugin", "list", "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    let items = v["data"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert!(items[0]["error"].is_string());

    // 非法 manifest 不能通过 enable 混进注册表
    let (code, _) = env.cli(&["plugin", "enable", "com.test.bad", "--json"]);
    assert_eq!(code, 2);
}

/// T4：插件以 Actor::Plugin 调用 core 时审计形态为 plugin:<id>。
#[test]
fn plugin_actor_recorded_in_activity() {
    let env = Env::new();
    let conn = env.core_conn();
    let input = dashboard_core::task_service::CreateTaskInput {
        title: "插件创建的任务".into(),
        ..Default::default()
    };
    let task = dashboard_core::task_service::create_task(
        &conn,
        &input,
        dashboard_domain::Actor::Plugin("com.test.echo".into()),
    )
    .unwrap();
    drop(conn);

    let (code, out) = env.cli(&["activity", "--json", "--limit", "10"]);
    assert_eq!(code, 0);
    assert!(out.contains("plugin:com.test.echo"), "{out}");
    assert_eq!(task.title, "插件创建的任务");
}

/// P3：plugin new 脚手架 → dev 校验 → 重复创建冲突。
#[test]
fn plugin_new_and_dev_roundtrip() {
    let env = Env::new();

    // new：生成脚手架
    let (code, out) = env.cli(&["plugin", "new", "com.test.scaffold", "--json"]);
    assert_eq!(code, 0, "{out}");
    let dir = env.plugins_dir.join("com.test.scaffold");
    assert!(dir.join("manifest.json").is_file());
    assert!(dir.join("main.js").is_file());
    assert!(dir.join("AGENTS.md").is_file());

    // dev：校验通过并输出贡献点统计
    let (code, out) = env.cli(&["plugin", "dev", "com.test.scaffold", "--json"]);
    assert_eq!(code, 0, "{out}");
    assert!(out.contains("today_cards"), "{out}");

    let (code, out) = env.cli(&[
        "plugin",
        "new",
        "com.test.ts-scaffold",
        "--template",
        "ts",
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let ts_dir = env.plugins_dir.join("com.test.ts-scaffold");
    assert!(ts_dir.join("main.ts").is_file());
    assert!(ts_dir.join("vendor/plugin-sdk/src/index.ts").is_file());
    assert!(ts_dir.join("package.json").is_file());

    // 重复 new → 冲突（exit 5）
    let (code, out) = env.cli(&["plugin", "new", "com.test.scaffold", "--json"]);
    assert_eq!(code, 5, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["error"]["code"], "conflict");

    // dev 指向不存在的插件 → exit 3
    let (code, _) = env.cli(&["plugin", "dev", "com.test.missing", "--json"]);
    assert_eq!(code, 3);
}

#[test]
fn plugin_pack_install_and_rollback_roundtrip() {
    let env = Env::new();
    let (code, out) = env.cli(&["plugin", "new", "com.test.package", "--json"]);
    assert_eq!(code, 0, "{out}");
    let archive = env._dir.path().join("com.test.package.zip");
    let archive_arg = archive.to_string_lossy().to_string();
    let (code, out) = env.cli(&[
        "plugin",
        "pack",
        "com.test.package",
        "--output",
        &archive_arg,
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    assert!(archive.is_file());
    let (code, _) = env.cli(&[
        "plugin",
        "install",
        &archive_arg,
        "--sha256",
        "00",
        "--json",
    ]);
    assert_eq!(code, 2);
    let (code, out) = env.cli(&["plugin", "install", &archive_arg, "--json"]);
    assert_eq!(code, 0, "{out}");
    assert!(env
        .plugins_dir
        .join("com.test.package")
        .join("manifest.json")
        .is_file());
    let (code, out) = env.cli(&["plugin", "rollback", "com.test.package", "--json"]);
    assert_eq!(code, 0, "{out}");
}

#[test]
fn chain_task_recurrence() {
    let env = Env::new();
    let today = Env::today_str();
    let wd = {
        use chrono::Datelike;
        let d = chrono::NaiveDate::parse_from_str(&today, "%Y-%m-%d").unwrap();
        d.weekday().number_from_monday() // ISO 1..7
    };
    let off_day = (wd % 7) + 1; // 必不等于今天

    // 1) weekly 含今天：创建即 JSON 带 recurrence，打卡成功
    let (code, out) = env.cli(&[
        "task",
        "create",
        "--title",
        "每周打卡",
        "--recurrence",
        "weekly",
        "--weekdays",
        &wd.to_string(),
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["recurrence"]["kind"], "weekly");
    assert_eq!(v["meta"]["schema_version"], "21");
    let id_on = v["data"]["id"].as_str().unwrap().to_string();
    let (code, out) = env.cli(&["task", "checkin", &id_on, "--json"]);
    assert_eq!(code, 0, "{out}");

    // 2) weekly 不含今天：Today 列表排除，checkin 拒绝（Validation → exit 2）
    let (code, out) = env.cli(&[
        "task",
        "create",
        "--title",
        "周外打卡",
        "--recurrence",
        "weekly",
        "--weekdays",
        &off_day.to_string(),
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    let id_off = v["data"]["id"].as_str().unwrap().to_string();
    let (code, out) = env.cli(&["task", "checkin", &id_off, "--json"]);
    assert_eq!(code, 2, "{out}");
    assert!(out.contains("今天不适用"));
    let (code, out) = env.cli(&["context", "today", "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    let in_today = v["data"]["today_tasks"]
        .as_array()
        .unwrap()
        .iter()
        .any(|x| x["task"]["id"] == id_off.as_str());
    assert!(!in_today);

    // 3) 一次性任务：达标即自动归档，历史保留
    let (code, out) = env.cli(&[
        "task",
        "create",
        "--title",
        "一次性事项",
        "--recurrence",
        "once",
        "--json",
    ]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    let id_once = v["data"]["id"].as_str().unwrap().to_string();
    let (code, out) = env.cli(&["task", "checkin", &id_once, "--json"]);
    assert_eq!(code, 0, "{out}");
    let (code, out) = env.cli(&["task", "show", &id_once, "--json"]);
    assert_eq!(code, 0, "{out}");
    let v: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(v["data"]["task"]["status"], "archived");
    assert_eq!(v["data"]["count"], 1);

    // 4) 非法循环参数：weekly 缺 --weekdays → exit 2
    let (code, _) = env.cli(&[
        "task",
        "create",
        "--title",
        "坏参数",
        "--recurrence",
        "weekly",
        "--json",
    ]);
    assert_eq!(code, 2);
    let (code, _) = env.cli(&[
        "task",
        "create",
        "--title",
        "坏参数",
        "--recurrence",
        "nope",
        "--json",
    ]);
    assert_eq!(code, 2);
}

#[test]
fn plugin_install_default_off_metadata_upgrade_rollback_and_safe_mode() {
    let env = Env::new();
    let id = "com.test.release";
    assert_eq!(env.cli(&["plugin", "new", id, "--json"]).0, 0);
    let archive = env._dir.path().join("release.zip");
    let archive = archive.to_str().unwrap();
    assert_eq!(
        env.cli(&["plugin", "pack", id, "--output", archive, "--json"])
            .0,
        0
    );
    assert_eq!(env.cli(&["plugin", "install", archive, "--json"]).0, 0);
    let read = || {
        let (_, raw) = env.cli(&["plugin", "list", "--json"]);
        let v: Value = serde_json::from_str(&raw).unwrap();
        v["data"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == id)
            .unwrap()
            .clone()
    };
    let one = read();
    assert_eq!(one["enabled"], false);
    assert_eq!(one["source"], "zip");
    assert_eq!(one["integrity"], "verified");
    assert!(one["sha256"].is_string());
    assert_eq!(env.cli(&["plugin", "enable", id, "--json"]).0, 0);
    // 已安装包修改后不能重新启用，必须重新安装。
    let manifest = env.plugins_dir.join(id).join("manifest.json");
    let mut m: Value = serde_json::from_slice(&std::fs::read(&manifest).unwrap()).unwrap();
    m["version"] = serde_json::json!("0.2.0");
    std::fs::write(&manifest, m.to_string()).unwrap();
    assert_eq!(env.cli(&["plugin", "enable", id, "--json"]).0, 4);
    // 从独立来源升级，使旧版本备份保持正确的摘要。
    std::fs::write(&manifest, m.to_string().replace("0.2.0", "0.0.3")).unwrap();
    let source = env._dir.path().join(id);
    std::fs::create_dir(&source).unwrap();
    std::fs::write(source.join("manifest.json"), m.to_string()).unwrap();
    std::fs::write(source.join("main.js"), "export function onload(){}").unwrap();
    // 上面重序列化的 manifest 改变原字节，先恢复原包后再升级。
    assert_eq!(env.cli(&["plugin", "install", archive, "--json"]).0, 0);
    assert_eq!(
        env.cli(&["plugin", "install", source.to_str().unwrap(), "--json"])
            .0,
        0
    );
    let two = read();
    assert_eq!(two["installed_version"], "0.2.0");
    assert_eq!(two["previous_version"], "0.0.3");
    assert_eq!(two["enabled"], false);
    assert_eq!(env.cli(&["plugin", "rollback", id, "--json"]).0, 0);
    let restored = read();
    assert_eq!(restored["version"], "0.0.3");
    assert_eq!(restored["installed_version"], "0.0.3");
    assert_eq!(restored["source"], "zip");
    assert_eq!(restored["sha256"], one["sha256"]);
    assert_eq!(restored["enabled"], false);
    assert_eq!(env.cli(&["plugin", "enable", id, "--json"]).0, 0);
    assert_eq!(env.cli(&["plugin", "safe-mode", "--json"]).0, 0);
    assert_eq!(read()["enabled"], false);
}

#[test]
fn plugin_zip_traversal_symlink_duplicate_and_missing_entry_never_replace() {
    use std::io::Write;
    let env = Env::new();
    let id = "com.test.safe";
    assert_eq!(env.cli(&["plugin", "new", id, "--json"]).0, 0);
    let original = std::fs::read(env.plugins_dir.join(id).join("main.js")).unwrap();
    for scenario in ["traversal", "symlink", "missing", "wrong-root"] {
        let file = env._dir.path().join(format!("{scenario}.zip"));
        let mut w = zip::ZipWriter::new(std::fs::File::create(&file).unwrap());
        let opt = zip::write::SimpleFileOptions::default();
        let root = if scenario == "wrong-root" {
            "com.other"
        } else {
            id
        };
        w.start_file(format!("{root}/manifest.json"), opt).unwrap();
        w.write_all(format!(r#"{{"id":"{id}","name":"S","version":"1.0.0","entry":"main.js","api_version":"plugin.protocol/v2"}}"#).as_bytes()).unwrap();
        match scenario {
            "traversal" => {
                w.start_file("../escape.js", opt).unwrap();
                w.write_all(b"x").unwrap();
            }
            "symlink" => {
                w.add_symlink(format!("{id}/main.js"), "/tmp/outside.js", opt)
                    .unwrap();
            }
            "wrong-root" => {
                w.start_file(format!("{root}/main.js"), opt).unwrap();
                w.write_all(b"x").unwrap();
            }
            _ => {}
        }
        w.finish().unwrap();
        let (code, out) = env.cli(&["plugin", "install", file.to_str().unwrap(), "--json"]);
        assert_ne!(code, 0, "{scenario}: {out}");
        assert_eq!(
            std::fs::read(env.plugins_dir.join(id).join("main.js")).unwrap(),
            original
        );
    }
    assert!(!env._dir.path().join("escape.js").exists());
}

#[test]
fn plugin_pack_relative_path_and_exact_rollback_id() {
    let env = Env::new();
    let id = "com.test.foo";
    assert_eq!(env.cli(&["plugin", "new", id, "--json"]).0, 0);
    let out = Command::new(env!("CARGO_BIN_EXE_dashboard"))
        .current_dir(env._dir.path())
        .env("DASHBOARD_DB_PATH", &env.db_path)
        .env("DASHBOARD_PLUGINS_DIR", &env.plugins_dir)
        .env("DASHBOARD_WIDGET_SNAPSHOT_PATH", &env.snap_path)
        .args(["plugin", "pack", id, "--output", "./relative.zip", "--json"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
    assert!(env._dir.path().join("relative.zip").is_file());
    std::fs::create_dir_all(env.plugins_dir.join(".backups/com.test.foo-other")).unwrap();
    assert_eq!(env.cli(&["plugin", "rollback", id, "--json"]).0, 3);
}

fn todo_json(env: &Env, args: &[&str]) -> Value {
    command_json(env, "todo", args)
}

fn command_json(env: &Env, group: &str, args: &[&str]) -> Value {
    let (code, out) = env.cli(&[&[group][..], args, &["--json"]].concat());
    assert_eq!(code, 0, "{args:?} {out}");
    let body: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(body["meta"]["schema_version"], "21");
    body["data"].clone()
}

#[test]
fn stats_report_completed_and_todo_summary() {
    let env = Env::new();
    let todo = |args: &[&str]| todo_json(&env, args);
    let stats = |args: &[&str]| command_json(&env, "stats", args);
    let today = dashboard_core::context_service::local_today();
    let yesterday = dashboard_core::logical_day::add_days(&today, -1).unwrap();
    let scheduled = todo(&["add", "复习 会计", "--start", &today]);
    let overdue = todo(&["add", "复习 审计", "--start", &yesterday]);
    let undated = todo(&["add", "整理书桌"]);
    todo(&["add", "交报告", "--start", &today]);
    for item in [&scheduled, &overdue, &undated] {
        todo(&["done", item["id"].as_str().unwrap()]);
    }

    for scope in ["week", "month", "year"] {
        let report = stats(&["report", "--scope", scope, "--rolling"]);
        assert_eq!(report["scope"], scope);
        assert_eq!(report["rolling"], true);
        assert_eq!(report["to"], today);
        assert_eq!(report["done_count"], 3);
        assert_eq!(report["on_time_count"], 2);
        assert_eq!(report["late_count"], 1);
        assert_eq!(report["open_count"], 1);
        assert_eq!(report["open_items"][0]["title"], "交报告");
    }
    let past = stats(&["report", "--scope", "month", "--anchor", "2020-02-10"]);
    assert_eq!(past["rolling"], false);
    assert_eq!(past["from"], "2020-02-01");
    assert_eq!(past["to"], "2020-02-29");
    assert!(past["current_streak"].is_null());
    let (code, text) = env.cli(&["stats", "report", "--scope", "week"]);
    assert_eq!(code, 0);
    for part in [
        "完成 3",
        "按时 2",
        "未完成 1",
        "连续",
        "其他 100%",
        "复习 2",
        "交报告",
    ] {
        assert!(text.contains(part), "{text}");
    }

    let items = stats(&["completed", "--from", &today, "--to", &today]);
    let items = items.as_array().unwrap();
    assert_eq!(items.len(), 3);
    for (todo, late_days) in [(&scheduled, 0), (&overdue, 1), (&undated, 0)] {
        let item = items.iter().find(|i| i["id"] == todo["id"]).unwrap();
        assert_eq!(item["completed_day"], today);
        assert_eq!(item["on_time"], late_days == 0);
        assert_eq!(item["late_days"], late_days);
    }
    let days = todo(&["summary", "--from", &yesterday, "--to", &today]);
    assert_eq!(days.as_array().unwrap().len(), 2);
    assert_eq!(days[0]["day"], yesterday);
    assert_eq!(days[1]["day"], today);
    assert_eq!(days[1]["total_count"], 4);
    assert_eq!(days[1]["done_count"], 2);
    assert_eq!(days[1]["has_open"], true);
}

#[test]
fn todo_summary_separates_finished_events_in_text() {
    let env = Env::new();
    let day = "2020-01-02";
    let created = todo_json(
        &env,
        &[
            "add",
            "会议",
            "--start",
            "2020-01-02T09:00",
            "--end",
            "10:00",
        ],
    );
    assert_eq!(created["kind"], "event");
    let args = ["summary", "--from", day, "--to", day];
    let d = &todo_json(&env, &args)[0];
    assert_eq!(d["done_count"], 1);
    assert_eq!(d["ended_event_count"], 1);
    let (code, text) = env.cli(&["todo", "summary", "--from", day, "--to", day]);
    assert_eq!(code, 0);
    assert!(text.contains("待办完成 0/0  日程已结束 1/1"), "{text}");
}

#[test]
fn stats_report_week_start_defaults_to_monday_and_accepts_sunday() {
    let env = Env::new();
    let args = ["report", "--scope", "week", "--anchor", "2024-12-29"];
    let report = |extra: &[&str]| command_json(&env, "stats", &[&args[..], extra].concat());
    let default = report(&[]);
    assert_eq!(default["from"], "2024-12-23");
    assert_eq!(default["to"], "2024-12-29");
    assert_eq!(report(&["--week-start", "monday"]), default);
    let sunday = report(&["--week-start", "sunday"]);
    assert_eq!(sunday["from"], "2024-12-29");
    assert_eq!(sunday["to"], "2025-01-04");
    assert_eq!(sunday["weekday_average"][0]["weekday"], 1);
    assert!(sunday.get("week_start").is_none());
    let (code, _) = env.cli(&[
        "stats",
        "report",
        "--scope",
        "week",
        "--week-start",
        "friday",
    ]);
    assert_eq!(code, 2);
}

#[test]
fn stats_report_rejects_rolling_with_anchor_in_clap() {
    let env = Env::new();
    let (code, out) = env.cli(&[
        "stats",
        "report",
        "--scope",
        "week",
        "--rolling",
        "--anchor",
        "2020-02-10",
        "--json",
    ]);
    assert_eq!(code, 2);
    assert!(out.is_empty());
}

#[test]
fn todo_delete_restore_many_and_literal_search() {
    let env = Env::new();
    let todo = |args: &[&str]| todo_json(&env, args);
    let parent = todo(&["add", "进度汇总"]);
    let pid = parent["id"].as_str().unwrap();
    let child = todo(&["add", "进度 50%", "--parent", pid]);
    let cid = child["id"].as_str().unwrap();
    let hits = todo(&["search", "%"]);
    assert_eq!(hits.as_array().unwrap().len(), 1);
    assert_eq!(hits[0]["id"], cid);
    assert_eq!(
        todo(&["search", "进度", "--limit", "1"])
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(env.cli(&["todo", "search", "进度"]).1.lines().count(), 2);
    let deleted = todo(&["delete-many", cid, pid]);
    assert_eq!(deleted.as_array().unwrap().len(), 1);
    assert_eq!(deleted[0]["id"], pid);
    assert!(deleted[0]["deleted_at"].is_string());
    assert_eq!(todo(&["search", "进度"]), serde_json::json!([]));
    let restored = todo(&["restore-many", pid, cid]);
    assert_eq!(restored.as_array().unwrap().len(), 1);
    assert_eq!(restored[0]["id"], pid);
    assert!(restored[0]["deleted_at"].is_null());
    assert_eq!(todo(&["search", "%"])[0]["id"], cid);
    assert_eq!(todo(&["show", pid])["children"][0]["id"], cid);
}

#[test]
fn todo_missing_id_rolls_back_delete_and_restore_many() {
    let env = Env::new();
    let todo = |args: &[&str]| todo_json(&env, args);
    let a = todo(&["add", "批量一"]);
    let b = todo(&["add", "批量二"]);
    let ids = [a["id"].as_str().unwrap(), b["id"].as_str().unwrap()];
    for verb in ["delete-many", "restore-many"] {
        if verb == "restore-many" {
            todo(&["delete-many", ids[0], ids[1]]);
        }
        let before = todo(&["search", "批量"]);
        assert_eq!(
            before.as_array().unwrap().len(),
            if verb == "delete-many" { 2 } else { 0 }
        );
        let (code, out) = env.cli(&["todo", verb, ids[0], "tdo_missing", ids[1], "--json"]);
        assert_eq!(code, 3, "{out}");
        let body: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(body["meta"]["schema_version"], "21");
        assert_eq!(body["error"]["code"], "not_found");
        assert_eq!(todo(&["search", "批量"]), before);
    }
}

#[test]
fn todo_schedule_forms_replace_and_clear() {
    let env = Env::new();
    let date = "2099-01-02";
    let start = todo_json(&env, &["add", "开始", "--start", date]);
    assert_eq!(start["schedule"]["end"]["day"], date);
    assert!(start["schedule"]["start"].is_null());
    let end = todo_json(&env, &["add", "截止", "--end", "2099-01-02T10:00"]);
    assert_eq!(end["schedule"]["end"]["time"], "10:00");
    assert!(end["schedule"]["start"].is_null());
    let timed = todo_json(
        &env,
        &[
            "add",
            "会议",
            "--start",
            "2099-01-02T15:00",
            "--end",
            "16:00",
            "--location",
            "教室",
            "--remind",
            "16",
        ],
    );
    let id = timed["id"].as_str().unwrap();
    assert_eq!(
        timed["schedule"]["end"],
        serde_json::json!({"day":date,"time":"16:00"})
    );
    assert_eq!(timed["location"], "教室");
    let shown = todo_json(&env, &["show", id]);
    assert_eq!(
        shown["remind_times"],
        serde_json::json!(["2099-01-02T14:44"])
    );
    assert_eq!(shown["effective"]["end"], timed["schedule"]["end"]);
    for key in ["planned_day", "day_inherited", "time", "time_inherited"] {
        assert!(shown.get(key).is_none());
    }
    let all = todo_json(
        &env,
        &[
            "add",
            "全天",
            "--start",
            date,
            "--end",
            "2099-01-03",
            "--all-day",
        ],
    );
    assert_eq!(all["schedule"]["all_day"], true);
    assert_eq!(all["schedule"]["end"]["day"], "2099-01-03");
    assert_eq!(env.cli(&["todo", "edit", id, "--no-schedule"]).0, 2);
    assert_eq!(
        env.cli(&["todo", "move", all["id"].as_str().unwrap(), "--no-date"])
            .0,
        2
    );
    let id = end["id"].as_str().unwrap();
    let edited = todo_json(
        &env,
        &["edit", id, "--end", date, "--no-remind", "--location", ""],
    );
    assert!(edited["schedule"]["start"].is_null());
    assert_eq!(edited["reminders"], serde_json::json!([]));
    assert_eq!(edited["location"], "");
    let cleared = todo_json(&env, &["edit", id, "--no-schedule"]);
    let moved = todo_json(&env, &["move", start["id"].as_str().unwrap(), "--no-date"]);
    let empty = serde_json::json!({"start":null,"end":null,"all_day":false});
    assert_eq!(cleared["schedule"], empty);
    assert_eq!(moved["schedule"], empty);
    assert_eq!(
        todo_json(&env, &["list", "--undated"])
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn todo_undated_completion_and_context() {
    let env = Env::new();
    let t = todo_json(&env, &["add", "整理书桌"]);
    let id = t["id"].as_str().unwrap();
    assert_eq!(
        t["schedule"],
        serde_json::json!({"start":null,"end":null,"all_day":false})
    );
    assert_eq!(todo_json(&env, &["list", "--undated"])[0]["id"], id);
    assert_eq!(todo_json(&env, &["list"])["total_count"], 0);
    assert_eq!(
        command_json(&env, "context", &["today"])["undated_todo_count"],
        1
    );
    assert!(env.cli(&["context", "today"]).1.contains("没有日期 1"));
    assert!(env.cli(&["todo", "show", id]).1.contains("没有日期"));
    let done = todo_json(&env, &["done", id]);
    assert_eq!(done["schedule"], t["schedule"]);
    let today = todo_json(&env, &["list"]);
    assert_eq!(today["day"], done["completed_day"]);
    assert_eq!(today["planned"][0]["id"], id);
    assert_eq!(today["done_count"], 1);
    assert_eq!(
        todo_json(&env, &["list", "--undated"]),
        serde_json::json!([])
    );
}

#[test]
fn todo_rejects_legacy_flags_and_missing_tags() {
    let env = Env::new();
    for verb in ["add", "edit"] {
        for flags in [
            &["--day", "2099-01-02"][..],
            &["--at", "12:00"],
            &["--before", "13:00"],
            &["--period", "morning"],
            &["--no-time"],
        ] {
            let args = [&["todo", verb, "x", "--json"][..], flags].concat();
            let (code, out) = env.cli(&args);
            assert_eq!(code, 2, "{args:?}");
            assert!(out.is_empty(), "{out}");
        }
    }
    let t = todo_json(&env, &["add", "x"]);
    for (verb, target) in [("add", "x"), ("edit", t["id"].as_str().unwrap())] {
        let (code, out) = env.cli(&["todo", verb, target, "--tag", "missing", "--json"]);
        assert_eq!(code, 3);
        assert_eq!(
            serde_json::from_str::<Value>(&out).unwrap()["error"]["code"],
            "not_found"
        );
    }
}

#[test]
fn special_day_cli_lifecycle_home_and_agenda() {
    use serde_json::json;

    let env = Env::new();
    let special = |args: &[&str]| command_json(&env, "special-day", args);
    let today = dashboard_core::context_service::local_today();
    let birthday = special(&[
        "add", "小林", "--kind", "birthday", "--day", &today, "--notes", "蛋糕", "--color",
        "#aabbcc", "--remind", "0@08:00", "--remind", "1@09:00",
    ]);
    let id = birthday["id"].as_str().unwrap();
    assert!(id.starts_with("spd_"));
    let suffix = &id[id.len() - 12..];
    assert_eq!(birthday["color"], "#AABBCC");
    assert_eq!(birthday["repeat"], "yearly");
    assert_eq!(
        birthday["reminders"],
        json!([
            {"days_before":1, "time":"09:00"}, {"days_before":0, "time":"08:00"}
        ])
    );
    let shown = special(&["show", suffix]);
    assert_eq!(shown["source"], "aiolist");
    assert_eq!(shown["source_readonly"], false);
    assert_eq!(shown["id"], id);
    assert_eq!(
        shown["occurrence"],
        json!({"day":today, "days_until":0, "years":0})
    );
    let agenda = todo_json(&env, &["list"]);
    assert_eq!(agenda["special_days"], json!([shown]));
    assert_eq!(agenda["done_count"], 0);
    assert_eq!(agenda["total_count"], 0);
    let (code, text) = env.cli(&["todo", "list"]);
    assert_eq!(code, 0);
    for word in ["特殊日", "小林", "今天", "0 岁", "首页第 1 张"] {
        assert!(text.contains(word), "{text}");
    }

    let edited = special(&["edit", suffix, "--name", "小林生日", "--repeat", "none"]);
    assert_eq!(edited["name"], "小林生日");
    assert_eq!(edited["notes"], "蛋糕");
    assert_eq!(edited["repeat"], "none");
    assert_eq!(edited["reminders"], birthday["reminders"]);
    assert_eq!(
        special(&["edit", id, "--remind", "2@12:00"])["reminders"],
        json!([{"days_before":2, "time":"12:00"}])
    );
    assert_eq!(
        special(&["edit", suffix, "--no-remind"])["reminders"],
        json!([])
    );

    for name in ["甲", "乙", "丙"] {
        special(&[
            "add",
            "--name",
            name,
            "--kind",
            "countdown",
            "--day",
            "2099-12-31",
        ]);
    }
    let list = special(&["list"]);
    let last = list[3]["id"].as_str().unwrap();
    let names = |rows: Value| {
        rows.as_array()
            .unwrap()
            .iter()
            .map(|row| row["name"].clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(names(special(&["home"])), ["小林生日", "甲", "乙"]);
    assert_eq!(
        names(special(&["reorder", last, suffix])),
        ["丙", "小林生日", "甲", "乙"]
    );
    let picked = special(&["set-home", suffix, last]);
    assert_eq!(picked, special(&["home"]));
    assert_eq!(picked[0]["id"], id);
    assert_eq!(picked[1]["id"], last);
    assert_eq!(picked[1]["home_position"], 2);
    assert_eq!(picked[1]["home_rank"], 2);
    let deleted = special(&["delete", suffix, last]);
    assert!(deleted[0]["deleted_at"].is_string());
    assert!(deleted[1]["deleted_at"].is_string());
    assert_eq!(names(special(&["home"])), ["甲", "乙"]);
    let restored = special(&["restore", last, suffix]);
    assert_eq!(restored.as_array().unwrap().len(), 2);
    assert!(restored[0]["deleted_at"].is_null());
    assert_eq!(names(special(&["home"])), ["小林生日", "丙"]);
    assert_eq!(names(special(&["set-home"])), ["丙", "小林生日", "甲"]);
    assert!(special(&["show", suffix])["home_rank"].is_null());
}

#[test]
fn special_day_cli_missing_id_rolls_back_batch() {
    let env = Env::new();
    let special = |args: &[&str]| command_json(&env, "special-day", args);
    for name in ["入职", "毕业"] {
        special(&["add", name, "--kind", "anniversary", "--day", "2020-01-01"]);
    }
    let before = special(&["list"]);
    let first = before[0]["id"].as_str().unwrap();
    let second = before[1]["id"].as_str().unwrap();
    let (code, out) = env.cli(&[
        "special-day",
        "delete",
        first,
        "spd_missing",
        second,
        "--json",
    ]);
    assert_eq!(code, 3, "{out}");
    let body: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(body["meta"]["schema_version"], "21");
    assert_eq!(body["error"]["code"], "not_found");
    assert_eq!(special(&["list"]), before);
}

#[test]
fn special_day_cli_rejects_invalid_reminders() {
    let env = Env::new();
    for invalid in ["31@09:00", "1@24:00"] {
        let (code, out) = env.cli(&[
            "special-day",
            "add",
            "考试",
            "--kind",
            "countdown",
            "--day",
            "2099-01-01",
            "--remind",
            invalid,
            "--json",
        ]);
        assert_eq!(code, 2, "{out}");
        let body: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(body["error"]["code"], "validation");
        assert_eq!(body["meta"]["schema_version"], "21");
    }
    assert_eq!(
        command_json(&env, "special-day", &["list"]),
        serde_json::json!([])
    );
}

#[test]
fn tag_cli_lifecycle_and_todo_lookup() {
    let env = Env::new();
    let tag = |args: &[&str]| command_json(&env, "tag", args);
    let created = tag(&["add", "工作", "--color", "#123456"]);
    let id = created["id"].as_str().unwrap();
    let suffix = &id[id.len() - 12..];
    assert_eq!(tag(&["list"])[0], created);
    let t = todo_json(&env, &["add", "会议", "--tag", "工作"]);
    let tid = t["id"].as_str().unwrap();
    assert_eq!(t["tag_id"], id);
    let edited = tag(&[
        "edit",
        suffix,
        "--name",
        "学习",
        "--color",
        "#ABCDEF",
        "--sort-order",
        "2",
    ]);
    assert_eq!(edited["name"], "学习");
    assert_eq!(edited["color"], "#ABCDEF");
    assert_eq!(edited["sort_order"], 2.0);
    assert!(tag(&["delete", suffix])["deleted_at"].is_string());
    assert_eq!(tag(&["list"]), serde_json::json!([]));
    assert!(todo_json(&env, &["show", tid])["tag_id"].is_null());
    for input in [id, "学习"] {
        assert_eq!(env.cli(&["todo", "add", "x", "--tag", input]).0, 3);
    }
    assert!(tag(&["restore", suffix])["deleted_at"].is_null());
    assert_eq!(todo_json(&env, &["show", tid])["tag_id"], id);
    assert!(todo_json(&env, &["edit", tid, "--no-tag"])["tag_id"].is_null());
    assert_eq!(todo_json(&env, &["edit", tid, "--tag", id])["tag_id"], id);
    let other = tag(&["add", suffix, "--color", "#334455"]);
    assert_eq!(
        todo_json(&env, &["edit", tid, "--tag", suffix])["tag_id"],
        other["id"]
    );
}

#[test]
fn todo_cli_core_roundtrip_and_context() {
    use dashboard_core::{context_service::local_today, todo_service};
    let env = Env::new();
    let t = todo_json(
        &env,
        &[
            "add",
            "--title",
            "CLI",
            "--notes",
            "note",
            "--link",
            "https://one.example",
            "--link",
            "https://two.example",
        ],
    );
    let id = t["id"].as_str().unwrap();
    let suffix = &id[id.len() - 12..];
    let c = env.core_conn();
    let saved = todo_service::get_todo(&c, id).unwrap();
    assert_eq!(saved.title, "CLI");
    assert_eq!(saved.notes, "note");
    assert_eq!(
        todo_json(&env, &["show", suffix])["attachments"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let core = todo_service::create(
        &c,
        &todo_service::CreateTodoInput {
            title: "core".into(),
            schedule: dashboard_domain::Schedule::on(&local_today()),
            ..Default::default()
        },
        dashboard_domain::Actor::User,
    )
    .unwrap();
    let child = todo_service::create(
        &c,
        &todo_service::CreateTodoInput {
            title: "core child".into(),
            parent_id: Some(core.id.clone()),
            schedule: dashboard_domain::Schedule {
                start: Some(dashboard_domain::ScheduleStart {
                    time: Some("09:00".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            ..Default::default()
        },
        dashboard_domain::Actor::User,
    )
    .unwrap();
    let agenda = todo_json(&env, &["list"]);
    let parent = agenda["planned"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == core.id)
        .unwrap();
    assert_eq!(parent["children"][0]["id"], child.id);
    assert_eq!(parent["children"][0]["effective"]["end"]["time"], "09:00");
    assert_eq!(parent["effective_from"], "self");
    let day = dashboard_core::logical_day::add_days(&local_today(), -1).unwrap();
    todo_json(&env, &["move", suffix, "--day", &day]);
    assert_eq!(
        todo_json(&env, &["list", "--overdue"])[0]["overdue_days"],
        1
    );
    assert_eq!(
        todo_json(&env, &["list", "--from", &day, "--to", &day])[0]["id"],
        id
    );
    let (code, ctx) = env.cli(&["context", "today", "--json"]);
    assert_eq!(code, 0);
    let ctx: Value = serde_json::from_str(&ctx).unwrap();
    assert_eq!(ctx["data"]["today_todos"]["carried"][0]["id"], id);
    assert_eq!(ctx["data"]["overdue_todo_count"], 1);
    assert_eq!(todo_json(&env, &["done", id])["status"], "done");
    assert_eq!(todo_json(&env, &["list"])["completed_earlier"][0]["id"], id);
    assert_eq!(
        todo_json(&env, &["list", "--day", &day])["planned"][0]["status"],
        "done"
    );
    assert_eq!(
        todo_json(&env, &["list", "--overdue"]),
        serde_json::json!([])
    );
    assert_eq!(todo_json(&env, &["reopen", suffix])["status"], "open");
    assert_eq!(
        todo_json(
            &env,
            &["edit", id, "--title", "edited", "--sort-order", "3"]
        )["title"],
        "edited"
    );
    todo_json(&env, &["delete", suffix]);
    assert_eq!(todo_json(&env, &["restore", id])["deleted_at"], Value::Null);
    assert_eq!(env.cli(&["todo", "show", "missing", "--json"]).0, 3);
    assert_eq!(env.cli(&["todo", "show", "tdo_", "--json"]).0, 3);
    assert!(env.snap_path.exists());
}

#[test]
fn todo_times_in_list_and_overdue_text() {
    let env = Env::new();
    let day = dashboard_core::context_service::local_today();
    let times = [
        ("start", "T20:00", "20:00"),
        ("end", "T15:00", "15:00 到期"),
    ];
    for period in ["morning", "afternoon", "evening"] {
        assert_eq!(
            env.cli(&[
                "todo",
                "add",
                "旧时段",
                "--start",
                &format!("{day}/{period}")
            ])
            .0,
            2
        );
    }
    for (i, (kind, value, _)) in times.iter().enumerate() {
        todo_json(
            &env,
            &[
                "add",
                &format!("计划{i}"),
                &format!("--{kind}"),
                &format!("{day}{value}"),
            ],
        );
    }
    let agenda = todo_json(&env, &["list"]);
    let planned = agenda["planned"].as_array().unwrap();
    assert_eq!(planned.len(), times.len());
    let (code, text) = env.cli(&["todo", "list"]);
    assert_eq!(code, 0);
    for (i, (_, value, label)) in times.into_iter().enumerate() {
        let title = format!("计划{i}");
        let row = planned.iter().find(|t| t["title"] == title).unwrap();
        assert!(row["effective"]["start"].is_null());
        assert_eq!(row["effective"]["end"]["time"], &value[1..]);
        assert!(
            text.lines()
                .any(|line| line.contains(&title) && line.contains(label)),
            "{text}"
        );
    }
    let yesterday =
        dashboard_core::logical_day::add_days(agenda["day"].as_str().unwrap(), -1).unwrap();
    for args in [
        &[
            "todo",
            "add",
            "补交",
            "--start",
            &format!("{yesterday}T08:30"),
        ][..],
        &["todo", "list", "--overdue"],
    ] {
        let (code, text) = env.cli(args);
        assert_eq!(code, 0);
        assert!(
            text.contains("延期 1 天") && text.contains("08:30 到期"),
            "{text}"
        );
    }
}

#[test]
fn todo_child_schedule_and_atomic_edit() {
    let env = Env::new();
    let parent = todo_json(&env, &["add", "提交", "--start", "2099-01-02T20:00"]);
    let id = parent["id"].as_str().unwrap();
    let suffix = &id[id.len() - 12..];
    let child = todo_json(
        &env,
        &[
            "add",
            "审稿",
            "--parent",
            suffix,
            "--end",
            "2099-01-01T15:00",
        ],
    );
    let cid = child["id"].as_str().unwrap();
    assert_eq!(child["parent_id"], id);
    let (code, err) = env.cli(&[
        "todo",
        "add",
        "太晚",
        "--parent",
        suffix,
        "--start",
        "2099-01-03",
        "--json",
    ]);
    assert_eq!(code, 2);
    assert_eq!(
        serde_json::from_str::<Value>(&err).unwrap()["error"]["code"],
        "validation"
    );

    let rows = todo_json(&env, &["list", "--from", "2099-01-01"]);
    assert_eq!(rows.as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["id"], id);
    assert_eq!(rows[0]["child_total_count"], 1);
    assert_eq!(rows[0]["children"][0]["id"], cid);
    let agenda = todo_json(&env, &["list", "--day", "2099-01-01"]);
    assert_eq!(agenda["total_count"], 1);
    assert_eq!(agenda["child_due"][0]["id"], id);
    for args in [
        &["todo", "list", "--day", "2099-01-01"][..],
        &["todo", "show", id],
    ] {
        let (code, text) = env.cli(args);
        assert_eq!(code, 0);
        assert!(
            text.contains("提交（0/1）\n  [ ]") && text.contains("审稿"),
            "{text}"
        );
        if args[1] == "list" {
            assert!(text.lines().next().unwrap().contains("0/1"));
            assert!(text.contains("子任务到期"));
        }
    }
    let moved = todo_json(&env, &["move", cid, "--follow-parent"]);
    assert!(moved["schedule"]["end"]["day"].is_null());
    assert_eq!(moved["schedule"]["end"]["time"], "15:00");
    let shown = todo_json(&env, &["show", cid]);
    assert_eq!(shown["effective"]["end"]["day"], "2099-01-02");
    assert_eq!(shown["effective_from"], "parent");

    let (code, _) = env.cli(&["todo", "edit", cid, "--title", "改稿", "--start", "21:00"]);
    assert_eq!(code, 2);
    let unchanged = todo_json(&env, &["show", cid]);
    assert_eq!(unchanged["title"], "审稿");
    assert_eq!(unchanged["schedule"], moved["schedule"]);
    assert_eq!(env.cli(&["todo", "edit", cid, "--start", "morning"]).0, 2);
    let cleared = todo_json(&env, &["edit", cid, "--no-schedule"]);
    assert!(cleared["schedule"]["start"].is_null());
    let promoted = todo_json(&env, &["edit", cid, "--no-parent"]);
    assert!(promoted["parent_id"].is_null());
    assert_eq!(promoted["schedule"]["end"]["day"], "2099-01-02");
    let updated = todo_json(&env, &["edit", cid, "--parent", suffix]);
    assert_eq!(updated["parent_id"], id);
}

#[test]
fn todo_cascade_reopen_and_heatmap() {
    let env = Env::new();
    let parent = todo_json(&env, &["add", "发布"]);
    let id = parent["id"].as_str().unwrap();
    let first = todo_json(&env, &["add", "校对", "--parent", id]);
    let second = todo_json(&env, &["add", "上传", "--parent", id]);
    todo_json(&env, &["done", first["id"].as_str().unwrap()]);
    let done = todo_json(&env, &["done", id]);
    let detail = todo_json(&env, &["show", id]);
    assert_eq!(detail["child_done_count"], 2);
    let cascade = todo_json(&env, &["show", second["id"].as_str().unwrap()]);
    assert_eq!(cascade["completed_at"], done["completed_at"]);
    let heatmap = todo_json(&env, &["heatmap"]);
    assert_eq!(heatmap["total_done"], 3);
    assert_eq!(heatmap["streak_days"], 1);
    let (code, text) = env.cli(&["todo", "heatmap"]);
    assert_eq!(code, 0);
    assert_eq!(text.lines().count(), 2);
    assert!(text.contains("合计完成 3 条，连续 1 天"));
    assert_eq!(
        heatmap["days"].as_array().unwrap().last().unwrap()["done_count"],
        3
    );

    todo_json(&env, &["reopen", id]);
    let detail = todo_json(&env, &["show", id]);
    assert_eq!(detail["child_done_count"], 1);
    assert_eq!(detail["children"][0]["id"], second["id"]);
    assert_eq!(detail["children"][0]["status"], "open");
    assert_eq!(detail["children"][1]["id"], first["id"]);
    assert_eq!(detail["children"][1]["status"], "done");
    assert_eq!(
        todo_json(&env, &["heatmap", "--weeks", "1"])["total_done"],
        1
    );
}

#[test]
fn todo_conflicting_flags_and_missing_parent() {
    let env = Env::new();
    for args in [
        &["add", "--stdin", "--parent", "missing"][..],
        &["add", "--stdin", "--start", "12:00"],
        &["add", "--stdin", "--tag", "x"],
        &["edit", "x", "--no-schedule", "--start", "12:00"],
        &["edit", "x", "--no-schedule", "--end", "12:00"],
        &["edit", "x", "--no-schedule", "--all-day"],
        &["edit", "x", "--remind", "16", "--no-remind"],
        &["edit", "x", "--tag", "x", "--no-tag"],
        &["edit", "x", "--parent", "y", "--no-parent"],
        &["edit", "x", "--parent", "y", "--title", "z"],
        &["list", "--day", "2099-01-01", "--undated"],
        &["list", "--from", "2099-01-01", "--undated"],
        &["list", "--overdue", "--undated"],
        &["move", "x", "--no-date", "--follow-parent"],
        &["move", "x"],
        &["move", "x", "--day", "2099-01-02", "--follow-parent"],
    ] {
        let (code, out) = env.cli(&[&["todo"][..], args, &["--json"]].concat());
        assert_eq!(code, 2, "{args:?}");
        assert!(out.is_empty(), "应在 clap 层拒绝 {args:?}: {out}");
    }
    assert_eq!(env.cli(&["todo", "add", "x", "--parent", "missing"]).0, 3);
}

#[test]
fn todo_attach_and_detach_cli() {
    let env = Env::new();
    let t = todo_json(&env, &["add", "--title", "attachments"]);
    let id = t["id"].as_str().unwrap();
    let a = todo_json(
        &env,
        &[
            "attach-link",
            id,
            "--url",
            "https://example.org",
            "--title",
            "test",
        ],
    );
    let att = a["id"].as_str().unwrap();
    todo_json(&env, &["detach", &att[att.len() - 10..]]);
    let path = env._dir.path().join("a.gif");
    let (code, err) = env.cli(&[
        "todo",
        "attach-image",
        id,
        "--file",
        path.to_str().unwrap(),
        "--json",
    ]);
    assert_eq!(code, 1);
    assert_eq!(
        serde_json::from_str::<Value>(&err).unwrap()["error"]["code"],
        "unavailable"
    );
    std::fs::write(&path,b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;").unwrap();
    let image = todo_json(
        &env,
        &[
            "attach-image",
            id,
            "--file",
            path.to_str().unwrap(),
            "--title",
            "截图",
        ],
    );
    assert_eq!(image["title"], "截图");
    assert_eq!(image["mime"], "image/gif");
    assert_eq!(
        todo_json(&env, &["show", id])["attachments"],
        serde_json::json!([image])
    );
}

fn todo_stdin(env: &Env, input: &str) -> (i32, Value) {
    use std::io::Write;
    use std::process::Stdio;
    let mut child = Command::new(env!("CARGO_BIN_EXE_dashboard"))
        .args(["todo", "add", "--stdin", "--json"])
        .env("DASHBOARD_DB_PATH", &env.db_path)
        .env("DASHBOARD_WIDGET_SNAPSHOT_PATH", &env.snap_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    (
        out.status.code().unwrap(),
        serde_json::from_slice::<Value>(&out.stdout).unwrap(),
    )
}

#[test]
fn todo_batch_stdin_is_atomic() {
    let env = Env::new();
    let run = |input: &str| todo_stdin(&env, input);
    assert_eq!(run(r#"[{"title":"x"},{"title":" " }]"#).0, 2);
    for old in [
        "planned_day",
        "plannedDay",
        "day",
        "time",
        "day_inherited",
        "time_inherited",
    ] {
        let (code, err) = run(&serde_json::json!([{"title":"x", (old):null}]).to_string());
        assert_eq!(code, 2, "{old}");
        assert_eq!(err["error"]["code"], "validation");
    }
    assert_eq!(
        todo_json(&env, &["list", "--undated"]),
        serde_json::json!([])
    );
    let (code, out) = run(
        r#"[{"title":"x","schedule":{"start":{"day":"2025-04-01"}},"links":["https://example.org"],"location":"教室","reminders":[15]},{"title":"y","notes":"test"}]"#,
    );
    assert_eq!(code, 0);
    assert_eq!(out["meta"]["schema_version"], "21");
    assert_eq!(out["data"].as_array().unwrap().len(), 2);
    assert_eq!(out["data"][0]["schedule"]["end"]["day"], "2025-04-01");
    assert_eq!(out["data"][0]["schedule"]["all_day"], false);
    assert_eq!(out["data"][0]["location"], "教室");
    assert_eq!(out["data"][0]["reminders"], serde_json::json!([15]));
    assert_eq!(out["data"][1]["notes"], "test");
    assert_eq!(
        out["data"][1]["schedule"],
        serde_json::json!({"start":null,"end":null,"all_day":false})
    );
    let (code, batch) = run(
        r#"[{"title":"例会","schedule":{"start":{"day":"2099-01-04"}},"repeat":"weekly","repeat_interval":2,"repeat_weekdays":[7,3,3]}]"#,
    );
    assert_eq!(code, 0);
    assert_eq!(batch["data"][0]["repeat_interval"], 2);
    assert_eq!(
        batch["data"][0]["repeat_weekdays"],
        serde_json::json!([3, 7])
    );
    assert_eq!(
        run(r#"[{"title":"例会","repeat":"weekly","repeat_interval":-1}]"#).0,
        2
    );
    let parent = &out["data"][0]["id"];
    let batch =
        serde_json::json!([{"title":"z","schedule":{"end":{"time":"10:00"}},"parent_id":parent}]);
    let (code, out) = run(&batch.to_string());
    assert_eq!(code, 0);
    assert_eq!(out["data"][0]["parent_id"], *parent);
    assert_eq!(out["data"][0]["schedule"]["end"]["time"], "10:00");
    assert!(out["data"][0]["schedule"]["end"]["day"].is_null());
    let (code, out) =
        run(r#"[{"title":"例会","repeat":"weekly","schedule":{"start":{"day":"2099-01-01"}}}]"#);
    assert_eq!(code, 0);
    assert_eq!(out["data"][0]["repeat"], "weekly");
    for invalid in [
        r#"[{"title":"例会","repeat":"never"}]"#,
        r#"[{"title":"例会","repeat":"weekly"}]"#,
        r#"[{"title":"例会","repeat":"daily","schedule":{"start":{"day":"2099-02-30"}}}]"#,
        r#"[{"title":"例会","repeat":"daily","schedule":{"start":{"day":"2099-01-01"},"end":{"day":"2099-01-02"},"all_day":true}}]"#,
    ] {
        assert_eq!(run(invalid).0, 2, "{invalid}");
    }
}

#[test]
fn todo_import_only_active_once_and_archive_once() {
    use dashboard_core::task_service;
    use dashboard_domain::{Actor, Recurrence, TaskStatus};
    let env = Env::new();
    let c = env.core_conn();
    let once = || {
        task_service::create_task(
            &c,
            &task_service::CreateTaskInput {
                title: "once".into(),
                recurrence: Recurrence::Once,
                ..Default::default()
            },
            Actor::User,
        )
        .unwrap()
    };
    let t = once();
    task_service::archive_task(&c, &once().id, Actor::User).unwrap();
    let daily = env.core_create_task("daily");
    let before = dashboard_core::list_activity(&c, 100, None).unwrap().len();
    let preview = todo_json(&env, &["import-once-tasks", "--dry-run"]);
    assert_eq!(preview["task_ids"], serde_json::json!([t.id]));
    assert_eq!(
        dashboard_core::list_activity(&c, 100, None).unwrap().len(),
        before
    );
    assert!(dashboard_storage::sync_repo::list(&c).unwrap().is_empty());
    assert_eq!(
        task_service::get_task(&c, &t.id).unwrap().status,
        TaskStatus::Active
    );
    let result = todo_json(&env, &["import-once-tasks"]);
    assert_eq!(result["todos"][0]["title"], "once");
    assert_eq!(
        result["todos"][0]["schedule"]["end"]["day"],
        dashboard_core::context_service::local_today()
    );
    assert_eq!(
        task_service::get_task(&c, &t.id).unwrap().status,
        TaskStatus::Archived
    );
    assert_eq!(
        task_service::get_task(&c, &daily.id).unwrap().status,
        TaskStatus::Active
    );
    assert_eq!(
        todo_json(&env, &["import-once-tasks"])["task_ids"],
        serde_json::json!([])
    );
    assert_eq!(dashboard_storage::sync_repo::list(&c).unwrap().len(), 1);
}

#[test]
fn todo_add_positional_or_flag() {
    let env = Env::new();
    let t = todo_json(&env, &["add", "买牛奶", "--start", "2026-12-16"]);
    assert_eq!(t["title"], "买牛奶");
    assert_eq!(t["schedule"]["end"]["day"], "2026-12-16");
    assert_eq!(
        todo_json(&env, &["add", "--title", "兼容"])["title"],
        "兼容"
    );
    assert_eq!(env.cli(&["todo", "add", "x", "--title", "y"]).0, 2);
    assert_eq!(env.cli(&["todo", "add", "x", "--stdin"]).0, 2);
}

#[test]
fn sync_cli_uses_stdin_and_never_echoes_secrets() {
    use std::{io::Write, process::Stdio};
    let env = Env::new();
    let cfg = ["sync", "config", "--url", "http://127.0.0.1:0", "--json"];
    let mut child = Command::new(env!("CARGO_BIN_EXE_dashboard"))
        .args(cfg)
        .arg("--token-stdin")
        .env("DASHBOARD_DB_PATH", &env.db_path)
        .env("DASHBOARD_WIDGET_SNAPSHOT_PATH", &env.snap_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(b"fixture-secret\n")
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success());
    assert!(out.stderr.is_empty());
    assert!(!String::from_utf8_lossy(&out.stdout).contains("fixture-secret"));
    assert_eq!(
        serde_json::from_slice::<Value>(&out.stdout).unwrap()["data"]["token_set"],
        true
    );
    assert_eq!(env.cli(&cfg).0, 2);
    assert_eq!(
        env.cli(&[
            "sync",
            "config",
            "--url",
            "http://localhost",
            "--token",
            "fixture-secret"
        ])
        .0,
        2
    );
    let invalid = Command::new(env!("CARGO_BIN_EXE_dashboard"))
        .args(["sync", "config", "--token=fixture-secret", "--json"])
        .env("DASHBOARD_DB_PATH", &env.db_path)
        .output()
        .unwrap();
    assert_eq!(invalid.status.code(), Some(2));
    assert!(!String::from_utf8_lossy(&invalid.stdout).contains("fixture-secret"));
    assert!(invalid.stderr.is_empty());
    for (cmd, code) in [("config", 0), ("run", 1), ("status", 0)] {
        let (actual, text) = env.cli(&["sync", cmd, "--json"]);
        assert_eq!(actual, code);
        assert!(!text.contains("fixture-secret"));
        let result: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(result["meta"]["schema_version"], "21");
        if cmd == "run" {
            assert_eq!(result["error"]["code"], "unavailable");
        }
    }
}

#[test]
fn e4_assistant_sessions_and_show_read_only() {
    use dashboard_core::assistant_service::*;
    use dashboard_domain::AssistantSource;
    let env = Env::new();
    let c = env.core_conn();
    start_turn(&c, None, "旧会话", AssistantSource::Typed).unwrap();
    let turn = start_turn(&c, None, "新会话", AssistantSource::Voice).unwrap();
    let refs = dashboard_core::actions::new_refs(&todo_brief(&c).unwrap());
    let action = serde_json::json!({"action":"open.page","args":{"page":"stats"}});
    let Proposal::Card(d) = propose(&c, &refs, serde_json::json!({"actions":[action]}))
        .unwrap()
        .proposal
    else {
        panic!()
    };
    save_reply(&c, &turn.message_id, "统计", Some(d), vec![], None).unwrap();
    let next = start_turn(&c, Some(&turn.session_id), "记下来", AssistantSource::Typed).unwrap();
    let Proposal::Card(d) = propose(
        &c,
        &refs,
        serde_json::json!({"actions":[{"action":"todo.create","args":{"title":"甲"}}]}),
    )
    .unwrap()
    .proposal
    else {
        panic!()
    };
    save_reply(&c, &next.message_id, "请确认", Some(d), vec![], None).unwrap();
    let id = turn.session_id.as_str();
    let read = |args: &[&str]| {
        let (code, text) = env.cli(args);
        assert_eq!(code, 0, "{text}");
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["meta"]["schema_version"], "21");
        v["data"].clone()
    };
    let list = read(&["assistant", "sessions", "--limit", "1", "--json"]);
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["session_id"], id);
    assert_eq!(list[0]["tags"][0]["label"], "等你确认");
    let detail = read(&["assistant", "show", id, "--json"]);
    assert_eq!(detail["messages"][0]["source"], "voice");
    assert_eq!(detail["messages"][1]["draft"]["url"], "aiolist://stats");
    assert!(env.cli(&["assistant", "sessions"]).1.contains("新会话"));
    assert!(env.cli(&["assistant", "show", id]).1.contains("请确认"));
    assert_eq!(env.cli(&["assistant", "show", "missing", "--json"]).0, 3);
    assert_eq!(
        env.cli(&["assistant", "sessions", "--limit", "0", "--json"])
            .0,
        2
    );
    assert!(dashboard_core::list_activity(&c, 1, None)
        .unwrap()
        .is_empty());
}

#[test]
fn e4_assistant_help_has_no_writes() {
    let env = Env::new();
    let (code, help) = env.cli(&["assistant", "--help"]);
    assert_eq!(code, 0);
    assert!(help.contains("sessions") && help.contains("show"));
    for name in ["confirm", "undo", "delete", "clear", "send"] {
        assert!(!help.contains(name));
        assert_eq!(env.cli(&["assistant", name]).0, 2);
    }
}

#[test]
fn t14_action_reminders_and_capabilities() {
    use dashboard_core::actions::exceptions::{exceptions, Layer};
    use serde_json::json;

    let env = Env::new();
    let run = |name, args: Value| {
        command_json(&env, "action", &["run", name, "--args", &args.to_string()])
    };
    let todo = run(
        "todo.create",
        json!({"title":"答辩","schedule":{"start":{"day":"2099-01-02","time":"10:00"}},"reminders":[15]}),
    );
    let id = todo["id"].as_str().unwrap();
    let check = |minutes: Value, at: Value| {
        let shown = todo_json(&env, &["show", id]);
        assert_eq!(shown["reminders"], minutes);
        assert_eq!(shown["remind_times"], at);
        assert!(shown.get("remind_minutes").is_none() && shown.get("remind_at").is_none());
    };
    check(json!([15]), json!(["2099-01-02T09:45"]));
    run("todo.update", json!({"target":id,"reminders":[30]}));
    check(json!([30]), json!(["2099-01-02T09:30"]));
    run("todo.update", json!({"target":id,"reminders":null}));
    check(json!([]), json!([]));

    let birthday = run(
        "special_day.create",
        json!({"kind":"birthday","day":"2000-01-02","name":"生日"}),
    );
    let reminders = |day: &Value| {
        command_json(&env, "special-day", &["show", day["id"].as_str().unwrap()])["reminders"]
            .clone()
    };
    assert_eq!(
        reminders(&birthday),
        json!([{"days_before":1,"time":"09:00"},{"days_before":0,"time":"09:00"}])
    );
    let silent = run(
        "special_day.create",
        json!({"kind":"birthday","day":"2001-03-04","name":"静默生日","reminders":[]}),
    );
    assert_eq!(reminders(&silent), json!([]));
    let changed = json!([{"days_before":2,"time":"08:30"}]);
    run(
        "special_day.update",
        json!({"target":birthday["id"],"reminders":changed}),
    );
    assert_eq!(reminders(&birthday), changed);

    let capabilities = run("capabilities.list", json!({}));
    let rows = capabilities["rows"].as_array().unwrap();
    assert!(!rows.is_empty());
    for exception in exceptions().iter().filter(|e| e.layer == Layer::Assistant) {
        assert!(
            rows.iter().any(|row| ["title", "text"]
                .iter()
                .any(|k| { row[k].as_str().is_some_and(|s| s.contains(exception.title)) })),
            "能力清单缺少例外标题「{}」",
            exception.title
        );
    }
}

#[test]
fn g14_action_cli() {
    let e = Env::new();
    let run = |args: &[&str], code| {
        let (actual, out) = e.cli(args);
        assert_eq!(actual, code, "{out}");
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["meta"]["schema_version"], "21");
        v["data"].clone()
    };
    assert_eq!(
        run(&["action", "list", "--json"], 0)
            .as_array()
            .unwrap()
            .len(),
        33
    );
    let t = run(
        &[
            "action",
            "run",
            "todo.create",
            "--args",
            r#"{"title":"甲"}"#,
            "--json",
        ],
        0,
    );
    assert_eq!(t["title"], "甲");
    let q = run(
        &[
            "action",
            "run",
            "todo.search",
            "--args",
            r#"{"q":"甲"}"#,
            "--json",
        ],
        0,
    );
    assert_eq!(q["rows"][0]["title"], "甲");
    let link = run(
        &[
            "action",
            "run",
            "open.page",
            "--args",
            r#"{"page":"stats"}"#,
            "--json",
        ],
        0,
    );
    assert_eq!(link["url"], "aiolist://stats");
    run(&["action", "run", "data.clear", "--json"], 4);
    run(
        &["action", "run", "todo.create", "--args", "{", "--json"],
        2,
    );
    assert_eq!(
        dashboard_core::list_activity(&e.core_conn(), 10, None)
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn i1_repeat_cli_chain() {
    let env = Env::new();
    let t = todo_json(
        &env,
        &["add", "读书", "--start", "2099-01-01", "--repeat", "weekly"],
    );
    let id = t["id"].as_str().unwrap();
    assert_eq!(t["repeat"], "weekly");
    assert!(env.cli(&["todo", "show", id]).1.contains("每周"));
    let d = todo_json(&env, &["done", id]);
    assert_eq!(d["occurrence_day"], "2099-01-01");
    assert_eq!(d["next_day"], "2099-01-08");
    assert_eq!(
        todo_json(&env, &["show", id])["occurrence"]["day"],
        "2099-01-08"
    );
    assert!(env
        .cli(&["todo", "done", id, "--occurrence", "2099-01-08"])
        .1
        .contains("2099-01-15"));
    todo_json(&env, &["reopen", id, "--occurrence", "2099-01-01"]);
    todo_json(&env, &["done", id, "--occurrence", "2099-01-01"]);
    assert_eq!(
        todo_json(&env, &["edit", id, "--repeat", "monthly"])["repeat"],
        "monthly"
    );
    let rows = todo_json(&env, &["list", "--from", "2099-01-01"]);
    assert_eq!(rows.as_array().unwrap().len(), 3);
    assert_eq!(
        todo_json(&env, &["edit", id, "--repeat", "none"])["repeat"],
        "none"
    );
    let past = todo_json(
        &env,
        &["add", "补做", "--start", "2000-01-01", "--repeat", "daily"],
    );
    let done = todo_json(
        &env,
        &[
            "done",
            past["id"].as_str().unwrap(),
            "--occurrence",
            "2000-01-01",
        ],
    );
    assert_eq!(done["occurrence_day"], "2000-01-01");
}

#[test]
fn f1_f2_custom_repeat_cli() {
    let env = Env::new();
    let t = todo_json(
        &env,
        &[
            "add",
            "早会",
            "--start",
            "2099-01-04",
            "--repeat",
            "weekly",
            "--repeat-weekdays",
            "5,4,3,2,1",
        ],
    );
    let id = t["id"].as_str().unwrap();
    assert_eq!(t["schedule"]["end"]["day"], "2099-01-05");
    assert_eq!(t["repeat_interval"], 1);
    assert!(env.cli(&["todo", "show", id]).1.contains("工作日"));
    assert_eq!(todo_json(&env, &["done", id])["next_day"], "2099-01-06");
    let t = todo_json(
        &env,
        &[
            "edit",
            id,
            "--repeat-interval",
            "2",
            "--repeat-weekdays",
            "7,3",
        ],
    );
    assert_eq!(t["repeat_weekdays"], serde_json::json!([3, 7]));
    assert_eq!(t["schedule"]["end"]["day"], "2099-01-07");
    assert!(env
        .cli(&["todo", "show", id])
        .1
        .contains("每 2 周 · 周三、周日"));
    let t = todo_json(
        &env,
        &[
            "add",
            "课程",
            "--start",
            "2099-01-04",
            "--repeat",
            "weekly",
            "--repeat-interval",
            "2",
            "--repeat-weekdays",
            "3,7",
        ],
    );
    let id = t["id"].as_str().unwrap();
    assert_eq!(todo_json(&env, &["done", id])["next_day"], "2099-01-14");
    let reset = todo_json(&env, &["edit", id, "--repeat", "weekly"]);
    assert_eq!(reset["repeat_interval"], 1);
    assert_eq!(reset["repeat_weekdays"], serde_json::json!([]));
    for (flag, value) in [
        ("--repeat-interval", "0"),
        ("--repeat-interval", "100"),
        ("--repeat-interval", "-2"),
        ("--repeat-weekdays", "1,,2"),
        ("--repeat-weekdays", "0,7"),
        ("--repeat-weekdays", "8"),
    ] {
        assert_eq!(env.cli(&["todo", "edit", id, flag, value, "--json"]).0, 2);
    }
}

#[test]
fn i2_repeat_invalid_usage() {
    let env = Env::new();
    let t = todo_json(
        &env,
        &["add", "读书", "--start", "2099-01-01", "--repeat", "weekly"],
    );
    let id = t["id"].as_str().unwrap();
    for args in [
        vec!["add", "x", "--repeat", "never"],
        vec!["add", "x", "--repeat", "daily"],
        vec![
            "add",
            "x",
            "--repeat",
            "daily",
            "--start",
            "2099-01-01",
            "--end",
            "2099-01-02",
            "--all-day",
        ],
        vec!["done", id, "--occurrence", "2099-02-30"],
        vec!["done", id, "--occurrence", "2099-01-02"],
        vec!["edit", id, "--occurrence", "2099-02-30", "--title", "x"],
    ] {
        assert_eq!(
            env.cli(&[&["todo"][..], &args, &["--json"]].concat()).0,
            2,
            "{args:?}"
        );
    }
}

#[test]
fn t15_action_tags_cli() {
    let e = Env::new();
    let run = |args: &[&str]| {
        let (code, out) = e.cli(args);
        assert_eq!(code, 0, "{out}");
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["meta"]["schema_version"], "21");
        v["data"].clone()
    };
    let list = run(&["action", "list", "--json"]);
    assert_eq!(list.as_array().unwrap().len(), 33);
    assert!(list
        .as_array()
        .unwrap()
        .iter()
        .any(|a| a["name"] == "system_calendar.edit"));
    let action =
        |name, args: Value| run(&["action", "run", name, "--args", &args.to_string(), "--json"]);
    let t = action(
        "todo.create",
        serde_json::json!({"title":"游泳","tag":"运动"}),
    );
    assert!(t["tag_id"].as_str().unwrap().starts_with("tag_"));
    assert_eq!(action("todo.list", serde_json::json!({}))["total"], 0);
    let all = action("todo.list", serde_json::json!({"scope":"all"}));
    assert_eq!(all["rows"][0]["tag"], "运动");
    let cleared = action(
        "todo.update",
        serde_json::json!({"target":t["id"],"tag":null}),
    );
    assert_eq!(cleared.get("tag_id"), Some(&Value::Null));
    let untagged = action("todo.list", serde_json::json!({}));
    assert_eq!(untagged["total"], 1);
    assert_eq!(untagged["rows"][0]["title"], "游泳");
    assert_eq!(untagged["more"], 0);
}

#[test]
fn s9_assistant_process_and_action_labels_v17() {
    use dashboard_core::assistant_service::{save_reply, start_turn};
    use dashboard_domain::AssistantSource;
    let env = Env::new();
    let c = env.core_conn();
    let turn = start_turn(&c, None, "中途停止", AssistantSource::Typed).unwrap();
    let process = serde_json::json!({
        "version":1, "status":"stopped", "elapsed_ms":123,
        "steps":[{"step_id":"s1","kind":"thinking","status":"stopped","elapsed_ms":100,"text":"仅过程"}]
    });
    save_reply(
        &c,
        &turn.message_id,
        "",
        None,
        vec![],
        Some(serde_json::from_value(process.clone()).unwrap()),
    )
    .unwrap();
    let read = |args: &[&str]| {
        let (code, out) = env.cli(args);
        assert_eq!(code, 0, "{out}");
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["meta"]["schema_version"], "21");
        v["data"].clone()
    };
    let id = &turn.session_id;
    let detail = read(&["assistant", "show", id, "--json"]);
    assert!(detail["messages"][0].get("process").is_none());
    assert_eq!(detail["messages"][1]["process"], process);
    let (code, text) = env.cli(&["assistant", "show", id]);
    assert_eq!(code, 0);
    assert!(text.contains("助手  已停止") && !text.contains("仅过程"));
    let list = read(&["action", "list", "--json"]);
    let actions = list.as_array().unwrap();
    assert!(actions
        .iter()
        .all(|a| !a["label"].as_str().unwrap().is_empty()));
    assert!(actions
        .iter()
        .any(|a| a["name"] == "todo.list" && a["label"] == "查看待办"));
}

#[test]
fn e12_assistant_show_v17_only_public_attachment_metadata() {
    use dashboard_core::{assistant_attachments as files, assistant_service as svc};
    use dashboard_domain::AssistantSource;
    let env = Env::new();
    let c = env.core_conn();
    let file = files::add_text(&c, "secret-body", "a.csv").unwrap();
    let image = files::add_image(
        &c,
        include_bytes!("../../../crates/dashboard-assistant/tests/white.jpg"),
        "a.jpg",
    )
    .unwrap();
    let batch = files::prepare(
        &c,
        &[file.attachment_id.clone(), image.attachment_id.clone()],
        Some(true),
        true,
    )
    .unwrap();
    let m =
        svc::start_attached_turn(&c, None, "展示", AssistantSource::Typed, None, &batch).unwrap();
    svc::save_reply(&c, &m.message_id, "好", None, vec![], None).unwrap();
    let (code, text) = env.cli(&["assistant", "show", &m.session_id, "--json"]);
    assert_eq!(code, 0);
    assert!(!text.contains("secret-body"));
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(v["meta"]["schema_version"], "21");
    let msgs = &v["data"]["messages"];
    assert_eq!(
        msgs[0]["attachments"],
        serde_json::json!([
            {"attachment_id":file.attachment_id,"kind":"text","name":"a.csv","mime":"text/csv","size_bytes":11,"width":null,"height":null},
            {"attachment_id":image.attachment_id,"kind":"image","name":"a.jpg","mime":"image/jpeg","size_bytes":image.size_bytes,"width":5,"height":3}
        ])
    );
    assert_eq!(msgs[1]["attachments"], serde_json::json!([]));
}

#[test]
fn t15_settings_get_set_and_reject_invalid_patch() {
    let env = Env::new();
    let settings = |args: &[&str]| command_json(&env, "settings", args);
    assert_eq!(
        settings(&["get"]),
        serde_json::json!({
            "theme":"light","accent":"green","week_start":0,"late_reminder":true,
            "reminder_show_title":false,"hold_to_talk":true,"assistant_host":"server"
        })
    );
    let updated = settings(&[
        "set",
        "--theme",
        "dark",
        "--accent",
        "amber",
        "--week-start",
        "6",
        "--late-reminder",
        "false",
        "--reminder-show-title",
        "true",
        "--hold-to-talk",
        "false",
        "--assistant-host",
        "device",
    ]);
    assert_eq!(
        updated,
        serde_json::json!({
            "theme":"dark","accent":"amber","week_start":6,"late_reminder":false,
            "reminder_show_title":true,"hold_to_talk":false,"assistant_host":"device"
        })
    );
    assert!(env.snap_path.exists());
    assert_eq!(settings(&["get"]), updated);
    for args in [
        &["get", "--theme", "dark"][..],
        &["set"],
        &["set", "--theme", "unknown"],
        &["set", "--theme", "light", "--accent", "red"],
        &["set", "--week-start", "1"],
        &["set", "--late-reminder", "yes"],
        &["set", "--hold-to-talk", "0"],
        &["set", "--reminder-show-title", "yes"],
        &["set", "--assistant-host", "local"],
    ] {
        assert_eq!(
            env.cli(&[&["settings"][..], args, &["--json"]].concat()).0,
            2,
            "{args:?}"
        );
    }
    assert_eq!(settings(&["get"]), updated);
    let mut expected = updated;
    expected["theme"] = "system".into();
    assert_eq!(settings(&["set", "--theme", "system"]), expected);
}

#[test]
fn t15_todo_child_titles_and_conflicts() {
    let env = Env::new();
    let parent = todo_json(&env, &["add", "出差", "--child", "车票", "--child", "住宿"]);
    let id = parent["id"].as_str().unwrap();
    let detail = todo_json(&env, &["show", id]);
    assert_eq!(detail["child_total_count"], 2);
    assert_eq!(detail["children"][0]["title"], "车票");
    assert_eq!(detail["children"][1]["title"], "住宿");
    for args in [
        &["add", "--stdin", "--child", "x"][..],
        &["add", "新任务", "--parent", id, "--child", "x"],
        &["add", "新任务", "--child", "x", "--child", "   "],
    ] {
        assert_eq!(
            env.cli(&[&["todo"][..], args, &["--json"]].concat()).0,
            2,
            "{args:?}"
        );
    }
    let items = todo_json(&env, &["list", "--undated"]);
    assert_eq!(items.as_array().unwrap().len(), 1);
    assert_eq!(items[0]["child_total_count"], 2);
}

#[test]
fn t15_todo_tag_filters_agenda_and_lists() {
    let env = Env::new();
    let tag = command_json(&env, "tag", &["add", "工作", "--color", "#123456"]);
    let id = tag["id"].as_str().unwrap();
    let today = Env::today_str();
    let todo = |args: &[&str]| todo_json(&env, args);
    let planned = todo(&["add", "计划", "--start", &today, "--tag", "工作"]);
    todo(&["done", planned["id"].as_str().unwrap()]);
    let other = todo(&["add", "其他", "--start", &today]);
    todo(&[
        "add",
        "仅子任务命中",
        "--parent",
        other["id"].as_str().unwrap(),
        "--tag",
        "工作",
    ]);
    todo(&["done", other["id"].as_str().unwrap()]);
    for title in ["旧计划", "无日期"] {
        todo(&["add", title, "--tag", "工作"]);
        todo(&["add", "无关"]);
    }
    let old = todo(&["add", "逾期", "--start", "2001-01-01", "--tag", "工作"]);
    todo(&["add", "无关", "--start", "2001-01-01"]);
    let earlier = todo(&["add", "补做", "--start", "2001-01-02", "--tag", "工作"]);
    todo(&["done", earlier["id"].as_str().unwrap()]);
    let parent = todo(&["add", "未来", "--start", "2099-01-01", "--tag", "工作"]);
    let child = todo(&[
        "add",
        "提前做",
        "--parent",
        parent["id"].as_str().unwrap(),
        "--start",
        &today,
    ]);
    todo(&["done", child["id"].as_str().unwrap()]);
    let day = todo(&["list", "--tag", "工作"]);
    assert_eq!(day, todo(&["list", "--day", &today, "--tag", id]));
    assert_eq!(day["day"], today);
    for (key, expected) in [
        ("planned", &planned),
        ("carried", &old),
        ("completed_earlier", &earlier),
        ("child_due", &parent),
    ] {
        assert_eq!(day[key].as_array().unwrap().len(), 1, "{key}");
        assert_eq!(day[key][0]["id"], expected["id"]);
    }
    assert_eq!(day["child_due"][0]["children"][0]["id"], child["id"]);
    assert_eq!(day["done_count"], 3);
    assert_eq!(day["total_count"], 4);
    assert_eq!(todo(&["list", "--overdue", "--tag", id]), day["carried"]);
    let undated = todo(&["list", "--tag", "工作", "--undated"]);
    assert_eq!(undated.as_array().unwrap().len(), 2);
    assert!(undated
        .as_array()
        .unwrap()
        .iter()
        .all(|v| v["tag_id"] == id));
    for args in [
        &["--from", &today, "--to", &today][..],
        &["--from", "2099-01-01"],
        &["--to", "2001-01-01"],
    ] {
        let items = todo(&[&["list", "--tag", id][..], args].concat());
        assert_eq!(items.as_array().unwrap().len(), 1);
        assert_eq!(items[0]["tag_id"], id);
    }
    command_json(&env, "tag", &["delete", id]);
    for unknown in [id, "不存在"] {
        assert_eq!(env.cli(&["todo", "list", "--tag", unknown, "--json"]).0, 3);
    }
}

#[test]
fn t15_move_attachment_and_export_image() {
    let env = Env::new();
    let todo = |args: &[&str]| todo_json(&env, args);
    let parent = todo(&["add", "附件", "--link", "https://example.org"]);
    let id = parent["id"].as_str().unwrap();
    let detail = todo(&["show", id]);
    let link = detail["attachments"][0]["id"].as_str().unwrap();
    let source = env._dir.path().join("source.gif");
    let bytes = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;";
    std::fs::write(&source, bytes).unwrap();
    let image = todo(&["attach-image", id, "--file", source.to_str().unwrap()]);
    let att = image["id"].as_str().unwrap();
    let suffix = &att[att.len() - 12..];
    let moved = todo(&["move-attachment", suffix, "--sort-order", "-2.5"]);
    assert_eq!(moved["sort_order"], -2.5);
    assert_eq!(todo(&["show", id])["attachments"][0], moved);
    let path = env._dir.path().join("output.gif");
    let out = path.to_str().unwrap();
    let export = |aid: &str| env.cli(&["todo", "export-image", aid, "--out", out, "--json"]);
    assert_eq!(export(link).0, 2);
    assert_eq!(export("missing").0, 3);
    assert!(!path.exists());
    let exported = todo(&["export-image", suffix, "--out", out]);
    assert_eq!(
        exported,
        serde_json::json!({"path":out,"bytes":bytes.len(),"sha256":image["blob_sha256"]})
    );
    assert_eq!(std::fs::read(&path).unwrap(), bytes);
    std::fs::write(&path, b"keep").unwrap();
    assert_eq!(export(att).0, 5);
    assert_eq!(std::fs::read(&path).unwrap(), b"keep");
    todo(&["detach", att]);
    assert_eq!(export(att).0, 3);
    assert_eq!(
        env.cli(&[
            "todo",
            "move-attachment",
            att,
            "--sort-order",
            "1",
            "--json"
        ])
        .0,
        3
    );
}

#[test]
fn t15_assistant_model_is_read_only_and_redacted() {
    use std::fs;
    let env = Env::new();
    let root = env._dir.path();
    let dir = root.join("assistant");
    let path = dir.join("providers.json");
    let model = || command_json(&env, "assistant", &["model"]);
    assert_eq!(
        model(),
        serde_json::json!({
            "service_id":"official","service_name":"DeepSeek 官方","model":"deepseek-flash",
            "thinking":"low","official":true
        })
    );
    assert_eq!(fs::read_dir(root).unwrap().count(), 0);
    fs::create_dir(&dir).unwrap();
    let url = "https://service.invalid/v1";
    let fake = "sk-fake-test-only-ZX09";
    let config = serde_json::json!({
        "service_id":"svc-123456abcdef","thinking":"high","official_model":"deepseek-flash",
        "services":[{
            "id":"svc-123456abcdef","name":"测试服务","model":"test-model","base_url":url,
            "protocol":"openai-completions","key":fake,"key_hint":"ZX09",
            "models":[{"id":"test-model","name":"测试模型","supports_thinking":true,
                "thinking_levels":["low","high"],"manual":true,"levels_by_user":true}]
        }]
    });
    for (contents, expected) in [
        (config.to_string(), 0),
        (config.to_string().replace("svc-123456abcdef", "bad-id"), 1),
        (format!("{{\"key\":\"{fake}\""), 1),
    ] {
        fs::write(&path, &contents).unwrap();
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        for json in [true, false] {
            let mut args = vec!["assistant", "model"];
            if json {
                args.push("--json");
            }
            let result = env.output(&args);
            assert_eq!(result.status.code(), Some(expected));
            for stream in [&result.stdout, &result.stderr] {
                let text = String::from_utf8_lossy(stream);
                for excluded in [fake, "ZX09", url, "service.invalid", "key_hint", "base_url"] {
                    assert!(!text.contains(excluded));
                }
            }
            if json {
                let body: Value = serde_json::from_slice(&result.stdout).unwrap();
                assert_eq!(body["meta"]["schema_version"], "21");
                if expected == 0 {
                    assert_eq!(
                        body["data"],
                        serde_json::json!({
                            "service_id":"svc-123456abcdef","service_name":"测试服务",
                            "model":"test-model","thinking":"high","official":false
                        })
                    );
                } else {
                    assert_eq!(body["error"]["code"], "unavailable");
                }
            }
            assert_eq!(fs::read_dir(root).unwrap().count(), 1);
            assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
            assert_eq!(fs::read_to_string(&path).unwrap(), contents);
            assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), modified);
        }
    }
}

mod split {
    use super::*;
    use dashboard_core::{context_service::local_today, logical_day::add_days};
    use serde_json::json;

    fn validation(env: &Env, args: &[&str]) -> String {
        let (code, out) = env.cli(&[&["todo", "--json"][..], args].concat());
        assert_eq!(code, 2, "{args:?} {out}");
        let body: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(body["meta"]["schema_version"], "21");
        assert_eq!(body["success"], false);
        assert_eq!(body["error"]["code"], "validation");
        body["error"]["message"].as_str().unwrap().to_owned()
    }

    #[test]
    fn r025_a3_add_default_and_explicit_reminders() {
        let env = Env::new();
        for args in [
            &["add", "待办", "--due", "2099-01-02"][..],
            &[
                "add",
                "日程",
                "--kind",
                "event",
                "--start",
                "2099-01-02T10:00",
            ],
            &["add", "静音", "--due", "2099-01-02", "--no-remind"],
        ] {
            assert_eq!(todo_json(&env, args)["reminders"], json!([]));
        }
        for (due, at) in [
            ("2099-12-30", "2099-12-30T09:00"),
            ("2099-12-30T15:00", "2099-12-30T15:00"),
        ] {
            let t = todo_json(&env, &["add", "准时", "--due", due, "--remind", "0"]);
            assert_eq!(t["reminders"], json!([0]));
            let shown = todo_json(&env, &["show", t["id"].as_str().unwrap()]);
            assert_eq!(shown["remind_times"], json!([at]));
        }
        let (code, batch) = todo_stdin(
            &env,
            r#"[{"title":"待办","schedule":{"end":{"day":"2099-01-02"}}},{"title":"日程","kind":"event","schedule":{"start":{"day":"2099-01-02","time":"10:00"}}}]"#,
        );
        assert_eq!(code, 0, "{batch}");
        assert_eq!(batch["data"][0]["reminders"], json!([]));
        assert_eq!(batch["data"][1]["reminders"], json!([]));
    }

    #[test]
    fn r025_a4_edit_and_action_clear_alarm() {
        let env = Env::new();
        for clear in [None, Some(json!([])), Some(Value::Null)] {
            let t = todo_json(
                &env,
                &[
                    "add",
                    "任务",
                    "--due",
                    "2099-01-02",
                    "--remind",
                    "0",
                    "--remind-alarm",
                ],
            );
            let id = t["id"].as_str().unwrap();
            let renamed = todo_json(&env, &["edit", id, "--title", "改名"]);
            assert_eq!(renamed["reminders"], json!([0]));
            assert_eq!(renamed["remind_alarm"], true);
            if let Some(value) = clear {
                let args = json!({"target":id,"reminders":value});
                command_json(
                    &env,
                    "action",
                    &["run", "todo.update", "--args", &args.to_string()],
                );
            } else {
                todo_json(&env, &["edit", id, "--no-remind"]);
            }
            let saved = todo_json(&env, &["show", id]);
            assert_eq!(saved["reminders"], json!([]));
            assert_eq!(saved["remind_alarm"], false);
        }
    }

    #[test]
    fn r025_a5_existing_reminder_survives_reopen_and_edits() {
        let env = Env::new();
        let t = todo_json(
            &env,
            &["add", "旧条目", "--due", "2099-01-02", "--remind", "0"],
        );
        let id = t["id"].as_str().unwrap();
        for args in [
            &["show", id][..],
            &["edit", id, "--title", "新标题"],
            &["edit", id, "--due", "2099-01-03T12:00"],
        ] {
            assert_eq!(todo_json(&env, args)["reminders"], json!([0]));
        }
        let saved = todo_json(&env, &["show", id]);
        assert_eq!(saved["title"], "新标题");
        assert_eq!(saved["reminders"], json!([0]));
        assert_eq!(saved["remind_times"], json!(["2099-01-03T12:00"]));
    }

    #[test]
    fn r025_a7_help_and_action_descriptions() {
        use dashboard_core::actions;
        let env = Env::new();
        for command in ["add", "edit"] {
            let (code, help) = env.cli(&["todo", command, "--help"]);
            assert_eq!(code, 0);
            for phrase in [
                "新建默认不提醒",
                "编辑时清空",
                "--remind",
                "--no-remind",
                "09:00",
            ] {
                assert!(help.contains(phrase), "{phrase}: {help}");
            }
            assert!(!help.contains("默认准时提醒"));
        }
        for (name, hint) in [("todo.create", "省略不提醒"), ("todo.update", "省略不改")] {
            let action = actions::catalog().iter().find(|a| a.name == name).unwrap();
            assert!(action.description.contains(hint));
            assert!(action.description.contains("[] 或 null"));
            let schema = &action.parameters["properties"]["reminders"]["description"];
            assert!(schema.as_str().unwrap().contains(hint));
        }
        let propose = actions::tool_specs()
            .into_iter()
            .find(|t| t.name == "propose")
            .unwrap();
        assert!(propose.description.contains("没提就省略"));
    }

    #[test]
    fn r025_a8_remind_and_no_remind_conflict() {
        let env = Env::new();
        for cmd in ["add", "edit"] {
            let out = env.output(&["todo", cmd, "x", "--remind", "0", "--no-remind"]);
            assert_eq!(out.status.code(), Some(2));
            let err = String::from_utf8_lossy(&out.stderr);
            assert!(
                err.contains("--remind ") && err.contains("--no-remind"),
                "{err}"
            );
        }
    }

    #[test]
    fn i1_i2_due_and_defaults() {
        let env = Env::new();
        for (args, end) in [
            (
                &["--due", "2099-12-30T15:00"][..],
                json!({"day":"2099-12-30","time":"15:00"}),
            ),
            (
                &["--due", "2099-12-30"],
                json!({"day":"2099-12-30","time":null}),
            ),
            (&[], Value::Null),
        ] {
            let t = todo_json(&env, &[&["add", "交表"][..], args].concat());
            let show = todo_json(&env, &["show", t["id"].as_str().unwrap()]);
            for v in [&t, &show] {
                assert_eq!(v["kind"], "todo");
                assert_eq!(v.get("color"), Some(&Value::Null));
                assert_eq!(
                    v["schedule"],
                    json!({"start":null,"end":end,"all_day":false})
                );
                assert_eq!(v["reminders"], json!([]));
                assert!(v.get("remind_minutes").is_none() && v.get("remind_at").is_none());
            }
            assert_eq!(show.get("event_state"), Some(&Value::Null));
            assert_eq!(show["remind_times"], json!([]));
        }
        for flag in ["--start", "--end", "--all-day"] {
            let mut args = vec!["todo", "add", "冲突", "--due", "2099-12-30", flag];
            if flag != "--all-day" {
                args.push("2099-12-30");
            }
            assert_eq!(env.cli(&args).0, 2);
        }
    }

    #[test]
    fn i3_event_time_and_color() {
        let env = Env::new();
        let todo = |args: &[&str]| todo_json(&env, args);
        let e = todo(&[
            "add",
            "开会",
            "--kind",
            "event",
            "--start",
            "2099-12-30T14:00",
            "--end",
            "15:30",
            "--color",
            "#C4588F",
        ]);
        assert_eq!(e["kind"], "event");
        assert_eq!(
            e["schedule"]["start"],
            json!({"day":"2099-12-30","time":"14:00"})
        );
        assert_eq!(e["schedule"]["end"]["time"], "15:30");
        assert_eq!(e["color"], "#C4588F");
        let id = e["id"].as_str().unwrap();
        assert_eq!(todo(&["edit", id, "--color", "青玉"])["color"], "#087F5B");
        assert_eq!(
            todo(&["edit", id, "--color", "#aabbcc"])["color"],
            "#AABBCC"
        );
        let all = todo(&[
            "add",
            "全天",
            "--kind",
            "event",
            "--start",
            "2099-12-30",
            "--all-day",
            "--color",
            "暖金",
        ]);
        assert_eq!(all["color"], "#C08424");
        assert_eq!(all["schedule"]["all_day"], true);
        assert_eq!(all["schedule"]["end"], all["schedule"]["start"]);
        let late = todo(&[
            "add",
            "跨年",
            "--kind",
            "event",
            "--start",
            "2099-12-31T23:30",
        ]);
        assert_eq!(
            late["schedule"]["end"],
            json!({"day":"2100-01-01","time":"00:30"})
        );
        assert_eq!(late["color"], "#4C97D8");
        validation(&env, &["add", "待办", "--color", "暖金"]);
        validation(&env, &["edit", id, "--color", "red"]);
        validation(&env, &["edit", id, "--no-schedule"]);
    }

    #[test]
    fn i4_multiple_reminders() {
        let env = Env::new();
        let todo = |args: &[&str]| todo_json(&env, args);
        let t = todo(&[
            "add",
            "报告",
            "--start",
            "2099-12-30T15:00",
            "--remind",
            "0",
            "--remind",
            "15",
            "--remind",
            "1440",
            "--remind-alarm",
        ]);
        let id = t["id"].as_str().unwrap();
        assert_eq!(t["reminders"], json!([0, 15, 1440]));
        assert_eq!(t["remind_alarm"], true);
        assert_eq!(todo(&["show", id])["remind_alarm"], true);
        assert_eq!(
            todo(&["edit", id, "--remind-alarm", "false"])["remind_alarm"],
            false
        );
        assert_eq!(
            todo(&["show", id])["remind_times"],
            json!(["2099-12-30T15:00", "2099-12-30T14:45", "2099-12-29T15:00"])
        );
        let text = env.cli(&["todo", "show", id]).1;
        assert!(text.contains("准时、提前 15 分钟、提前 1 天"), "{text}");
        assert_eq!(
            todo(&["edit", id, "--remind", "527040,15,0", "--remind", "0,1,2"])["reminders"],
            json!([0, 1, 2, 15, 527040])
        );
        assert_eq!(todo(&["edit", id, "--no-remind"])["reminders"], json!([]));
        assert_eq!(
            todo(&["add", "静默", "--due", "2099-12-30", "--no-remind"])["reminders"],
            json!([])
        );
        for bad in ["0,1,2,3,4,5", "-1", "527041"] {
            validation(&env, &["edit", id, "--remind", bad]);
        }
        assert_eq!(
            env.cli(&["todo", "add", "冲突", "--remind", "1", "--no-remind"])
                .0,
            2
        );
    }

    #[test]
    fn i5_legacy_start() {
        let env = Env::new();
        let t = todo_json(&env, &["add", "旧脚本", "--start", "2099-12-30T15:00"]);
        assert_eq!(t["kind"], "todo");
        assert!(t["schedule"]["start"].is_null());
        assert_eq!(
            t["schedule"]["end"],
            json!({"day":"2099-12-30","time":"15:00"})
        );
        for flag in ["--start", "--due", "--end"] {
            let msg = validation(&env, &["add", "旧时段", flag, "2099-12-30/morning"]);
            assert!(
                msg.contains("时段") && msg.contains("--due") && msg.contains("T09:00"),
                "{msg}"
            );
        }
        assert!(env.cli(&["todo", "add", "--help"]).1.contains("到期"));
    }

    #[test]
    fn i6_change_kind() {
        let env = Env::new();
        let todo = |args: &[&str]| todo_json(&env, args);
        let t = todo(&["add", "转换", "--due", "2099-12-30T15:00"]);
        let id = t["id"].as_str().unwrap();
        let event = todo(&["edit", id, "--kind", "event", "--color", "藤紫"]);
        assert_eq!(event["kind"], "event");
        assert_eq!(event["schedule"]["start"], t["schedule"]["end"]);
        assert_eq!(event["schedule"]["end"]["time"], "16:00");
        let back = todo(&["edit", id, "--kind", "todo"]);
        assert_eq!(back["kind"], "todo");
        assert_eq!(back["schedule"]["end"], event["schedule"]["end"]);
        assert!(back["color"].is_null());
        assert_eq!(todo(&["edit", id, "--kind", "event"])["color"], "#6A4FBE");
        todo(&["edit", id, "--kind", "todo", "--due", "2099-12-31"]);
        let child = todo(&["add", "子任务", "--parent", id, "--due", "09:00"]);
        assert_eq!(child["schedule"]["end"], json!({"day":null,"time":"09:00"}));
        assert!(validation(&env, &["edit", id, "--kind", "event"]).contains("子任务"));
    }

    #[test]
    fn i7_event_cannot_complete() {
        let env = Env::new();
        let event = todo_json(
            &env,
            &[
                "add",
                "晨会",
                "--start",
                "2099-12-30T10:00",
                "--end",
                "11:00",
            ],
        );
        assert_eq!(event["kind"], "event");
        for cmd in ["done", "reopen"] {
            assert!(validation(&env, &[cmd, event["id"].as_str().unwrap()])
                .contains("日程到点自动结束，不用打勾"));
        }
    }

    #[test]
    fn i8_list_kind_and_counts() {
        let env = Env::new();
        let todo = |args: &[&str]| todo_json(&env, args);
        let day = "2001-01-02";
        todo(&["add", "未排期"]);
        todo(&["add", "交表", "--start", day]);
        todo(&[
            "add",
            "开会",
            "--start",
            "2001-01-02T15:00",
            "--end",
            "16:00",
        ]);
        let all = todo(&["list", "--day", day]);
        assert_eq!(all["total_count"], 2);
        assert_eq!(all["done_count"], 1);
        assert_eq!(all["planned"][0]["kind"], "event");
        assert_eq!(all["planned"][1]["kind"], "todo");
        let range = ["list", "--from", day, "--to", day];
        assert_eq!(todo(&range).as_array().unwrap().len(), 2);
        for (kind, done) in [("event", 1), ("todo", 0)] {
            let agenda = todo(&["list", "--day", day, "--kind", kind]);
            assert_eq!(agenda["planned"].as_array().unwrap().len(), 1);
            assert_eq!(agenda["planned"][0]["kind"], kind);
            assert_eq!(agenda["total_count"], 1);
            assert_eq!(agenda["done_count"], done);
            let list = todo(&[&range[..], &["--kind", kind]].concat());
            assert_eq!(list.as_array().unwrap().len(), 1);
            assert_eq!(list[0]["kind"], kind);
            let text = env.cli(&["todo", "list", "--day", day, "--kind", kind]).1;
            assert!(text.contains(&format!("已完成 {done}/1")), "{text}");
        }
        for flag in ["--overdue", "--undated"] {
            let list = todo(&["list", flag]);
            assert_eq!(list.as_array().unwrap().len(), 1);
            assert_eq!(list[0]["kind"], "todo");
            assert_eq!(todo(&["list", flag, "--kind", "todo"]), list);
            assert_eq!(todo(&["list", flag, "--kind", "event"]), json!([]));
        }
        assert_eq!(todo(&["list", "--kind", "event"])["total_count"], 0);
        assert_eq!(
            todo(&["list", "--kind", "todo"])["carried"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn i9_show_state_and_text() {
        let env = Env::new();
        let today = local_today();
        for (day, state, label) in [
            ("2001-01-02", "ended", "已结束"),
            (today.as_str(), "ongoing", "进行中"),
            ("2099-01-02", "upcoming", "未开始"),
        ] {
            let e = todo_json(
                &env,
                &["add", "展览", "--start", day, "--end", day, "--all-day"],
            );
            let id = e["id"].as_str().unwrap();
            let show = todo_json(&env, &["show", id]);
            assert_eq!(show["event_state"], state);
            assert_eq!(show["status"], "open");
            let (code, text) = env.cli(&["todo", "show", id]);
            assert_eq!(code, 0);
            for part in ["日程", label, "全天", &format!("{day} 至 {day}")] {
                assert!(text.contains(part), "{text}");
            }
            assert!(!text.contains("[ ]") && !text.contains("[x]"), "{text}");
        }
        let t = todo_json(&env, &["add", "旧待办", "--start", "2001-01-02T08:30"]);
        let id = t["id"].as_str().unwrap();
        let days = todo_json(&env, &["show", id])["overdue_days"].clone();
        let text = env.cli(&["todo", "show", id]).1;
        assert!(
            text.contains(&format!("延期 {days} 天")) && text.contains("08:30 到期"),
            "{text}"
        );
        // 到期当分钟不逾期，午夜这一分钟没有更早的今日钟点。
        if dashboard_core::context_service::local_now().minute > 0 {
            todo_json(&env, &["edit", id, "--due", &format!("{today}T00:00")]);
            let text = env.cli(&["todo", "show", id]).1;
            assert!(
                text.contains("已逾期") && !text.contains("延期 0 天"),
                "{text}"
            );
        }
    }

    #[test]
    fn i10_stdin_keys() {
        let env = Env::new();
        let (code, body) = todo_stdin(
            &env,
            r##"[{"title":"讲座","kind":"event","schedule":{"start":{"day":"2099-01-02","time":"15:00"}},"color":"#c4588f","reminders":[15,0,15]},{"title":"听课","kind":"todo","schedule":{"end":{"day":"2099-01-02"}},"reminders":null}]"##,
        );
        assert_eq!(code, 0, "{body}");
        let data = &body["data"];
        assert_eq!(data[0]["kind"], "event");
        assert_eq!(data[0]["color"], "#C4588F");
        assert_eq!(data[0]["reminders"], json!([0, 15]));
        assert_eq!(data[1]["reminders"], json!([]));
        for (entry, old, hint) in [
            (
                json!({"title":"旧提醒","remind_minutes":null}),
                "remind_minutes",
                "reminders",
            ),
            (
                json!({"title":"旧时段","schedule":{"start":{"day":"2099-01-02","period":"morning"}}}),
                "period",
                "钟点",
            ),
            (
                json!({"title":"空时段","schedule":{"start":{"period":null}}}),
                "period",
                "钟点",
            ),
        ] {
            let (code, body) = todo_stdin(&env, &json!([{"title":"不应写入"},entry]).to_string());
            assert_eq!(code, 2);
            assert_eq!(body["error"]["code"], "validation");
            let msg = body["error"]["message"].as_str().unwrap();
            assert!(msg.contains(old) && msg.contains(hint), "{msg}");
        }
        assert_eq!(todo_json(&env, &["list", "--undated"]), json!([]));
    }

    #[test]
    fn i11_stats_and_heatmap() {
        let env = Env::new();
        let day = add_days(&local_today(), -1).unwrap();
        todo_json(
            &env,
            &["add", "参展", "--start", &day, "--end", &day, "--all-day"],
        );
        let report = command_json(&env, "stats", &["report", "--scope", "week", "--rolling"]);
        assert_eq!(report["event_count"], 1);
        assert_eq!(report["on_time_count"], 0);
        let series = report["series"].as_array().unwrap();
        assert!(series.iter().all(|p| p["event_count"].is_number()));
        assert_eq!(series.iter().filter(|p| p["event_count"] == 1).count(), 1);
        let map = todo_json(&env, &["heatmap", "--weeks", "2"]);
        let days = map["days"].as_array().unwrap();
        assert!(days.iter().all(|d| d["event_count"].is_number()));
        assert_eq!(
            days.iter().find(|d| d["day"] == day).unwrap()["event_count"],
            1
        );
        let args = ["completed", "--from", &day, "--to", &day];
        let items = command_json(&env, "stats", &args);
        assert_eq!(items[0]["kind"], "event");
        assert_eq!(items[0].get("band"), Some(&Value::Null));
        let text = env.cli(&[&["stats"][..], &args].concat()).1;
        assert!(text.contains("日程") && !text.contains("按时"), "{text}");
    }

    #[test]
    fn i12_yesterday_to_tomorrow() {
        let env = Env::new();
        let today = local_today();
        let yesterday = add_days(&today, -1).unwrap();
        let tomorrow = add_days(&today, 1).unwrap();
        let todo = |args: &[&str]| todo_json(&env, args);
        let report = || command_json(&env, "stats", &["report", "--scope", "week", "--rolling"]);
        let t = todo(&["add", "交表", "--due", &yesterday]);
        let check_late = |item: &Value| {
            let list = todo(&["list", "--overdue"]);
            assert_eq!(list[0]["id"], item["id"]);
            assert_eq!(list[0]["overdue_days"], 1);
        };
        check_late(&t);
        todo(&["done", t["id"].as_str().unwrap()]);
        assert_eq!(report()["done_count"], 1);
        let e = todo(&[
            "add",
            "昨日会议",
            "--kind",
            "event",
            "--start",
            &format!("{yesterday}T15:00"),
            "--end",
            "16:00",
        ]);
        let id = e["id"].as_str().unwrap();
        let shown = todo(&["show", id]);
        assert_eq!(shown["event_state"], "ended");
        assert_eq!(shown["remind_times"], json!([]));
        assert_eq!(report()["done_count"], 2);
        let yesterday_items = command_json(
            &env,
            "stats",
            &["completed", "--from", &yesterday, "--to", &yesterday],
        );
        assert_eq!(yesterday_items[0]["id"], id);
        assert_eq!(yesterday_items[0]["completed_time"], "16:00");
        todo(&["edit", id, "--kind", "todo"]);
        check_late(&e);
        assert_eq!(report()["event_count"], 0);
        let next = todo(&[
            "add",
            "明日会议",
            "--kind",
            "event",
            "--start",
            &format!("{tomorrow}T15:00"),
        ]);
        assert_eq!(
            todo(&["show", next["id"].as_str().unwrap()])["event_state"],
            "upcoming"
        );
    }
}

#[test]
fn t1_t2_t3_connectors_reminders_and_system_writes() {
    use serde_json::json;
    let env = Env::new();
    let list = command_json(&env, "connector", &["list"]);
    assert_eq!(list[0]["state"], "mobile_only");
    assert_eq!(list[0]["note"], "只在手机上可用");
    assert_eq!(
        command_json(&env, "connector", &["show", "系统日历"])["id"],
        "system_calendar"
    );
    assert_eq!(env.cli(&["connector", "show", "unknown", "--json"]).0, 3);
    assert_eq!(command_json(&env, "connector", &["links"]), json!([]));
    use dashboard_storage::system_link_repo::{self, Key, Record};
    system_link_repo::insert(
        &env.core_conn(),
        &Record {
            id: "scl_local".into(),
            key: Key::todo("tdo_local"),
            origin: "system".into(),
            calendar_id: "5".into(),
            calendar_key: "不可公开".into(),
            event_id: Some("61".into()),
            baseline: Some(json!({"title":"私密标题","location":"地址"}).to_string()),
            recent: None,
            state: "linked".into(),
            note: None,
            updated_at: chrono::Utc::now(),
        },
    )
    .unwrap();
    assert_eq!(
        command_json(&env, "connector", &["links"]),
        json!([{"id":"scl_local","entity_id":"tdo_local","event_id":"61","state":"linked"}])
    );
    assert_eq!(
        command_json(&env, "reminder", &["upcoming", "--limit", "1"]),
        json!([])
    );
    assert_eq!(
        env.cli(&["reminder", "upcoming", "--limit", "0", "--json"])
            .0,
        2
    );
    for name in [
        "system_calendar.export",
        "system_calendar.to_todo",
        "system_calendar.delete",
        "system_calendar.edit",
    ] {
        let args = if name == "system_calendar.edit" {
            r#"{"target":"c1","title":"开会"}"#
        } else {
            r#"{"targets":["s1"]}"#
        };
        assert_eq!(
            env.cli(&["action", "run", name, "--args", args, "--json"])
                .0,
            4
        );
    }
}
