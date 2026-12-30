import { invoke } from "@tauri-apps/api/core";
import { itemRef } from "./exportTypes";
import type { SystemSource } from "./types";

export const tauriSystemSource: SystemSource = {
  hub: () => invoke("connector_hub"),
  requestConnector: (id) => invoke("connector_request", { id }),
  connect: (id) => invoke("connector_connect", { id }),
  stop: (id, clear) => invoke("connector_stop", { id, clear }),
  connectors: () => invoke("connector_list"),
  connector: (id) => invoke("connector_show", { id }),
  setConnector: (id, patch) => invoke("connector_set", { id, patch }),
  calendars: () => invoke("system_calendar_calendars"),
  events: (from, to) => invoke("system_calendar_range", { from, to }),
  openEvent: ({ event_id, begin, end }) =>
    invoke("system_calendar_open", { eventId: event_id, begin, end }),
  openSettings: (kind) => invoke("system_settings_open", { kind }),
  reminderStatus: () => invoke("reminder_status"),
  requestReminder: () => invoke("reminder_request"),
  refreshReminders: () => invoke("reminder_refresh"),
  takeMissed: () => invoke("reminder_take_missed"),
  takeOpened: () => invoke("reminder_take_opened"),
  exportStatus: () => invoke("system_export_status"),
  requestExport: () => invoke("system_export_request"),
  previewExport: (calendarId) => invoke("system_export_preview", { calendarId: calendarId ?? null }),
  confirmExport: (token, include) =>
    invoke("system_export_confirm", { token, include: include.map(itemRef) }),
  disableExport: (mode) => invoke("system_export_disable", { mode }),
  syncExport: () => invoke("system_export_sync"),
  decideMissing: (items, choice) =>
    invoke("system_export_decide", { items: items.map(itemRef), choice }),
  rewriteExport: () => invoke("system_export_rewrite"),
  restoreDeleted: (items) => invoke("system_export_restore", { items: items.map(itemRef) }),
  revertConflict: (id) => invoke("system_export_revert", { id }),
  exportItem: (kind, id) => invoke("system_export_item", { kind, id }),
  eventDetail: ({ event_id, calendar_id, begin }) =>
    invoke("system_calendar_detail", { eventId: event_id, calendarId: calendar_id, begin }),
  convertEvent: (token, scope) => invoke("system_calendar_convert", { token, scope }),
  deleteEvent: (token, scope, guestsConfirmed) =>
    invoke("system_calendar_delete", { token, scope, guestsConfirmed }),
  editEvent: (token, scope, form, guestsConfirmed) =>
    invoke("system_calendar_edit", { token, scope, form, guestsConfirmed }),
  confirmDeletes: (items) =>
    invoke("system_calendar_confirm_delete", { items: items.map(itemRef) }),
  keepOriginals: (items) =>
    invoke("system_calendar_keep_original", { items: items.map(itemRef) }),
  previewWithdraw: () => invoke("system_todo_withdraw_preview"),
  withdrawTodos: (token) => invoke("system_todo_withdraw", { token }),
  previewDays: () => invoke("system_days_preview"),
  confirmDays: (token, skip) => invoke("system_days_confirm", { token, skip }),
  disableDays: (mode) => invoke("system_days_disable", { mode }),
};
