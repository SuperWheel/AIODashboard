import type { ResultCard } from "./client";

export interface ResultGroup {
  /** stats 是带大数字的统计，list 是查询、搜索、清单 */
  kind: "stats" | "list";
  results: ResultCard[];
}

const kindOf = (result: ResultCard): ResultGroup["kind"] => (result.headline ? "stats" : "list");

/** 屏幕上看得到的内容全都一样才算重复；编号和查询方式不同不算 */
const lookOf = ({ title, headline, rows, more, url }: ResultCard) =>
  JSON.stringify([title, headline?.value, headline?.unit, rows.map((row) => [row.title, row.text, row.url]), more, url]);

/** 一条回复里的结果按类合并，每组一张卡。组和组里的结果都按第一次出现的先后排，重复的只留第一次。 */
export function groupResults(results: ResultCard[]): ResultGroup[] {
  const seen = new Set<string>();
  const groups: ResultGroup[] = [];
  for (const result of results) {
    const look = lookOf(result);
    if (seen.has(look)) continue;
    seen.add(look);
    const kind = kindOf(result);
    const group = groups.find((g) => g.kind === kind);
    if (group) group.results.push(result);
    else groups.push({ kind, results: [result] });
  }
  return groups;
}

/** 合并后卡片顶上那一行 */
export const groupTitle = (results: ResultCard[]) =>
  `查了 ${results.length} 项${kindOf(results[0]) === "stats" ? "统计" : ""}`;
