import { describe, expect, it, vi } from "vitest";
import { pickedPhotos, splitService } from "./attachments";
import type { AssistantClient, AssistantEvent, Attachment, AttachmentCapability, RecentPhotos, ResultCard, SendRequest } from "./client";
import { createAssistantController } from "./controller";

const CAPABILITY: AttachmentCapability = {
  images: "yes", service: "公司网关", model: "m1", consented: true, max_images: 4, max_files: 4,
};
const PHOTOS = [1, 2, 3, 4, 5].map((n) => ({ photo_id: `p${n}`, thumbnail: "data:,", width: 3, height: 4 }));
const image = (name = "课表.jpg") => new File(["x"], name, { type: "image/jpeg" });
const text = (name = "安排.txt") => new File(["x"], name, { type: "text/plain" });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(capability: Partial<AttachmentCapability> = {}, { attachable = true, photos = true } = {}) {
  let current = { ...CAPABILITY, ...capability };
  let serial = 0;
  const requests: SendRequest[] = [];
  /** 下一次发送抛什么；null 是正常回复 */
  const outcome: { fail: unknown; hang: boolean; before: AssistantEvent[] } = { fail: null, hang: false, before: [] };
  const add = (kind: Attachment["kind"]) => async (_: unknown, name: string): Promise<Attachment> =>
    ({ attachment_id: `f${++serial}`, kind, name, mime: "", size_bytes: 1 });
  const attachments = {
    capability: vi.fn(async () => current),
    probe: vi.fn(async () => ({ images: "yes" as const })),
    consent: vi.fn(async () => {}),
    addImage: vi.fn(add("image")),
    addText: vi.fn(add("text")),
    remove: vi.fn(async () => {}),
    read: vi.fn(async () => new Uint8Array([9])),
    recentPhotos: vi.fn(async (): Promise<RecentPhotos> => ({ access: "granted", photos: PHOTOS })),
    readPhoto: vi.fn(async (_id: string) => new Uint8Array([7])),
  };
  const { recentPhotos: _, readPhoto: __, ...bare } = attachments;
  const client: AssistantClient = {
    async *send(request) {
      requests.push(request);
      yield* outcome.before;
      if (outcome.fail) throw outcome.fail;
      if (outcome.hang) await new Promise(() => {});
      yield { type: "session", session_id: "s1" };
      yield { type: "text", delta: "好。" };
    },
    confirm: vi.fn(),
    undo: vi.fn(),
    listSessions: async () => [],
    loadSession: vi.fn(),
    ...(attachable && { attachments: photos ? attachments : bare }),
  };
  const readers = {
    image: vi.fn(async (file: File) => {
      if (file.name.startsWith("坏")) throw { code: "attachment_invalid", message: "读不出来" };
      return new Uint8Array([1]);
    }),
    text: vi.fn(async () => "内容"),
  };
  const onOpen = vi.fn(() => true);
  const c = createAssistantController({
    client, readers, onOpen, speech: { start: () => ({ stop: async () => "这张图记一下", cancel() {} }) },
  });
  const pending = () => c.getState().attachments.map((a) => `${a.name} ${a.status}`);
  return {
    c, client, api: attachments, readers, requests, outcome, pending, onOpen,
    change: (patch: Partial<AttachmentCapability>) => void (current = { ...current, ...patch }),
  };
}

async function opened(...args: Parameters<typeof setup>) {
  const t = setup(...args);
  t.c.open();
  await tick();
  return t;
}

it.each([
  ["Magpie（https://magpie.leeyl.de/v1）", "Magpie", "magpie.leeyl.de"],
  ["网关（测试）（http://10.0.0.2:8080/v1）", "网关（测试）", "10.0.0.2"],
  ["公司网关", "公司网关", null],
  ["公司网关（内网）", "公司网关（内网）", null],
  ["公司网关（https://）", "公司网关（https://）", null],
])("服务名拆成名称和主机名：%s", (service, name, host) => {
  expect(splitService(service)).toEqual({ name, host });
});

