# Tasks 013: 特殊日

## 测试清单

- [x] T1 迁移 V11 → V12：旧数据逐行不变，重复迁移无副作用
- [x] T2 创建：缺省颜色与重复；名称、备注、颜色、日期、提醒的校验；提醒去重与排序
- [x] T3 下一次：今天、昨天、跨年、2 月 29 日、起始日在未来、不重复已过
- [x] T4 年数：生日、纪念日、倒数日；`elapsed_days`
- [x] T5 下一个提醒：当天已过与未过、提前跨月跨年、无提醒、不重复已过
- [x] T6 某一天：起始日前后、过去与未来、同一天多个的次序；`day_agenda` 与 `calendar` 一致；不影响徽标
- [x] T7 排序：新建在最后、完整次序、漏列、非法编号整体拒绝、只写变了的
- [x] T8 首页：默认前 3、跳过已过期、手动选择与清空、超过 5 个拒绝、删除后的回退、合并后超过 5 张
- [x] T9 批量删除与恢复：回滚、幂等
- [x] T10 每个写操作有活动记录与变更记录；没变的字段不写
- [x] T11 同步：乱序、重复、并发改不同字段、非法字段只跳过该字段、改动先于创建到达时不显示
- [x] T12 两库一服互见
- [x] T13 CLI 链路、退出码、协议号 10；Tauri 入参的 camelCase

## 实现

- [x] domain：`SpecialDay` 等类型与 id 前缀
- [x] storage：`SCHEMA_V12`、`special_day_repo`
- [x] core：`special_day.rs`、`special_day_service.rs`、`sync_merge` 新实体、`DayAgenda.special_days`
- [x] protocol：`SCHEMA_VERSION = "10"`
- [x] cli：`special_day_cmd.rs`
- [x] tauri：`special_day_commands.rs`
- [x] 门禁、dev-log、索引

## 实施记录

- 核心层由 Codex 实现、本会话审查，四个包 186 项测试通过，含两库一服互见。
- 重复的提醒直接拒绝，不自动去重。
- `set_home` 会清掉已删除条目以前的首页次序，恢复它们时不会挤进首页。
- Tauri 的提醒入参同时接受 `daysBefore` 和 `days_before`，返回一律是 `days_before`。
- 对照前端分支后改了默认次序：没手动排过时按离今天远近排（`sort_order` 为 0），第一次手动排序后固定。
