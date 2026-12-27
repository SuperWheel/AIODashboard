import { GROUPS, type SettingItem } from "./catalog";

export interface Segment {
  text: string;
  hit: boolean;
}

export interface SearchHit {
  item: SettingItem;
  name: Segment[];
  group: Segment[];
  value: Segment[];
}

const fold = (text: string) => text.toLowerCase();

/** 把文字按命中切成几段，大小写不算差别。 */
export function highlight(text: string, query: string): Segment[] {
  const needle = fold(query.trim());
  const source = fold(text);
  // 个别字符转小写后长度会变，位置对不上时宁可不标
  if (!needle || !text || source.length !== text.length) return text ? [{ text, hit: false }] : [];
  const segments: Segment[] = [];
  let from = 0;
  for (let at = source.indexOf(needle); at >= 0; at = source.indexOf(needle, from)) {
    if (at > from) segments.push({ text: text.slice(from, at), hit: false });
    segments.push({ text: text.slice(at, at + needle.length), hit: true });
    from = at + needle.length;
  }
  if (from < text.length) segments.push({ text: text.slice(from), hit: false });
  return segments;
}

export function groupPath(item: SettingItem): string {
  return item.parent ? `${GROUPS[item.group]} · ${item.parent}` : GROUPS[item.group];
}

/**
 * 名称、分组名、取值三处都算匹配。名称命中的在前，其次是分组，最后是取值；
 * 同一处里命中位置靠前的在前。一条结果只标最靠前的那一处，免得满屏都是底色。
 */
export function searchSettings(items: SettingItem[], query: string): SearchHit[] {
  const needle = fold(query.trim());
  if (!needle) return [];
  const plain = (text: string): Segment[] => (text ? [{ text, hit: false }] : []);
  return items
    .flatMap((item, order) => {
      const fields = [item.name, groupPath(item), item.value];
      const field = fields.findIndex((text) => fold(text).includes(needle));
      if (field < 0) return [];
      const [name, group, value] = fields.map((text, i) =>
        i === field ? highlight(text, query) : plain(text),
      );
      const at = fold(fields[field]).indexOf(needle);
      return [{ hit: { item, name, group, value }, field, at, order }];
    })
    .sort((a, b) => a.field - b.field || a.at - b.at || a.order - b.order)
    .map(({ hit }) => hit);
}
