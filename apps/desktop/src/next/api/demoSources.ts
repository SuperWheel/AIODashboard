import { createDemoDays } from "../days/demo/source";
import { setClock } from "../model/clock";
import { sampleModelSource } from "../settings/model/sample";
import { createSampleSettingsSource } from "../settings/source";
import { sampleStatsSource } from "../stats/sample";
import { createSampleSystemSource } from "../system/sample";
import { createDemoSource } from "./demo";
import { CALENDAR_EXTRAS, DEMO_TODAY } from "./demoCalendar";
import type { AppSources } from "./sources";

/** 全部页面的示例数据：日期停在画板那一天，钟点照常走，写入只存在内存里。 */
export function createDemoSources(): AppSources {
  const [year, month, date] = DEMO_TODAY.split("-").map(Number);
  setClock(() => {
    const now = new Date();
    now.setFullYear(year, month - 1, date);
    return now;
  });
  return {
    todo: createDemoSource(DEMO_TODAY, CALENDAR_EXTRAS),
    days: createDemoDays(),
    stats: sampleStatsSource,
    settings: createSampleSettingsSource(),
    model: sampleModelSource,
    system: createSampleSystemSource(),
  };
}
