import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, plainText, webUrl, type Block, type Inline } from "./parseMarkdown";

const t = (text: string): Inline => ({ type: "text", text });
const b = (...children: Inline[]): Inline => ({ type: "strong", children });
const em = (...children: Inline[]): Inline => ({ type: "em", children });
const p = (...children: Inline[]): Block => ({ type: "paragraph", children });

/** 用户真机截图里的那种回复 */
const TODAY = `**今天（2026-12-28）的待办**
- 弹窗页和商业化埋点（全天）
- **改完开题报告**（15:00 前）

**明天**
1. 跟导师开会
2. 去体检
   - 空腹
   - 带上体检单

其他的可以往后放。`;

describe("行内", () => {
  it.each<[string, Inline[]]>([
    ["今天**很忙**。", [t("今天"), b(t("很忙")), t("。")]],
    // 引号挨着星号、后面紧跟中文，常见解析库认不出来
    ["**“弹窗页”**已完成", [b(t("“弹窗页”")), t("已完成")]],
    ["*斜* 和 _体_", [em(t("斜")), t(" 和 "), em(t("体"))]],
    ["***都要***", [b(em(t("都要")))]],
    ["**外*里***后", [b(t("外"), em(t("里"))), t("后")]],
    ["*外**里***后", [em(t("外"), b(t("里"))), t("后")]],
    ["2*3*4 和 a_b_c", [t("2*3*4 和 a_b_c")]],
    ["3 * 4 ** 5", [t("3 * 4 ** 5")]],
    ["没有**配对", [t("没有**配对")]],
    ["\\*不是强调\\*", [t("*不是强调*")]],
    ["运行 `a**b**` 看看", [t("运行 "), { type: "code", text: "a**b**" }, t(" 看看")]],
    ["`` a`b ``", [{ type: "code", text: "a`b" }]],
  ])("%s", (source, nodes) => expect(parseInline(source)).toEqual(nodes));

  it("链接只认 http 和 https", () => {
    expect(parseInline("看[**文档**](https://a.test/x_(1) \"标题\")。")).toEqual([
      t("看"), { type: "link", url: "https://a.test/x_(1)", children: [b(t("文档"))] }, t("。"),
    ]);
    for (const url of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "aiolist://new/todo", "//a.test", "/a", "java\nscript:x"]) {
      expect(webUrl(url)).toBeNull();
    }
    expect(parseInline("[点我](javascript:alert(1))")).toEqual([t("点我")]);
    expect(parseInline("![图](https://a.test/1.png)")).toEqual([{ type: "link", url: "https://a.test/1.png", children: [t("图")] }]);
    expect(parseInline("[重要] 先做")).toEqual([t("[重要] 先做")]);
  });

  it("直接写的网址也能点，后面的标点不算进去", () => {
    const link = (text: string): Inline => ({ type: "link", url: new URL(text).href, children: [t(text)] });
    expect(parseInline("见 https://a.test/b，谢谢")).toEqual([t("见 "), link("https://a.test/b"), t("，谢谢")]);
    expect(parseInline("(https://a.test/b).")).toEqual([t("("), link("https://a.test/b"), t(").")]);
    expect(parseInline("**https://a.test/b**")).toEqual([b(link("https://a.test/b"))]);
    expect(parseInline("<https://a.test/b>")).toEqual([link("https://a.test/b")]);
  });

  it("HTML 当普通文字", () => {
    const html = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    expect(parseMarkdown(html)).toEqual([p(t(html))]);
  });
});

