use dashboard_domain::ResultCard;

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
