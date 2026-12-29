import type { AssistantClient, AssistantError, Attachment, AttachmentCapability } from "../client";
import { samplePhoto, samplePhotos } from "./photos";

/** 示例后端的附件功能是什么状态。界面上每一种都要能看到 */
export interface FakeAttachmentSetup {
  images: AttachmentCapability["images"];
  consented: boolean;
  /** images 是 unknown 时，第一次发图由服务答复能不能看 */
  probe: "yes" | "no";
  /** 最近的照片：有、用户不让看、一张都没有、后端没有这个功能（桌面端） */
  photos: "yes" | "denied" | "none" | "off";
  /** 重开旧会话时图片都已经不在了 */
  missing: boolean;
  /** 图能发出去，之后只有文字的追问因为前面的图被拒 */
  refuse_followup: boolean;
}

export const DEFAULT_SETUP: FakeAttachmentSetup = {
  images: "yes", consented: false, probe: "yes", photos: "yes", missing: false, refuse_followup: false,
};

/**
 * 预览网址里的开关：?images=yes|no|unknown|off&consent=yes|no&probe=yes|no&photos=yes|denied|none|off&missing=1&followup=refused。
 * images=off 是后端没有附件功能，返回 null。
 */
export function setupFromQuery(search: string): FakeAttachmentSetup | null {
  const query = new URLSearchParams(search);
  const images = query.get("images");
  if (images === "off") return null;
  const photos = query.get("photos");
  return {
    images: images === "no" || images === "unknown" ? images : "yes",
    consented: query.get("consent") === "yes",
    probe: query.get("probe") === "no" ? "no" : "yes",
    photos: photos === "denied" || photos === "none" || photos === "off" ? photos : "yes",
    missing: query.has("missing"),
    refuse_followup: query.get("followup") === "refused",
  };
}

const CANNOT_SEE = "当前模型看不了图，换一个能看图的模型再发。";
const failure = (code: string, message: string): AssistantError => ({ code, message });
const MAX_IMAGES = 4;
const MAX_FILES = 4;
const MAX_IMAGE_BYTES = 768 * 1024;

/** 只存在内存里，刷新就没了 */
export function createFakeAttachments(setup: FakeAttachmentSetup, { id, wait }: {
  id(): string;
  wait(ms: number): Promise<void>;
}) {
  let current = { ...setup };
  const stored = new Map<string, { attachment: Attachment; bytes: Uint8Array | null; sent: boolean }>();

  const api: NonNullable<AssistantClient["attachments"]> = {
    async capability() {
      await wait(60);
      return {
        images: current.images,
        service: "示例服务（https://api.example.com/v1）",
        model: "示例模型",
        consented: current.consented,
        max_images: MAX_IMAGES,
        max_files: MAX_FILES,
      };
    },
    async probe() {
      await wait(1400);
      current.images = current.probe;
      return { images: current.probe };
    },
    async consent() {
      await wait(120);
      current.consented = true;
    },
    async addImage(bytes, name) {
      await wait(500);
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw failure("attachment_invalid", "读不出来");
      if (bytes.length > MAX_IMAGE_BYTES) throw failure("attachment_too_large", "图太大了");
      const attachment: Attachment = {
        attachment_id: id(), kind: "image", name: name || "图片 1", mime: "image/jpeg", size_bytes: bytes.length,
        ...sizeOf(bytes),
      };
      stored.set(attachment.attachment_id, { attachment, bytes, sent: false });
      return attachment;
    },
    async addText(text, name) {
      await wait(300);
      const attachment: Attachment = {
        attachment_id: id(), kind: "text", name, mime: "text/plain", size_bytes: new TextEncoder().encode(text).length,
      };
      stored.set(attachment.attachment_id, { attachment, bytes: null, sent: false });
      return attachment;
    },
    async remove(attachment_id) {
      if (stored.get(attachment_id)?.sent) throw failure("invalid", "已经发出去了，不能删。");
      stored.delete(attachment_id);
    },
    async read(attachment_id) {
      await wait(80);
      const bytes = stored.get(attachment_id)?.bytes;
      if (!bytes) throw failure("not_found", "找不到这张图。");
      return bytes;
    },
    ...(setup.photos !== "off" && {
      async recentPhotos(limit) {
        await wait(400);
        if (current.photos === "denied") return { access: "denied", photos: [] };
        return { access: "granted", photos: current.photos === "none" ? [] : samplePhotos(limit) };
      },
      async readPhoto(photo_id) {
        await wait(200);
        return samplePhoto(photo_id);
      },
    }),
  };

  return {
    api,
    set: (patch: Partial<FakeAttachmentSetup>) => void (current = { ...current, ...patch }),
    /** 发送前的检查，和真实后端一样：不符合就拒绝，不存消息 */
    async take(ids: string[]): Promise<Attachment[]> {
      if (ids.length === 0) return [];
      const taken = ids.map((attachment_id) => {
        const entry = stored.get(attachment_id);
        if (!entry) throw failure("attachment_invalid", "有一个附件找不到了，重新选一次。");
        return entry;
      });
      if (!current.consented) throw failure("attachments_need_consent", "发图片和文件之前要先同意。");
      const images = taken.filter(({ attachment }) => attachment.kind === "image").length;
      if (images > MAX_IMAGES || taken.length - images > MAX_FILES) {
        throw failure("attachment_too_many", "附件太多了。");
      }
      // 已经知道看不了的，不用再发
      if (images > 0 && current.images === "no") {
        throw failure("model_cannot_see_images", CANNOT_SEE);
      }
      for (const entry of taken) entry.sent = true;
      return taken.map(({ attachment }) => attachment);
    },
    /** 发出的请求里有图时，服务收不收。拒绝时返回要抛的错误，并记住这个模型看不了图 */
    async refusal(followup: boolean): Promise<AssistantError | null> {
      if (current.images === "unknown") await api.probe();
      const refused = current.images === "no" || (followup && current.refuse_followup);
      return refused ? failure("model_cannot_see_images", CANNOT_SEE) : null;
    },
    /** 消息撤回了，附件回到还没发出去的样子 */
    release(ids: string[]) {
      for (const attachment_id of ids) stored.get(attachment_id)!.sent = false;
    },
    restore: (attachments: Attachment[]) =>
      attachments.map((a) => (current.missing && a.kind === "image" ? { ...a, missing: true } : a)),
  };
}

/** 从 JPEG 的帧头里读宽高 */
export function sizeOf(bytes: Uint8Array): { width: number; height: number } | null {
  for (let i = 2; i + 8 < bytes.length && bytes[i] === 0xff; ) {
    const marker = bytes[i + 1];
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
    }
    i += 2 + length;
  }
  return null;
}
