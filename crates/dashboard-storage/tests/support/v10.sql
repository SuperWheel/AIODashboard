-- V10 服务写出的七种旧写法与提前完成场景，保留迁移涉及的表。
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
INSERT INTO "app_settings" VALUES('device_id','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','2026-12-27T13:57:09.365177+00:00');
CREATE TABLE sync_field_clock (
    entity_id TEXT NOT NULL, field TEXT NOT NULL, hlc TEXT NOT NULL,
    PRIMARY KEY(entity_id,field)
);
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','completion','1798379829370:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','deleted','1798379829370:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','notes','1798379829370:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','planned_day','1798379829370:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','sort_order','1798379829370:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','title','1798379829370:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','completion','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','deleted','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','notes','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','planned_day','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','sort_order','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','time','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','title','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','completion','1798379829410:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','deleted','1798379829382:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','notes','1798379829382:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','planned_day','1798379829382:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','sort_order','1798379829382:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','time','1798379829382:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','title','1798379829382:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','completion','1798379829413:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','deleted','1798379829385:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','notes','1798379829385:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','planned_day','1798379829385:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','sort_order','1798379829385:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','time','1798379829385:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','title','1798379829385:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','completion','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','deleted','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','notes','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','parent_id','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','planned_day','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','sort_order','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','title','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','completion','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','deleted','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','notes','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','parent_id','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','planned_day','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','sort_order','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','time','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','title','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','completion','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','deleted','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','notes','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','parent_id','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','planned_day','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','sort_order','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','time','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','title','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','completion','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','deleted','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','notes','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','parent_id','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','planned_day','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','sort_order','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','title','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('att_01a2b7ca-789d-7991-af62-fa95558108b2','deleted','1798379829405:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('att_01a2b7ca-789d-7991-af62-fa95558108b2','meta','1798379829405:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
INSERT INTO "sync_field_clock" VALUES('att_01a2b7ca-789d-7991-af62-fa95558108b2','sort_order','1798379829405:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9');
CREATE TABLE sync_ops (
    op_id TEXT PRIMARY KEY, device_id TEXT NOT NULL, hlc TEXT NOT NULL,
    entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, patch TEXT NOT NULL,
    origin TEXT NOT NULL CHECK(origin IN ('local','remote')), server_seq INTEGER, created_at TEXT NOT NULL
);
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-787a-7bf0-88e1-29327dcc3a3d','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829370:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","planned_day":"2026-12-28","sort_order":0.0,"title":"日期"}','local',NULL,'2026-12-27T13:57:09.370689+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-7880-71b3-8e5b-2f8872473341','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829376:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","planned_day":"2026-12-25","sort_order":0.0,"time":{"kind":"at","value":"09:00"},"title":"时刻"}','local',NULL,'2026-12-27T13:57:09.376621+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-7886-7450-9949-51fbd72afbef','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829382:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","planned_day":"2026-12-26","sort_order":0.0,"time":{"kind":"before","value":"18:00"},"title":"截止"}','local',NULL,'2026-12-27T13:57:09.382021+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-7889-7000-bdd7-46193bf4dd3d','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829385:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","planned_day":"2026-12-27","sort_order":0.0,"time":{"kind":"period","value":"afternoon"},"title":"时段"}','local',NULL,'2026-12-27T13:57:09.385543+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-788e-78b2-ae5b-7356e96c8dbc','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829390:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","parent_id":"tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b","planned_day":null,"sort_order":0.0,"title":"跟随"}','local',NULL,'2026-12-27T13:57:09.390507+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-7891-7d31-8e9e-82ad6f1442f5','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829393:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","parent_id":"tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b","planned_day":null,"sort_order":0.0,"time":{"kind":"at","value":"11:00"},"title":"跟随时刻"}','local',NULL,'2026-12-27T13:57:09.393721+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-7896-7b81-8702-7e767d105972','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829398:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","parent_id":"tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b","planned_day":null,"sort_order":0.0,"time":{"kind":"before","value":"16:00"},"title":"跟随截止"}','local',NULL,'2026-12-27T13:57:09.398955+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-7899-77e3-bfa4-991500762517','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829401:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','{"completion":{"completed_at":null,"completed_day":null,"status":"open"},"deleted":false,"notes":"","parent_id":"tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b","planned_day":"2026-12-27","sort_order":0.0,"title":"提前"}','local',NULL,'2026-12-27T13:57:09.401914+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-789d-7991-af62-faa5f7909f84','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829405:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo_attachment','att_01a2b7ca-789d-7991-af62-fa95558108b2','{"deleted":false,"meta":{"blob_sha256":null,"height":null,"kind":"link","mime":null,"size_bytes":null,"title":null,"todo_id":"tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149","url":"https://example.org","width":null},"sort_order":0.0}','local',NULL,'2026-12-27T13:57:09.405517+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-78a2-7972-aa63-6ae658f1009f','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829410:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','{"completion":{"completed_at":"2026-12-27T13:57:09.410590Z","completed_day":"2026-12-27","status":"done"}}','local',NULL,'2026-12-27T13:57:09.410620+00:00');
INSERT INTO "sync_ops" VALUES('op_01a2b7ca-78a5-7f81-b697-42d130926353','dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','1798379829413:00000:dev_01a2b7ca-7875-7a20-b8ad-d1e8d95decb9','todo','tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','{"completion":{"completed_at":"2026-12-27T13:57:09.413345Z","completed_day":"2026-12-27","status":"done"}}','local',NULL,'2026-12-27T13:57:09.413373+00:00');
CREATE TABLE todo_attachments (
    id TEXT PRIMARY KEY, todo_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('link','image')),
    url TEXT, title TEXT, blob_sha256 TEXT, mime TEXT, size_bytes INTEGER, width INTEGER, height INTEGER,
    sort_order REAL NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT
);
INSERT INTO "todo_attachments" VALUES('att_01a2b7ca-789d-7991-af62-fa95558108b2','tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','link','https://example.org',NULL,NULL,NULL,NULL,NULL,NULL,0.0,'2026-12-27T13:57:09.405517+00:00',NULL);
CREATE TABLE todos (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL,
    planned_day TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','done')),
    completed_at TEXT, completed_day TEXT, sort_order REAL NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
, time_kind TEXT CHECK(time_kind IN ('at','before','period')), time_value TEXT, parent_id TEXT, day_inherited INTEGER NOT NULL DEFAULT 0 CHECK(day_inherited IN (0,1)));
INSERT INTO "todos" VALUES('tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b','日期','','2026-12-28','open',NULL,NULL,0.0,'2026-12-27T13:57:09.370689+00:00','2026-12-27T13:57:09.370689+00:00',NULL,NULL,NULL,NULL,0);
INSERT INTO "todos" VALUES('tdo_01a2b7ca-7880-71b3-8e5b-2f7c03b63149','时刻','','2026-12-25','open',NULL,NULL,0.0,'2026-12-27T13:57:09.376621+00:00','2026-12-27T13:57:09.376621+00:00',NULL,'at','09:00',NULL,0);
INSERT INTO "todos" VALUES('tdo_01a2b7ca-7885-71f1-bb0d-80c9a902a7b4','截止','','2026-12-26','done','2026-12-27T13:57:09.410590+00:00','2026-12-27',0.0,'2026-12-27T13:57:09.382021+00:00','2026-12-27T13:57:09.410620+00:00',NULL,'before','18:00',NULL,0);
INSERT INTO "todos" VALUES('tdo_01a2b7ca-7889-7000-bdd7-46047850e72b','时段','','2026-12-27','done','2026-12-27T13:57:09.413345+00:00','2026-12-27',0.0,'2026-12-27T13:57:09.385543+00:00','2026-12-27T13:57:09.413373+00:00',NULL,'period','afternoon',NULL,0);
INSERT INTO "todos" VALUES('tdo_01a2b7ca-788e-78b2-ae5b-7346b3882586','跟随','','2026-12-27','open',NULL,NULL,0.0,'2026-12-27T13:57:09.390507+00:00','2026-12-27T13:57:09.390507+00:00',NULL,NULL,NULL,'tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b',1);
INSERT INTO "todos" VALUES('tdo_01a2b7ca-7891-7d31-8e9e-829c0d275950','跟随时刻','','2026-12-27','open',NULL,NULL,0.0,'2026-12-27T13:57:09.393721+00:00','2026-12-27T13:57:09.393721+00:00',NULL,'at','11:00','tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b',1);
INSERT INTO "todos" VALUES('tdo_01a2b7ca-7896-7b81-8702-7e6eac959e44','跟随截止','','2026-12-27','open',NULL,NULL,0.0,'2026-12-27T13:57:09.398955+00:00','2026-12-27T13:57:09.398955+00:00',NULL,'before','16:00','tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b',1);
INSERT INTO "todos" VALUES('tdo_01a2b7ca-7899-77e3-bfa4-9903b0292d38','提前','','2026-12-27','open',NULL,NULL,0.0,'2026-12-27T13:57:09.401914+00:00','2026-12-27T13:57:09.401914+00:00',NULL,NULL,NULL,'tdo_01a2b7ca-787a-7bf0-88e1-292f6bd9b29b',0);
PRAGMA user_version=10;