describe("加号菜单", () => {
  it("打开时重新读服务的情况；选完文件、收起对话都会关上", async () => {
    const t = await opened();
    t.c.openMenu();
    expect(t.c.getState().menu).toBe(true);
    expect(t.api.capability).toHaveBeenCalledTimes(2);
    t.c.addFiles("image", [image()]);
    expect(t.c.getState().menu).toBe(false);
    t.c.openMenu();
    t.c.follow("aiolist://settings/model");
    expect(t.c.getState()).toMatchObject({ menu: false, surface: "closed" });
  });

  it("生成中打不开；后端没有附件功能时也没有菜单", async () => {
    const t = await opened();
    t.outcome.hang = true;
    t.c.suggest("买牛奶");
    t.c.openMenu();
    expect(t.c.getState().menu).toBe(false);

    const none = await opened({}, { attachable: false });
    expect(none.c.attachable).toBe(false);
    none.c.openMenu();
    expect(none.c.getState().menu).toBe(false);
  });
});

describe("选图", () => {
  it("第 5 张挡下并说明，移除一张又能加", async () => {
    const t = await opened();
    t.c.addFiles("image", [1, 2, 3, 4, 5].map((n) => image(`${n}.jpg`)));
    expect(t.pending()).toHaveLength(4);
    expect(t.c.getState().notice).toBe("一条消息最多带 4 张图，多出来的没有加");
    await tick();
    t.c.removeAttachment(t.c.getState().attachments[0].key);
    expect(t.api.remove).toHaveBeenCalledWith("f1");
    t.c.addFiles("image", [image("6.jpg")]);
    expect(t.pending()).toHaveLength(4);
    expect(t.c.getState().notice).toBeNull();
  });

  it("图和文件分开算，上限按后端说的", async () => {
    const t = await opened({ max_images: 1, max_files: 2 });
    t.c.addFiles("image", [image()]);
    t.c.addFiles("text", [text("a.txt"), text("b.txt"), text("c.txt")]);
    expect(t.pending()).toHaveLength(3);
    expect(t.c.getState().notice).toBe("一条消息最多带 2 个文件，多出来的没有加");
  });

  it("一次只处理一张，坏的那张说明原因，其余照常", async () => {
    const t = await opened();
    let finish = () => {};
    t.readers.image.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(new Uint8Array([1])))));
    t.c.addFiles("image", [image("1.jpg"), image("坏.jpg"), image("3.jpg")]);
    await tick();
    expect(t.readers.image).toHaveBeenCalledTimes(1);
    finish();
    await tick();
    expect(t.pending()).toEqual(["1.jpg ready", "坏.jpg failed", "3.jpg ready"]);
    expect(t.c.getState().attachments[1]).toMatchObject({ error: "读不出来" });
    t.c.submit();
    await tick();
    expect(t.requests[0].attachments).toEqual(["f1", "f2"]);
  });

  it("处理时就移除的不留在后端", async () => {
    const t = await opened();
    let finish = (_: Attachment) => {};
    t.api.addImage.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    t.c.addFiles("image", [image()]);
    await tick();
    t.c.removeAttachment(t.c.getState().attachments[0].key);
    finish({ attachment_id: "late", kind: "image", name: "", mime: "", size_bytes: 1 });
    await tick();
    expect(t.pending()).toEqual([]);
    expect(t.api.remove).toHaveBeenCalledWith("late");
  });

  it("刚加的图不用再向后端要；没读到的下次再试", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    expect(await t.c.readAttachment("f1")).toEqual(new Uint8Array([1]));
    expect(t.api.read).not.toHaveBeenCalled();
    t.api.read.mockRejectedValueOnce(new Error("gone"));
    await expect(t.c.readAttachment("old")).rejects.toThrow("gone");
    expect(await t.c.readAttachment("old")).toEqual(new Uint8Array([9]));
  });
});

