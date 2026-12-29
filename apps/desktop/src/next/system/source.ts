import { invoke } from "@tauri-apps/api/core";
import type { SystemSource } from "./types";

export const tauriSystemSource: SystemSource = {
  connectors: () => invoke("connector_list"),
  connector: (id) => invoke("connector_show", { id }),
  setConnector: (id, patch) => invoke("connector_set", { id, patch }),
  requestCalendar: () => invoke("system_calendar_request"),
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
};
