# Tasks 013: 特殊日

## 测试清单

- [ ] T1 迁移 V11 → V12：旧数据逐行不变，重复迁移无副作用
- [ ] T2 创建：缺省颜色与重复；名称、备注、颜色、日期、提醒的校验；提醒去重与排序
- [ ] T3 下一次：今天、昨天、跨年、2 月 29 日、起始日在未来、不重复已过
- [ ] T4 年数：生日、纪念日、倒数日；`elapsed_days`
- [ ] T5 下一个提醒：当天已过与未过、提前跨月跨年、无提醒、不重复已过
- [ ] T6 某一天：起始日前后、过去与未来、同一天多个的次序；`day_agenda` 与 `calendar` 一致；不影响徽标
- [ ] T7 排序：新建在最后、完整次序、漏列、非法编号整体拒绝、只写变了的
- [ ] T8 首页：默认前 3、跳过已过期、手动选择与清空、超过 5 个拒绝、删除后的回退、合并后超过 5 张
- [ ] T9 批量删除与恢复：回滚、幂等
- [ ] T10 每个写操作有活动记录与变更记录；没变的字段不写
- [ ] T11 同步：乱序、重复、并发改不同字段、非法字段只跳过该字段、改动先于创建到达时不显示
- [ ] T12 两库一服互见
- [ ] T13 CLI 链路、退出码、协议号 10；Tauri 入参的 camelCase

## 实现

- [ ] domain：`SpecialDay` 等类型与 id 前缀
- [ ] storage：`SCHEMA_V12`、`special_day_repo`
- [ ] core：`special_day.rs`、`special_day_service.rs`、`sync_merge` 新实体、`DayAgenda.special_days`
- [ ] protocol：`SCHEMA_VERSION = "10"`
- [ ] cli：`special_day_cmd.rs`
- [ ] tauri：`special_day_commands.rs`
- [ ] 门禁、dev-log、索引

## 实施记录

（实施后填写）