// 思考内容攒到下一帧才显示，测试环境里没有这个方法
vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 16));
vi.stubGlobal("cancelAnimationFrame", clearTimeout);

describe("带附件发送", () => {
  it("只有图没有字也能发，图留在自己的消息里；不带附件时请求和以前一样", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.c.submit();
    await tick();
    expect(t.requests[0]).toMatchObject({ text: "", attachments: ["f1"] });
    expect(t.c.getState().messages[0]).toMatchObject({ role: "user", text: "", attachments: [{ attachment_id: "f1" }] });
    expect(t.pending()).toEqual([]);
    t.c.setComposer("再问一句");
    t.c.submit();
    await tick();
    expect(t.requests[1]).not.toHaveProperty("attachments");
  });

  it("还在处理时不发，文字留着", async () => {
    const t = await opened();
    t.readers.image.mockImplementationOnce(() => new Promise(() => {}));
    t.c.addFiles("image", [image()]);
    t.c.setComposer("整理一下");
    t.c.submit();
    expect(t.requests).toEqual([]);
    expect(t.c.getState()).toMatchObject({ composer: "整理一下", notice: "附件还在处理，稍等一下" });
  });

  it.each(["no", "unknown"] as const)("能不能看图是 %s 时照常发，由后端说行不行，界面不去检查", async (images) => {
    const t = await opened({ images });
    t.c.addFiles("image", [image()]);
    await tick();
    t.c.submit();
    await tick();
    expect(t.requests).toHaveLength(1);
    expect(t.api.probe).not.toHaveBeenCalled();
  });

  it("等后端答复时收起了对话，再打开还看得到原因", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.outcome.fail = { code: "model_cannot_see_images", message: "当前模型看不了图。" };
    t.c.submit();
    t.c.close();
    await tick();
    t.c.open();
    expect(t.c.getState()).toMatchObject({ notice: { text: "当前模型看不了图。" } });
    expect(t.pending()).toEqual(["课表.jpg ready"]);
  });

  it("后端说看不了图：对话恢复原样，文字和附件都回到输入框", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.outcome.fail = { code: "model_cannot_see_images", message: "当前模型看不了图。" };
    t.c.setComposer("整理一下");
    t.c.submit();
    await tick();
    expect(t.c.getState()).toMatchObject({ composer: "整理一下", messages: [],
      notice: { text: "当前模型看不了图。", fix: { label: "换模型", url: "aiolist://settings/model" } },
    });
    expect(t.pending()).toEqual(["课表.jpg ready"]);
    t.c.setComposer("整理一下吧");
    expect(t.c.getState().notice).toBeNull();
  });

  /** 被拒之前可能已经收到的：思考、查到的结果、半截文字，最后以失败收尾 */
  const HALF: AssistantEvent[] = [
    { type: "step", step: { step_id: "1", kind: "thinking", status: "running", elapsed_ms: 0 } },
    { type: "thinking", step_id: "1", delta: "先看图" },
    { type: "result", result: { result_id: "r", title: "查到 1 条", summary: null, rows: [], url: null } as unknown as ResultCard },
    { type: "text", delta: "图里" },
    { type: "process", steps: [{ step_id: "1", kind: "thinking", status: "failed", elapsed_ms: 9, text: "先看图" }] },
  ];
  const BLIND = { code: "model_cannot_see_images", message: "当前模型看不了图。" };

  it("发过图以后只发文字也被拒：这一轮整个收回，前面的对话不动，换了模型能接着发", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.c.submit();
    await tick();
    const before = t.c.getState().messages;
    t.outcome.fail = BLIND;
    t.outcome.before = [{ type: "session", session_id: "s1" }, ...HALF];
    t.c.setComposer("第二节几点");
    t.c.submit();
    t.c.setComposer("还有");
    await tick();
    expect(t.requests[1]).not.toHaveProperty("attachments");
    expect(t.c.getState()).toMatchObject({
      messages: before,
      composer: "第二节几点\n还有",
      attachments: [],
      session_id: "s1",
      notice: { text: "当前模型看不了图。", fix: { label: "换模型" } },
    });
    // 攒着的思考内容迟一点才显示，不能又冒出来
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(t.c.getState().messages).toEqual(before);
    t.outcome.fail = null;
    t.outcome.before = [];
    t.c.submit();
    await tick();
    expect(t.requests[2]).toMatchObject({ session_id: "s1", text: "第二节几点\n还有" });
    expect(t.c.getState().messages).toHaveLength(before.length + 2);
  });

  it("新会话第一条带图被拒：过程出来一半也收干净，会话编号退回空，再发是新会话", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.outcome.fail = BLIND;
    t.outcome.before = [{ type: "session", session_id: "gone" }, ...HALF];
    t.c.submit();
    await tick();
    expect(t.c.getState()).toMatchObject({ messages: [], session_id: null });
    expect(t.pending()).toEqual(["课表.jpg ready"]);
    t.outcome.fail = null;
    t.outcome.before = [];
    t.c.submit();
    await tick();
    expect(t.requests[1]).toMatchObject({ session_id: null, attachments: ["f1"] });
    expect(t.c.getState().session_id).toBe("s1");
  });

  it("新会话第一条带图，途中停下：编号已经拿到，下一句接在同一段会话里", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.outcome.hang = true;
    t.outcome.before = [{ type: "session", session_id: "s7" }, ...HALF];
    t.c.submit();
    await tick();
    t.c.stop();
    expect(t.c.getState().session_id).toBe("s7");
    t.outcome.hang = false;
    t.outcome.before = [];
    t.c.suggest("第二节几点");
    await tick();
    expect(t.requests[1]).toMatchObject({ session_id: "s7", text: "第二节几点" });
  });

  it("别的原因没发成功：会话还在，编号留着，重试也接在里面", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.outcome.fail = { code: "unreachable", message: "连不上。" };
    t.outcome.before = [{ type: "session", session_id: "s7" }];
    t.c.submit();
    await tick();
    expect(t.c.getState().session_id).toBe("s7");
    t.outcome.fail = BLIND;
    t.c.retry(t.c.getState().messages[1].id);
    await tick();
    expect(t.requests[1].session_id).toBe("s7");
    expect(t.c.getState()).toMatchObject({ session_id: "s7", messages: [{ role: "user" }, { status: "error" }] });
  });

  it("重试已经失败的消息又被拒：消息留着，错误写在原处", async () => {
    const t = await opened();
    t.outcome.fail = { code: "unreachable", message: "连不上。" };
    t.c.suggest("第二节几点");
    await tick();
    t.outcome.fail = BLIND;
    t.c.retry(t.c.getState().messages[1].id);
    await tick();
    expect(t.c.getState()).toMatchObject({
      composer: "",
      messages: [{ role: "user", text: "第二节几点" }, { status: "error", error: { text: "当前模型看不了图。", fix: { label: "去换模型" } } }],
    });
  });

  it("没发成功时重试，带的是同一批图", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.outcome.fail = { code: "unreachable", message: "连不上。" };
    t.c.submit();
    await tick();
    t.outcome.fail = null;
    t.c.retry(t.c.getState().messages[1].id);
    await tick();
    expect(t.requests.map((r) => r.attachments)).toEqual([["f1"], ["f1"]]);
    expect(t.c.getState().messages).toHaveLength(2);
  });

  it("点建议、说的话也带上图；输入框里还有字时，图留给那些字", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.c.setComposer("还没写完");
    t.c.suggest("打开统计页");
    await tick();
    expect(t.requests[0]).not.toHaveProperty("attachments");
    t.c.setComposer("");
    t.c.startVoice("composer");
    t.c.releaseVoice();
    await tick();
    expect(t.requests[1]).toMatchObject({ text: "这张图记一下", source: "voice", attachments: ["f1"] });
  });

  it("重开旧会话时附件跟着消息回来", async () => {
    const t = await opened();
    const old: Attachment = { attachment_id: "o1", kind: "image", name: "a", mime: "", size_bytes: 1, missing: true };
    vi.mocked(t.client.loadSession).mockResolvedValue({
      session_id: "s9", messages: [{ message_id: "1", role: "user", text: "", results: [], attachments: [old] }],
    });
    await t.c.pickSession("s9");
    expect(t.c.getState().messages[0]).toMatchObject({ attachments: [old] });
  });
});

