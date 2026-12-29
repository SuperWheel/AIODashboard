import type { AssistantClient, AssistantError, Attachment, AttachmentCapability, RecentPhoto } from "./client";
import { errorText } from "./errors";
import type { AssistantState, PendingAttachment } from "./state";

type Api = NonNullable<AssistantClient["attachments"]>;
type Kind = PendingAttachment["kind"];

export interface AttachmentReaders {
  /** 缩小并重画成 JPEG */
  image(file: File): Promise<Uint8Array>;
  text(file: File): Promise<string>;
}

/** 还没读到 capability 时用的上限，后端会再检查一次 */
const DEFAULT_LIMIT = 4;
/** 留着最近几张图的内容，切换画面时不必再读。一张最多 768 KB */
const KEPT_IMAGES = 12;
/** 「最近的照片」一行放几张 */
const RECENT_PHOTOS = 20;

export const limitOf = (capability: AttachmentCapability | null, kind: Kind) =>
  (kind === "image" ? capability?.max_images : capability?.max_files) ?? DEFAULT_LIMIT;

/** 处理失败的只是留在那里说明原因，不占名额，也不会发出去 */
export const countOf = (attachments: PendingAttachment[], kind: Kind) =>
  attachments.filter((a) => a.kind === kind && a.status !== "failed").length;

export const readyOf = (attachments: PendingAttachment[]): Attachment[] =>
  attachments.flatMap((a) => (a.status === "ready" ? [a.attachment] : []));

/** 有附件可发，或马上就有 */
export const isFilled = (attachments: PendingAttachment[]) => attachments.some((a) => a.status !== "failed");

/** 还有附件在处理，要等它好了才能发 */
export const isPreparing = (attachments: PendingAttachment[]) => attachments.some((a) => a.status === "processing");

/** 从「最近的照片」里选了哪几张。没处理成的不算，再点一次就是重试 */
export const pickedPhotos = (attachments: PendingAttachment[]) =>
  new Map(attachments.flatMap((a) => (a.photo_id && a.status !== "failed" ? [[a.photo_id, a.status] as const] : [])));

/** 后端给的服务写成「名称（地址）」。拆成名称和主机名；认不出地址时整个当作名称 */
export function splitService(service: string): { name: string; host: string | null } {
  const [, name, address] = /^(.+)（([^（）]+)）$/.exec(service) ?? [];
  if (name && /^https?:\/\//i.test(address)) {
    try {
      return { name, host: new URL(address).hostname };
    } catch {
      // 不是完整的网址
    }
  }
  return { name: service, host: null };
}

/** 后端在存消息之前就拒绝了，文字和附件都要还给用户 */
const REFUSALS = [
  "attachments_need_consent",
  "model_cannot_see_images",
  "attachment_invalid",
  "attachment_too_large",
  "attachment_too_many",
];
export function refusalOf(e: unknown): AssistantError | null {
  const error = e as Partial<AssistantError> | null;
  return typeof error?.code === "string" && REFUSALS.includes(error.code) ? (error as AssistantError) : null;
}

interface Source {
  /** 显示在处理中和失败的说明里 */
  name: string;
  photo_id?: string;
  load(): Promise<File>;
}

