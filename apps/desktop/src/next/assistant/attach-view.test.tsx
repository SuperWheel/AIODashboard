import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AttachMenu } from "./AttachMenu";
import { AttachmentTray } from "./AttachmentTray";
import type { Attachment, RecentPhoto } from "./client";
import { ConsentDialog } from "./ConsentDialog";
import { MessageAttachments } from "./MessageAttachments";
import type { PendingAttachment } from "./state";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useLayoutEffect: react.useEffect };
});

const noop = () => {};
const read = async () => new Uint8Array();
const attachment = (patch: Partial<Attachment> = {}): Attachment =>
  ({ attachment_id: "a", kind: "image", name: "课表.jpg", mime: "image/jpeg", size_bytes: 1, ...patch });

describe("菜单", () => {
  const photos = ["p1", "p2", "p3"].map((photo_id) => ({ photo_id, thumbnail: "data:image/jpeg;base64,", width: 3, height: 4 }));
  const menu = (
    shown: RecentPhoto[] | "loading",
    picked: [string, "processing" | "ready"][] = [],
  ) => renderToStaticMarkup(
    <AttachMenu open photos={shown} picked={new Map(picked)} onPhoto={noop} onFiles={noop} onHeight={noop} onClose={noop} />,
  );

  it("三枚按钮总能点，不提模型看不看得了图，也没有新建待办", () => {
    const html = menu(photos);
    expect(html).toContain('role="dialog" aria-modal="true" aria-label="添加图片或文件"');
    for (const label of ["拍照", "相册", "文件"]) expect(html).toContain(`</span>${label}</button>`);
    expect(html).not.toContain("disabled");
    expect(html).not.toMatch(/模型|检查|新建待办/);
  });

  it("最近的照片：选了几张、哪张选上了、哪张还在处理", () => {
    const html = menu(photos, [["p1", "ready"], ["p3", "processing"]]);
    expect(html).toContain("已选 2 张");
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-label="第 3 张照片" aria-pressed="true" aria-busy="true"/);
    expect(html.match(/as-spin/g)).toHaveLength(1);
    expect(menu(photos)).not.toContain("已选");
  });

  it("没有照片就没有那一行；还在读时先占着位置", () => {
    expect(menu([])).not.toContain("最近的照片");
    const loading = menu("loading");
    expect(loading).toContain("最近的照片");
    expect(loading).not.toContain("aria-pressed");
  });

  it("相册和文件能多选，拍照直接开相机", () => {
    const html = menu([]);
    expect(html).toMatch(/accept="image\/\*" capture="environment" aria-label="拍照"/);
    expect(html).toMatch(/accept="image\/\*" multiple="" aria-label="从相册选图片"/);
    expect(html).toMatch(/accept="\.txt,\.md,\.csv,\.json,\.ics,[^"]*" multiple=""/);
  });
});

describe("输入框里的附件", () => {
  const items: PendingAttachment[] = [
    { key: "1", kind: "image", name: "课表.jpg", status: "ready", attachment: attachment() },
    { key: "2", kind: "image", name: "坏.jpg", status: "failed", error: "读不出来" },
    { key: "3", kind: "text", name: "安排.txt", status: "processing" },
  ];
  const tray = (onMore?: () => void) => renderToStaticMarkup(
    <AttachmentTray attachments={items} read={read} onRemove={noop} onMore={onMore} />,
  );

  it("每个都能移除，处理中和失败各有各的说法", () => {
    const html = tray(noop);
    for (const { name } of items) expect(html).toContain(`aria-label="移除：${name}"`);
    expect(html).toContain('aria-label="坏.jpg，读不出来"');
    expect(html.match(/as-spin/g)).toHaveLength(2);
    expect(html).toContain("再加图片或文件");
    expect(tray()).not.toContain("再加图片或文件");
  });
});

it("气泡：文件是小条，丢了的图留一块占位", () => {
  const html = renderToStaticMarkup(<MessageAttachments read={read} attachments={[
    attachment({ missing: true }), attachment({ attachment_id: "b", kind: "text", name: "安排.txt" }),
  ]} />);
  expect(html).toContain("图片已不在");
  expect(html).toContain("安排.txt");
});

it("说明写出服务名、存在哪、什么时候删", () => {
  const html = renderToStaticMarkup(
    <ConsentDialog asking={{ service: "公司网关（https://ai.example.com/v1）", then: { type: "send", source: "typed" }, busy: false }} onAccept={noop} onDecline={noop} />,
  );
  expect(html).toContain("图片和文件会发给「公司网关」");
  expect(html).toContain(">ai.example.com</p>");
  expect(html).not.toContain("https://");
  expect(html).toContain("只把它们存在本机");
  expect(html).toContain("删掉这段会话时，会一起删掉");
});
