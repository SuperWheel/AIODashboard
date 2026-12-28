/**
 * 助手回复里的 Markdown：只认用得到的那几种写法，解析成数据，由 Markdown.tsx 画出来。
 * HTML 不在认识的范围里，写了什么就显示什么字。
 *
 * open 表示后面还有字没到。这时末尾分不清是符号还是文字的几个字先不显示，
 * 只来了一半的加粗、代码按已经成对处理。所以显示出来的字只会往后接，不会变、也不会缩回去。
 */
export type Inline =
  | { type: "text"; text: string }
  | { type: "code"; text: string }
  | { type: "strong" | "em"; children: Inline[] }
  | { type: "link"; url: string; children: Inline[] };

export type Align = "left" | "center" | "right";

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; level: 1 | 2 | 3; children: Inline[] }
  /** start 是第一项的序号，没有序号的列表为 null */
  | { type: "list"; start: number | null; items: Block[][] }
  | { type: "quote"; children: Block[] }
  | { type: "code"; text: string }
  | { type: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { type: "rule" };

/** 只放行 http 和 https，别的一律不当链接 */
export function webUrl(raw: string): string | null {
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    return new URL(raw).href;
  } catch {
    return null;
  }
}

/* ---------- 行内 ---------- */

const ESCAPABLE = /[!-/:-@[-`{-~]/;
const WORD = /[A-Za-z0-9]/;
const SPACE = /\s/;
/** 直接写出来的网址，到空白、中文或全角标点为止 */
const BARE_URL = /^https?:\/\/[^\s<>"`|\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/i;
/** 还没等到「]」的方括号，最多先攒这么多字 */
const LABEL_WAIT = 60;

const runAt = (s: string, i: number) => {
  let n = 1;
  while (s[i + n] === s[i]) n++;
  return n;
};

/** 从 from 起找正好 n 个反引号 */
function closeCode(s: string, from: number, n: number): number {
  for (let i = from; i < s.length; ) {
    if (s[i] !== "`") i++;
    else {
      const run = runAt(s, i);
      if (run === n) return i;
      i += run;
    }
  }
  return -1;
}

/** 找和开头那 n 个星号（或下划线）配对的位置；中间的代码、转义和另一种长度的符号跳过 */
function closeMark(s: string, from: number, mark: string, n: number): number {
  let nested = false;
  for (let i = from; i < s.length; ) {
    const c = s[i];
    if (c === "\\") i += 2;
    else if (c === "`") {
      const run = runAt(s, i);
      const end = closeCode(s, i + run, run);
      i = end < 0 ? i + run : end + run;
    } else if (c !== mark) i++;
    else {
      const run = runAt(s, i);
      const closes = !SPACE.test(s[i - 1]) && i > from && (mark === "*" || !WORD.test(s[i + run] ?? ""));
      if (closes && run === n) return i;
      // 三个连着：里外两层在同一处结束，先归里面那层
      if (closes && run >= 3 && run > n) return nested ? i + run - n : i;
      if (run !== n) nested = !nested;
      i += run;
    }
  }
  return -1;
}

/** 「](」之后的网址部分，返回右括号的位置 */
function closeParen(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length && s[i] !== "\n"; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && depth-- === 0) return i;
  }
  return -1;
}

function closeBracket(s: string, from: number): number {
  let depth = 0;
  for (let i = from; i < s.length && s[i] !== "\n"; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "[") depth++;
    else if (s[i] === "]" && depth-- === 0) return i;
  }
  return -1;
}

