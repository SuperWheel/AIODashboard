import { expect, it } from "vitest";
import type { SendRequest } from "../client";
import { DEFAULT_SETUP, setupFromQuery, sizeOf, type FakeAttachmentSetup } from "./attachments";
import { createFakeClient } from "./fakeClient";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 60, 0, 80, 1, 1, 0x11, 0]);
const client = (patch: Partial<FakeAttachmentSetup> = {}) =>
  createFakeClient({ delay: async () => {}, attachments: { ...DEFAULT_SETUP, consented: true, ...patch } });

async function send(api: ReturnType<typeof client>, attachments: string[], text = "") {
  const request: SendRequest = { session_id: null, text, source: "typed", revises: null, attachments };
  let session_id = "";
  for await (const e of api.send(request, new AbortController().signal)) if (e.type === "session") session_id = e.session_id;
  return session_id;
}

it("网址里的开关", () => {
  expect(setupFromQuery("")).toEqual(DEFAULT_SETUP);
  expect(setupFromQuery("?images=off")).toBeNull();
  expect(setupFromQuery("?images=unknown&consent=yes&probe=no&photos=denied&missing&followup=refused")).toEqual({
    images: "unknown", consented: true, probe: "no", photos: "denied", missing: true, refuse_followup: true,
  });
  expect(createFakeClient({ attachments: null }).attachments).toBeUndefined();
});

it("只有图也能发，重开会话还在，发出去的不能删", async () => {
  const api = client();
  const { attachment_id, width, height } = await api.attachments!.addImage(JPEG, "课表.jpg");
  expect([width, height]).toEqual([80, 60]);
  const id = await send(api, [attachment_id]);
  expect((await api.loadSession(id)).messages[0].attachments).toMatchObject([{ attachment_id }]);
  await expect(api.attachments!.remove(attachment_id)).rejects.toMatchObject({ code: "invalid" });
  api.setAttachments({ missing: true });
  expect((await api.loadSession(id)).messages[0].attachments).toMatchObject([{ missing: true }]);
});

it.each([
  ["attachments_need_consent", { consented: false }],
  ["model_cannot_see_images", { images: "no" as const }],
  ["model_cannot_see_images", { images: "unknown" as const, probe: "no" as const }],
])("%s：拒绝，不存消息", async (code, patch) => {
  const api = client(patch);
  const before = (await api.listSessions()).length;
  const { attachment_id } = await api.attachments!.addImage(JPEG, "a.jpg");
  await expect(send(api, [attachment_id])).rejects.toMatchObject({ code });
  expect(await api.listSessions()).toHaveLength(before);
});

it("没检查过的模型，发送时自动检查；能看就照常发", async () => {
  const api = client({ images: "unknown" });
  const { attachment_id } = await api.attachments!.addImage(JPEG, "a.jpg");
  expect(await send(api, [attachment_id])).not.toBe("");
  expect(await api.attachments!.capability()).toMatchObject({ images: "yes" });
});

it("发出去才知道看不了图：先公布会话编号，被拒后删掉新会话、附件还能再发，之后直接拒绝", async () => {
  const api = client({ images: "unknown", probe: "no" });
  const before = await api.listSessions();
  const { attachment_id } = await api.attachments!.addImage(JPEG, "a.jpg");
  const seen: string[] = [];
  const attempt = async () => {
    const request: SendRequest = { session_id: null, text: "", source: "typed", revises: null, attachments: [attachment_id] };
    for await (const e of api.send(request, new AbortController().signal)) seen.push(e.type);
  };
  await expect(attempt()).rejects.toMatchObject({ code: "model_cannot_see_images" });
  expect(seen[0]).toBe("session");
  expect(await api.listSessions()).toEqual(before);
  seen.length = 0;
  await expect(attempt()).rejects.toMatchObject({ code: "model_cannot_see_images" });
  expect(seen).toEqual([]);
  await api.attachments!.remove(attachment_id);
});

it("发过图以后只发文字被拒：先出来一半，再撤回这条消息", async () => {
  const api = client({ refuse_followup: true });
  const { attachment_id } = await api.attachments!.addImage(JPEG, "a.jpg");
  const session_id = await send(api, [attachment_id]);
  const before = (await api.loadSession(session_id)).messages;
  const seen: string[] = [];
  await expect((async () => {
    const request: SendRequest = { session_id, text: "第二节几点", source: "typed", revises: null };
    for await (const e of api.send(request, new AbortController().signal)) seen.push(e.type);
  })()).rejects.toMatchObject({ code: "model_cannot_see_images" });
  expect(seen).toEqual(["session", "step", "thinking", "text", "process"]);
  expect((await api.loadSession(session_id)).messages).toEqual(before);
});

it("最近的照片：不让看、没有、没有这个功能", async () => {
  expect(await client({ photos: "denied" }).attachments!.recentPhotos!(20)).toEqual({ access: "denied", photos: [] });
  expect(await client({ photos: "none" }).attachments!.recentPhotos!(20)).toEqual({ access: "granted", photos: [] });
  expect(client({ photos: "off" }).attachments!.recentPhotos).toBeUndefined();
});

it("不是 JPEG 的读不出宽高", () => expect(sizeOf(new Uint8Array([1, 2, 3]))).toBeNull());
