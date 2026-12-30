import { describe, expect, it } from "vitest";
import { demoDays } from "./demo/source";
import { dayChanges, toDayForm, toDayInput } from "./form";

const mom = demoDays().find((d) => d.id === "mom")!;

describe("特殊日和面板取值互换", () => {
  it("来回一次不变", () => {
    const { id: _, source: _s, source_readonly: _r, ...rest } = mom;
    expect(toDayInput(toDayForm(mom))).toEqual(rest);
    expect(toDayForm(mom).remind).toEqual({ days_before: [1, 0], time: "09:00" });
  });

  it("只带改过的字段，没动的提醒保留各自的钟点", () => {
    const mixed = { ...mom, reminders: [{ days_before: 3, time: "20:00" }, { days_before: 0, time: "08:00" }] };
    const form = toDayForm(mixed);
    expect(dayChanges(mixed, form)).toEqual({});
    expect(dayChanges(mixed, { ...form, notes: "" })).toEqual({ note: null });
    expect(dayChanges(mixed, { ...form, remind: null })).toEqual({ reminders: [] });
  });
});
