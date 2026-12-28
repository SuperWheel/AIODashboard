use dashboard_domain::ResultCard;

pub fn action_label(name: &str) -> Option<&'static str> {
    Some(match name {
        "todo.create" => "新建待办",
        "todo.update" => "修改待办",
        "todo.complete" => "完成待办",
        "special_day.create" => "新建特殊日",
        "settings.update" => "修改设置",
        "open.page" => "打开页面",
        "open.new" => "打开新建",
        "stats.summary" => "查看统计",
        "todo.list" => "查看待办",
        "todo.search" => "搜索待办",
        "day.agenda" => "查看安排",
        "special_day.upcoming" => "查看特殊日",
        "model_key.manage" => "管理模型密钥",
        "sync_account.manage" => "管理同步账号",
        "data.clear" => "清空数据",
        _ => return None,
    })
}

pub fn tool_label(name: &str) -> &'static str {
    match name {
        "query" => "查询",
        "propose" => "整理卡片",
        _ => "调用工具",
    }
}

pub fn result_summary(card: &ResultCard) -> (Option<String>, Option<String>) {
    let result = match &card.headline {
        Some(h) => format!("{} {}", h.value, h.unit),
        None => format!("{} 条", card.rows.len().saturating_add(card.more)),
    };
    (Some(card.title.clone()), Some(result))
}