export function parseInline(s: string, open = false): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ type: "text", text });
    text = "";
  };
  const push = (node: Inline) => {
    flush();
    out.push(node);
  };
  /** 到结尾都没有配对，但后面还有字：先当它会配对 */
  const pending = (from: number) => open && !s.includes("\n", from);

  for (let i = 0; i < s.length; ) {
    const c = s[i];

    if (c === "\\") {
      const next = s[i + 1];
      if (next === undefined && open) break;
      if (next !== undefined && ESCAPABLE.test(next)) {
        text += next;
        i += 2;
      } else {
        // 行尾的反斜杠表示换行，换行本来就保留
        if (next !== "\n") text += c;
        i++;
      }
      continue;
    }

    if (c === "`") {
      const run = runAt(s, i);
      const from = i + run;
      if (from === s.length && open) break;
      let end = closeCode(s, from, run);
      const waiting = end < 0 && pending(from);
      if (waiting) end = s.length;
      if (end >= 0) {
        let code = s.slice(from, end).replace(/\n/g, " ");
        // 结尾的反引号可能是收尾的一半
        if (waiting) code = code.replace(/`+$/, "");
        if (/^ .*[^ ].* $/.test(code)) code = code.slice(1, -1);
        if (code) push({ type: "code", text: code });
        i = waiting ? s.length : end + run;
      } else {
        text += s.slice(i, from);
        i = from;
      }
      continue;
    }

    if (c === "*" || c === "_") {
      const run = runAt(s, i);
      const from = i + run;
      if (from === s.length && open) break;
      const before = s[i - 1] ?? "";
      const after = s[from] ?? "";
      const inWord = WORD.test(before) && WORD.test(after);
      // 2*3、a_b 里的不是强调
      const opens = run <= 3 && after !== "" && !SPACE.test(after) && !(inWord && (c === "_" || run === 1));
      if (opens) {
        let end = closeMark(s, from, c, run);
        const waiting = end < 0 && pending(from);
        if (waiting) end = s.length;
        if (end >= 0) {
          const children = parseInline(s.slice(from, end), waiting);
          if (children.length) {
            push(
              run === 1 ? { type: "em", children }
                : run === 2 ? { type: "strong", children }
                : { type: "strong", children: [{ type: "em", children }] },
            );
          }
          i = waiting ? s.length : end + run;
          continue;
        }
      }
      text += s.slice(i, from);
      i = from;
      continue;
    }

    // 图片不加载，按链接显示它的说明文字
    const label = c === "[" ? i + 1 : c === "!" && s[i + 1] === "[" ? i + 2 : -1;
    if (label > 0) {
      const mid = closeBracket(s, label);
      if (mid < 0 || (mid === s.length - 1 && open)) {
        if (pending(label) && s.length - label <= LABEL_WAIT) break;
      } else if (s[mid + 1] === "(") {
        const end = closeParen(s, mid + 2);
        const waiting = end < 0 && pending(mid);
        if (end >= 0 || waiting) {
          const children = parseInline(s.slice(label, mid));
          const url = waiting ? null : webUrl(s.slice(mid + 2, end).trim().replace(/\s+["'(].*$/, "").replace(/^<(.*)>$/, "$1"));
          if (url) push({ type: "link", url, children });
          else {
            flush();
            out.push(...children);
          }
          i = waiting ? s.length : end + 1;
          continue;
        }
      }
    }
    if (c === "!" && i === s.length - 1 && open) break;

    if ((c === "h" || c === "H" || c === "<") && !WORD.test(s[i - 1] ?? "")) {
      const angle = c === "<";
      const found = BARE_URL.exec(s.slice(angle ? i + 1 : i))?.[0];
      if (found && (!angle || s[i + 1 + found.length] === ">")) {
        // 句末的标点和强调符号不算网址
        const shown = angle ? found : found.replace(/(?:[.,;:!?'*_~]|\)(?![^(]*\())+$/, "");
        const url = webUrl(shown);
        if (url) {
          push({ type: "link", url, children: [{ type: "text", text: shown }] });
          i += angle ? found.length + 2 : shown.length;
          continue;
        }
      }
    }

    text += c;
    i++;
  }
  flush();
  return out;
}

/* ---------- 分块 ---------- */

const FENCE = /^( *)(`{3,}|~{3,})([^`]*)$/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const ITEM = /^( *)(?:([-*+])|(\d{1,3})[.)])[ \t]+(.*)$/;
const TABLE_RULE = /^ *\|?(?: *:?-+:? *\|)* *:?-+:? *\|? *$/;
/** 只到了一半、还看不出是什么的行首符号 */
const HALF_MARK = /^ *(?:[-*+_]{1,2}|\d{1,3}[.)]?|#{1,6}|>|`{1,2}|~{1,2})[ \t]*$/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const isTableRule = (line: string | undefined) => line !== undefined && line.includes("|") && TABLE_RULE.test(line);

/** 能打断一段话的行。序号只有 1 才算，免得「2026) …」之类的正文被当成列表 */
function starts(line: string): boolean {
  const item = ITEM.exec(line);
  return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) ||
    (item !== null && (item[2] !== undefined || item[3] === "1"));
}

/** 一行表格拆成格子；「\|」和代码里的竖线不拆 */
function cells(line: string): string[] {
  const body = line.trim().replace(/^\|/, "");
  const out: string[] = [];
  let cell = "";
  let code = false;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (body[i] === "|" && !code) {
      out.push(cell.trim());
      cell = "";
    } else {
      if (body[i] === "`") code = !code;
      cell += body[i];
    }
  }
  if (cell.trim()) out.push(cell.trim());
  return out;
}

const alignOf = (rule: string): Align =>
  !rule.endsWith(":") ? "left" : rule.startsWith(":") ? "center" : "right";

function parseLines(lines: string[], open: boolean): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  /** 读到最后一行了，而且后面还有字 */
  const tail = () => open && i >= lines.length;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (open && i === lines.length - 1 && HALF_MARK.test(line)) break;

    const fence = FENCE.exec(line);
    if (fence) {
      const [, pad, mark] = fence;
      const code: string[] = [];
      let closed = false;
      for (i++; i < lines.length && !closed; i++) {
        const text = lines[i].trim();
        if (text.length >= mark.length && text === mark[0].repeat(text.length)) closed = true;
        else code.push(lines[i].slice(Math.min(pad.length, indentOf(lines[i]))));
      }
      if (!closed && open && /^\s*[`~]*$/.test(code[code.length - 1] ?? "")) code.pop();
      const text = code.join("\n");
      if (text.trim()) blocks.push({ type: "code", text });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      i++;
      const children = parseInline(heading[2], tail());
      if (children.length) {
        blocks.push({ type: "heading", level: Math.min(heading[1].length, 3) as 1 | 2 | 3, children });
      }
      continue;
    }

    if (RULE.test(line)) {
      i++;
      blocks.push({ type: "rule" });
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      for (; i < lines.length && lines[i].trim(); i++) {
        const quoted = QUOTE.exec(lines[i]);
        if (!quoted && starts(lines[i])) break;
        inner.push(quoted ? quoted[1] : lines[i]);
      }
      const children = parseLines(inner, tail());
      if (children.length) blocks.push({ type: "quote", children });
      continue;
    }

    const first = ITEM.exec(line);
    if (first) {
      const base = first[1].length;
      const ordered = first[3] !== undefined;
      const items: Block[][] = [];
      for (let item: RegExpExecArray | null = first; item; ) {
        const inner = [item[4]];
        let shift = 0;
        for (i++; i < lines.length; i++) {
          const next = lines[i];
          if (!next.trim()) {
            // 空行之后还缩进着，才仍属于这一项
            const more = lines.slice(i).find((l) => l.trim());
            if (more === undefined || indentOf(more) < base + 2) break;
            inner.push("");
          } else if (indentOf(next) >= base + 2) {
            shift ||= indentOf(next);
            inner.push(next.slice(Math.min(shift, indentOf(next))));
          } else if (ITEM.test(next) || starts(next) || (open && i === lines.length - 1 && HALF_MARK.test(next))) break;
          else inner.push(next.trimStart());
        }
        const content = parseLines(inner, tail());
        if (content.length || !tail()) items.push(content);

        // 隔着空行的下一项仍是同一个列表
        let ahead = i;
        while (ahead < lines.length && !lines[ahead].trim()) ahead++;
        const following: RegExpExecArray | null = ITEM.exec(lines[ahead] ?? "");
        const same = following !== null && !RULE.test(lines[ahead]) &&
          following[1].length < base + 2 && (following[3] !== undefined) === ordered;
        item = same ? following : null;
        if (same) i = ahead;
      }
      if (items.length) blocks.push({ type: "list", start: ordered ? Number(first[3]) : null, items });
      continue;
    }

    const piped = line.trimStart().startsWith("|");
    if (line.includes("|") && isTableRule(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map(alignOf);
      // 分隔行还没写完，等列数对上
      if (open && i + 2 >= lines.length && align.length < head.length) break;
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && !starts(lines[i]); i++) {
        const row = cells(lines[i]);
        const last = open && i === lines.length - 1;
        // 一行到齐了再出现，免得格子一个个往外蹦
        if (last && row.length < head.length) {
          i++;
          break;
        }
        rows.push(head.map((_, n) => parseInline(row[n] ?? "", last && n === head.length - 1)));
      }
      blocks.push({ type: "table", align: head.map((_, n) => align[n] ?? "left"), head: head.map((cell) => parseInline(cell)), rows });
      continue;
    }
    // 可能是表头，下一行来了才知道
    if (open && piped && (i === lines.length - 1 || (i === lines.length - 2 && /^[ |:-]*$/.test(lines[i + 1])))) break;

    const words = [line.trim()];
    for (i++; i < lines.length && lines[i].trim() && !starts(lines[i]); i++) {
      if (open && i === lines.length - 1 && HALF_MARK.test(lines[i])) break;
      if (lines[i].trimStart().startsWith("|")) break;
      words.push(lines[i].trim());
    }
    const children = parseInline(words.join("\n"), tail());
    if (children.length) blocks.push({ type: "paragraph", children });
  }
  return blocks;
}

export function parseMarkdown(source: string, open = false): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  return parseLines(lines.map((line) => line.replace(/^[ \t]+/, (pad) => pad.replace(/\t/g, "    "))), open);
}

/* ---------- 复制用的纯文字 ---------- */

const inlineText = (nodes: Inline[]): string =>
  nodes.map((node) => ("text" in node ? node.text : inlineText(node.children))).join("");

/** 去掉符号之后的文字。序号留着，下一层列表缩进两格，表格的格子用制表符隔开 */
export function plainText(blocks: Block[]): string {
  let out = "";
  for (const block of blocks) {
    let text: string;
    switch (block.type) {
      case "rule":
        continue;
      case "paragraph":
      case "heading":
        text = inlineText(block.children);
        break;
      case "code":
        text = block.text;
        break;
      case "quote":
        text = plainText(block.children);
        break;
      case "table":
        text = [block.head, ...block.rows].map((row) => row.map(inlineText).join("\t")).join("\n");
        break;
      case "list": {
        const { start } = block;
        text = block.items
          .map((item, n) => (start === null ? "" : `${start + n}. `) + plainText(item).replace(/\n+/g, "\n  "))
          .join("\n");
      }
    }
    const apart = block.type === "paragraph" || block.type === "heading";
    out += (out && (apart ? "\n\n" : "\n")) + text;
  }
  return out;
}
