import { Fragment, memo, useMemo, type ReactNode } from "react";
import { Caret } from "./ProcessView";
import { parseMarkdown, type Block, type Inline } from "./parseMarkdown";
import "./markdown.css";

type Browse = (url: string) => boolean;

function inline(nodes: Inline[], browse: Browse): ReactNode[] {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
        return <Fragment key={i}>{node.text}</Fragment>;
      case "code":
        return <code key={i}>{node.text}</code>;
      case "link":
        return (
          <a
            key={i}
            href={node.url}
            target="_blank"
            rel="noreferrer noopener"
            draggable={false}
            onClick={(e) => {
              if (browse(node.url)) e.preventDefault();
            }}
          >
            {inline(node.children, browse)}
          </a>
        );
      default: {
        const Tag = node.type;
        return <Tag key={i}>{inline(node.children, browse)}</Tag>;
      }
    }
  });
}

/**
 * line 是列表里的一行：用 div，系统复制选中的文字时行与行之间才不会空一行。
 * caret 跟在最后一个字后面，一层层交给最后那一块。
 */
function render(blocks: Block[], browse: Browse, Line: "p" | "div" = "p", caret?: ReactNode): ReactNode[] {
  return blocks.map((block, i) => {
    const end = i === blocks.length - 1 && caret;
    switch (block.type) {
      case "paragraph":
        return <Line key={i} className="as-md-line">{inline(block.children, browse)}{end}</Line>;
      case "heading": {
        const Tag = `h${block.level}` as const;
        return <Tag key={i}>{inline(block.children, browse)}{end}</Tag>;
      }
      case "list": {
        const { start, items } = block;
        const rows = items.map((item, n) => (
          // 圆点和序号由样式画，不会被选中
          <li key={n} data-mark={start === null ? "•" : `${start + n}.`}>{render(item, browse, "div", n === items.length - 1 && end)}</li>
        ));
        if (start === null) return <ul key={i} role="list">{rows}</ul>;
        return <ol key={i} role="list" start={start} data-wide={start + items.length > 10 || undefined}>{rows}</ol>;
      }
      case "quote":
        return <blockquote key={i}>{render(block.children, browse, "p", end)}</blockquote>;
      case "code":
        return <pre key={i}><code>{block.text}{end}</code></pre>;
      case "rule":
        return <hr key={i} />;
      case "table":
        return (
          <div key={i} className="as-md-table">
            <table>
              <thead>
                <tr>{block.head.map((cell, n) => <th key={n} style={{ textAlign: block.align[n] }}>{inline(cell, browse)}</th>)}</tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>{row.map((cell, n) => <td key={n} style={{ textAlign: block.align[n] }}>{inline(cell, browse)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

/** 助手的一段回复。只生成上面这几种标签，原文里的 HTML 一律是文字 */
export const Markdown = memo(function Markdown({ source, open, caret = false, onBrowse }: {
  source: string;
  /** 后面还有字没到 */
  open: boolean;
  /** 末尾画出正在出字的光标 */
  caret?: boolean;
  onBrowse: Browse;
}) {
  const blocks = useMemo(() => parseMarkdown(source, open), [source, open]);
  return <div className="as-md">{render(blocks, onBrowse, "p", caret && <Caret height={19} />)}</div>;
});