describe("发之前先同意", () => {
  it("没同意时不发；不同意就留着，同意后接着发，之后不再问", async () => {
    const t = await opened({ consented: false });
    t.c.addFiles("image", [image()]);
    await tick();
    t.c.setComposer("整理一下");
    t.c.submit();
    expect(t.c.getState().asking).toMatchObject({ service: "公司网关" });
    t.c.declineConsent();
    expect(t.c.getState()).toMatchObject({ asking: null, composer: "整理一下" });
    expect(t.pending()).toHaveLength(1);
    expect(t.requests).toEqual([]);
    t.c.submit();
    await t.c.acceptConsent();
    await tick();
    expect(t.api.consent).toHaveBeenCalledOnce();
    expect(t.requests).toMatchObject([{ text: "整理一下", attachments: ["f1"] }]);
    expect(t.c.getState().composer).toBe("");
    t.c.addFiles("image", [image()]);
    await tick();
    t.c.submit();
    expect(t.c.getState().asking).toBeNull();
  });

  it("只发文字不问", async () => {
    const t = await opened({ consented: false });
    t.c.suggest("买牛奶");
    await tick();
    expect(t.c.getState().asking).toBeNull();
    expect(t.requests).toHaveLength(1);
  });

  it("后端说还没同意：收回来再问，同意后重发", async () => {
    const t = await opened();
    t.c.addFiles("image", [image()]);
    await tick();
    t.outcome.fail = { code: "attachments_need_consent", message: "要先同意。" };
    t.c.submit();
    await tick();
    expect(t.c.getState()).toMatchObject({ messages: [], asking: { service: "公司网关" } });
    t.outcome.fail = null;
    await t.c.acceptConsent();
    await tick();
    expect(t.requests).toHaveLength(2);
    expect(t.c.getState().messages).toHaveLength(2);
  });

  it("没记下来就不发，说明一声", async () => {
    const t = await opened({ consented: false });
    t.c.addFiles("image", [image()]);
    await tick();
    t.api.consent.mockRejectedValueOnce(new Error("disk"));
    t.c.submit();
    await t.c.acceptConsent();
    expect(t.c.getState()).toMatchObject({ asking: null, notice: "没记下来，再试一次" });
    expect(t.requests).toEqual([]);
    expect(t.pending()).toHaveLength(1);
  });
});