describe("分块", () => {
  it("截图里的那段", () => {
    expect(parseMarkdown(TODAY)).toEqual([
      p(b(t("今天（2026-12-28）的待办"))),
      { type: "list", start: null, items: [[p(t("弹窗页和商业化埋点（全天）"))], [p(b(t("改完开题报告")), t("（15:00 前）"))]] },
      p(b(t("明天"))),
      {
        type: "list", start: 1, items: [
          [p(t("跟导师开会"))],
          [p(t("去体检")), { type: "list", start: null, items: [[p(t("空腹"))], [p(t("带上体检单"))]] }],
        ],
      },
      p(t("其他的可以往后放。")),
    ]);
  });

  it("标题最多三级，再往下按三级", () => {
    expect(parseMarkdown("# 一\n## 二 ##\n#### 四\n#不是标题")).toEqual([
      { type: "heading", level: 1, children: [t("一")] },
      { type: "heading", level: 2, children: [t("二")] },
      { type: "heading", level: 3, children: [t("四")] },
      p(t("#不是标题")),
    ]);
  });

  it("一段里的换行保留，紧跟着的横线是分隔线", () => {
    expect(parseMarkdown("第一行\n第二行\n---\n后面")).toEqual([p(t("第一行\n第二行")), { type: "rule" }, p(t("后面"))]);
  });

  it("列表：隔着空行仍是一个；中断后序号接着写；序号不是 1 的不打断正文", () => {
    expect(parseMarkdown("- 一\n\n- 二")).toEqual([{ type: "list", start: null, items: [[p(t("一"))], [p(t("二"))]] }]);
    expect(parseMarkdown("1. 一\n- 细节\n2. 二")).toMatchObject([{ start: 1 }, { start: null }, { start: 2 }]);
    expect(parseMarkdown("一共\n12. 月")).toEqual([p(t("一共\n12. 月"))]);
    expect(parseMarkdown("1.5 小时")).toEqual([p(t("1.5 小时"))]);
  });

  it("引用和代码块里的符号", () => {
    expect(parseMarkdown("> 引**用**\n> - 一\n\n```js\nconst a = '**';\n  - b\n```\n完")).toEqual([
      { type: "quote", children: [p(t("引"), b(t("用"))), { type: "list", start: null, items: [[p(t("一"))]] }] },
      { type: "code", text: "const a = '**';\n  - b" },
      p(t("完")),
    ]);
  });

  it("表格：对齐、缺格补空、格子里的竖线", () => {
    expect(parseMarkdown("| 名称 | 数量 |\n| :-- | --: |\n| `a|b` | 1 |\n| c\\|d |\n\n后面")).toEqual([
      {
        type: "table",
        align: ["left", "right"],
        head: [[t("名称")], [t("数量")]],
        rows: [[[{ type: "code", text: "a|b" }], [t("1")]], [[t("c|d")], []]],
      },
      p(t("后面")),
    ]);
  });
});

describe("还在往外冒字", () => {
  const plain = (source: string, open: boolean) => plainText(parseMarkdown(source, open));
  const RICH = `# 本周安排
先说**结论**：*不急*，细节见[开题报告](https://a.test/x)。
## 今天
- **弹窗页**：\`popup.tsx\` 还差一点
  - 埋点 \`a_b\`
  - 自测
- [重要] 体检

1. 第一步
2. 第二步 ***很重要***

> 引用 **一句**

---

| 事项 | 时间 |
| --- | :-: |
| **开会** | 15:00 |
| 体检 | 上午 |

\`\`\`sh
npm run dev
\`\`\`
就这些，2 * 3 = 6，见 https://a.test/b 。`;

  it.each([["截图里的那段", TODAY], ["各种写法都有", RICH]])("%s：每来一个字，已经显示的都不变", (_, source) => {
    const whole = plain(source, false);
    for (let i = 1; i <= source.length; i++) {
      const shown = plain(source.slice(0, i), true).trimEnd();
      expect(whole.startsWith(shown), `到第 ${i} 个字：${JSON.stringify(shown)}`).toBe(true);
    }
    expect(plain(source, true)).toBe(whole);
  });

  it("没有哪一步露出符号", () => {
    for (let i = 1; i <= TODAY.length; i++) {
      expect(plain(TODAY.slice(0, i), true)).not.toMatch(/\*|^- /m);
    }
  });

  it("半截的加粗立刻是加粗，结束后没配上才原样显示", () => {
    expect(parseMarkdown("**", true)).toEqual([]);
    expect(parseMarkdown("**今天", true)).toEqual([p(b(t("今天")))]);
    expect(parseMarkdown("**今天*", true)).toEqual([p(b(t("今天")))]);
    expect(parseMarkdown("**今天", false)).toEqual([p(t("**今天"))]);
    expect(parseMarkdown("`npm ru", true)).toEqual([p({ type: "code", text: "npm ru" })]);
  });

  it("半个列表、半个链接、半张表先不出现", () => {
    expect(parseMarkdown("好的\n-", true)).toEqual([p(t("好的"))]);
    expect(parseMarkdown("- 一\n- ", true)).toEqual([{ type: "list", start: null, items: [[p(t("一"))]] }]);
    expect(parseMarkdown("- 一\n- **", true)).toEqual([{ type: "list", start: null, items: [[p(t("一"))]] }]);
    expect(parseMarkdown("见[文", true)).toEqual([p(t("见"))]);
    expect(parseMarkdown("见[文档](https://a", true)).toEqual([p(t("见"), t("文档"))]);
    expect(parseMarkdown("| 一 | 二 |\n| --", true)).toEqual([]);
    expect(parseMarkdown("| 一 | 二 |\n| --- | --- |\n| 甲", true)).toMatchObject([{ type: "table", rows: [] }]);
  });
});

it("复制出去的文字：去掉符号，留下序号和层次", () => {
  expect(plainText(parseMarkdown(TODAY))).toBe(`今天（2026-12-28）的待办
弹窗页和商业化埋点（全天）
改完开题报告（15:00 前）

明天
1. 跟导师开会
2. 去体检
  空腹
  带上体检单

其他的可以往后放。`);
  expect(plainText(parseMarkdown("## 表\n| a | b |\n|---|---|\n| 1 | 2 |\n---\n```\nx  y\n```"))).toBe("表\na\tb\n1\t2\nx  y");
});