/** 输入框里的附件：选好、处理、移除，以及菜单里最近的照片。 */
export function createAttachmentBox({ api, readers, get, set, uid }: {
  api: Api;
  readers: AttachmentReaders;
  get(): AssistantState;
  set(patch: Partial<AssistantState>): void;
  uid(): string;
}) {
  const images = new Map<string, Promise<Uint8Array>>();
  /** 一次只处理一张：几张大图同时解码，手机内存吃不消 */
  let line = Promise.resolve();
  let reading = 0;
  let listing = false;
  let listed = false;

  const find = (key: string) => get().attachments.find((a) => a.key === key);
  const replace = (key: string, next: PendingAttachment) =>
    set({ attachments: get().attachments.map((a) => (a.key === key ? next : a)) });

  function keep(id: string, bytes: Promise<Uint8Array>) {
    images.set(id, bytes);
    if (images.size > KEPT_IMAGES) images.delete(images.keys().next().value!);
  }

  async function store(key: string, kind: Kind, source: Source): Promise<Attachment | null> {
    const file = await source.load();
    if (kind === "text") return api.addText(await readers.text(file), file.name);
    const bytes = await readers.image(file);
    if (!find(key)) return null;
    const attachment = await api.addImage(bytes, file.name);
    keep(attachment.attachment_id, Promise.resolve(bytes));
    return attachment;
  }

  async function prepare(key: string, kind: Kind, source: Source) {
    if (!find(key)) return;
    const { name, photo_id } = source;
    try {
      const attachment = await store(key, kind, source);
      if (find(key)) {
        if (attachment) replace(key, { key, kind, name: attachment.name, photo_id, status: "ready", attachment });
      } else if (attachment) {
        // 处理的时候用户已经不要它了
        forget(attachment.attachment_id);
      }
    } catch (e) {
      if (find(key)) replace(key, { key, kind, name, photo_id, status: "failed", error: errorText(e, "没加上") });
    }
  }

  function forget(id: string) {
    images.delete(id);
    // 删不掉也不要紧，没发出去的后端启动时会清
    api.remove(id).catch(() => {});
  }

  function append(kind: Kind, sources: Source[]) {
    const { attachments, capability } = get();
    const limit = limitOf(capability, kind);
    const accepted = sources.slice(0, Math.max(0, limit - countOf(attachments, kind)));
    const added = accepted.map((source) => ({ source, key: uid() }));
    const over = accepted.length < sources.length;
    set({
      attachments: [
        ...attachments,
        ...added.map(({ source: { name, photo_id }, key }): PendingAttachment =>
          ({ key, kind, name, photo_id, status: "processing" })),
      ],
      notice: over ? `一条消息最多带 ${limit} ${kind === "image" ? "张图" : "个文件"}，多出来的没有加` : null,
    });
    for (const { source, key } of added) line = line.then(() => prepare(key, kind, source));
  }

  function remove(key: string) {
    const gone = find(key);
    if (!gone) return;
    set({ attachments: get().attachments.filter((a) => a.key !== key) });
    if (gone.status === "ready") forget(gone.attachment.attachment_id);
  }

  return {
    add(kind: Kind, files: File[]) {
      if (files.length === 0) return;
      set({ menu: false });
      append(kind, files.map((file) => ({ name: file.name, load: async () => file })));
    },

    remove,

    /** 点一下「最近的照片」里的一张：选上，或者去掉。可以接着选，菜单不关 */
    togglePhoto(photo_id: string) {
      const before = get().attachments.find((a) => a.photo_id === photo_id);
      if (before) remove(before.key);
      if (before && before.status !== "failed") {
        set({ notice: null });
        return;
      }
      append("image", [{
        name: "照片",
        photo_id,
        // 名字留空，由后端起
        load: async () => new File([await api.readPhoto!(photo_id) as BlobPart], "", { type: "image/jpeg" }),
      }]);
    },

    /** 每次打开菜单都重新读，可能刚拍了新的。读过一次以后先显示上次的，不再空着等 */
    async listPhotos() {
      // 系统可能正在问用户让不让看，不能再问一次
      if (!api.recentPhotos || !api.readPhoto || listing) return;
      listing = true;
      if (!listed) set({ photos: "loading" });
      let photos: RecentPhoto[] = [];
      try {
        const recent = await api.recentPhotos(RECENT_PHOTOS);
        if (recent.access === "granted") photos = recent.photos;
      } catch {
        // 读不到就当没有，拍照和相册照样能用
      }
      listing = false;
      listed = true;
      set({ photos });
    },

    read(id: string): Promise<Uint8Array> {
      const kept = images.get(id);
      if (kept) return kept;
      const bytes = api.read(id);
      keep(id, bytes);
      // 没读到的不能留着，下次还要再试
      bytes.catch(() => images.delete(id));
      return bytes;
    },

    /** 可能刚在设置里换了模型，每次打开都重新读 */
    async refresh() {
      const mine = ++reading;
      try {
        const capability = await api.capability();
        if (mine === reading) set({ capability });
      } catch {
        // 读不到就用上一次的；后端发送时会再检查
      }
    },

    consent: () => api.consent(),
  };
}