describe("最近的照片", () => {
  async function menu(...args: Parameters<typeof setup>) {
    const t = await opened(...args);
    t.c.openMenu();
    await tick();
    const picked = () => [...pickedPhotos(t.c.getState().attachments)];
    return { ...t, picked };
  }

  it("打开菜单才读，第一次先占位；之后重开时显示着上次的，等新的来", async () => {
    const t = await opened();
    expect(t.api.recentPhotos).not.toHaveBeenCalled();
    t.c.openMenu();
    expect(t.c.getState().photos).toBe("loading");
    await tick();
    expect(t.c.getState().photos).toEqual(PHOTOS);
    t.c.closeMenu();
    t.api.recentPhotos.mockResolvedValueOnce({ access: "granted", photos: PHOTOS.slice(1) });
    t.c.openMenu();
    expect(t.c.getState().photos).toEqual(PHOTOS);
    await tick();
    expect(t.c.getState().photos).toEqual(PHOTOS.slice(1));
  });

  it("系统还在问让不让看时，关掉重开不会再问一次", async () => {
    const t = await opened();
    let answer = (_: RecentPhotos) => {};
    t.api.recentPhotos.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    t.c.openMenu();
    t.c.closeMenu();
    t.c.openMenu();
    expect(t.api.recentPhotos).toHaveBeenCalledOnce();
    answer({ access: "denied", photos: [] });
    await tick();
    expect(t.c.getState()).toMatchObject({ menu: true, photos: [] });
  });

  it("没读到、后端没有这个功能：没有那一行", async () => {
    const t = await opened();
    t.api.recentPhotos.mockRejectedValueOnce(new Error("x"));
    t.c.openMenu();
    await tick();
    expect(t.c.getState().photos).toEqual([]);
    expect((await menu({}, { photos: false })).c.getState()).toMatchObject({ menu: true, photos: [] });
  });

  it("点一下选上，菜单不关；再点一下去掉", async () => {
    const t = await menu();
    t.c.togglePhoto("p2");
    expect(t.picked()).toEqual([["p2", "processing"]]);
    await tick();
    expect(t.c.getState().menu).toBe(true);
    expect(t.api.readPhoto).toHaveBeenCalledWith("p2");
    expect(t.readers.image).toHaveBeenCalledOnce();
    // 名字留空，由后端起
    expect(t.api.addImage).toHaveBeenCalledWith(expect.anything(), "");
    expect(t.picked()).toEqual([["p2", "ready"]]);
    t.c.togglePhoto("p2");
    expect(t.picked()).toEqual([]);
    expect(t.pending()).toEqual([]);
    expect(t.api.remove).toHaveBeenCalledWith("f1");
  });

  it("和输入框里的附件对得上：从那边移除、发出去以后都不再选中，被退回来又选上", async () => {
    const t = await menu();
    t.c.addFiles("image", [image()]);
    t.c.togglePhoto("p1");
    await tick();
    expect(t.picked()).toEqual([["p1", "ready"]]);
    t.c.removeAttachment(t.c.getState().attachments[1].key);
    expect(t.picked()).toEqual([]);
    t.c.togglePhoto("p1");
    await tick();
    t.outcome.fail = { code: "model_cannot_see_images", message: "看不了。" };
    t.c.submit();
    expect(t.picked()).toEqual([]);
    await tick();
    expect(t.picked()).toEqual([["p1", "ready"]]);
  });

  it("和别处选的图合着算上限，超出的不加并说明；去掉一张又能选", async () => {
    const t = await menu({ max_images: 2 });
    t.c.addFiles("image", [image()]);
    t.c.togglePhoto("p1");
    t.c.togglePhoto("p2");
    expect(t.picked()).toEqual([["p1", "processing"]]);
    expect(t.c.getState().notice).toBe("一条消息最多带 2 张图，多出来的没有加");
    await tick();
    t.c.togglePhoto("p1");
    expect(t.c.getState().notice).toBeNull();
    t.c.togglePhoto("p2");
    expect(t.picked()).toEqual([["p2", "processing"]]);
  });

  it("没取到的说明原因，不算选中，再点是重试", async () => {
    const t = await menu();
    t.api.readPhoto.mockRejectedValueOnce({ code: "attachment_invalid", message: "读不出来" });
    t.c.togglePhoto("p1");
    await tick();
    expect(t.picked()).toEqual([]);
    expect(t.c.getState().attachments).toMatchObject([{ name: "照片", status: "failed", error: "读不出来" }]);
    t.c.togglePhoto("p1");
    await tick();
    expect(t.picked()).toEqual([["p1", "ready"]]);
    expect(t.pending()).toHaveLength(1);
  });
});
