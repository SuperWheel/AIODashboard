import { createAssistantController, type AssistantController } from "../controller";
import { DEFAULT_SETUP, type FakeAttachmentSetup } from "../fake/attachments";
import { createFakeClient } from "../fake/fakeClient";
import { memoryStore } from "../fake/store";
import { isReplying } from "../state";
import { BOARD_NOW } from "./boards";

/** 附件的各个状态，停下来截图用。图片是现画的，走的是真正的缩小和重画 */
export const ATTACH_BOARDS = {
  "attach-menu": "加号菜单",
  "attach-menu-loading": "加号菜单 · 在读照片",
  "attach-menu-busy": "加号菜单 · 照片处理中",
  "attach-menu-denied": "加号菜单 · 不让看照片",
  "attach-menu-none": "加号菜单 · 没有照片",
  "attach-menu-desktop": "加号菜单 · 没有照片功能",
  "attach-tray": "选好的图和文件",
  "attach-tray-busy": "处理中和处理失败",
  "attach-consent": "第一次发附件的说明",
  "attach-refused": "发出去后说看不了图",
  "attach-refused-text": "发过图以后，只发文字也被拒",
  "attach-bubble": "气泡里的附件",
  "attach-missing": "旧会话里图片已不在",
} as const;
export type AttachBoard = keyof typeof ATTACH_BOARDS;

/** 画一张像课表的图 */
export async function samplePicture(name: string, width: number, height: number, tint: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const brush = canvas.getContext("2d")!;
  brush.fillStyle = "#fff";
  brush.fillRect(0, 0, width, height);
  const cell = width / 6;
  for (let x = 0; x < 6; x++) {
    for (let y = 0; y * cell < height; y++) {
      brush.fillStyle = (x * 7 + y * 3) % 4 === 0 ? tint : "#EEF1F4";
      brush.fillRect(x * cell + 6, y * cell + 6, cell - 12, cell - 12);
    }
  }
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  return new File([blob], name, { type: "image/png" });
}

const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

/** 等到输入框里的附件都处理完 */
async function processed(controller: AssistantController) {
  while (controller.getState().attachments.some((a) => a.status === "processing")) await settle();
}

const SETUPS: Partial<Record<AttachBoard, Partial<FakeAttachmentSetup>>> = {
  "attach-menu-denied": { photos: "denied" },
  "attach-menu-none": { photos: "none" },
  "attach-menu-desktop": { photos: "off" },
  "attach-consent": { consented: false },
  "attach-refused": { images: "no" },
  "attach-refused-text": { refuse_followup: true },
  "attach-missing": { missing: true },
};

export async function openAttachBoard(board: AttachBoard) {
  let frozen = false;
  const client = createFakeClient({
    now: () => BOARD_NOW,
    store: memoryStore(),
    delay: () => (frozen ? new Promise(() => {}) : Promise.resolve()),
    attachments: { ...DEFAULT_SETUP, consented: true, ...SETUPS[board] },
  });
  const controller = createAssistantController({
    client,
    speech: { start: () => ({ stop: async () => "", cancel() {} }) },
    onOpen: () => true,
  });
  controller.open();
  if (board !== "attach-bubble" && board !== "attach-missing") {
    controller.suggest("明天下午三点跟导师开会，开会前把开题报告改完，另外周五上午去体检");
    await settle(80);
  }

  if (board.startsWith("attach-menu")) {
    frozen = board === "attach-menu-loading";
    controller.openMenu();
    await settle(200);
    if (board === "attach-menu" || board === "attach-menu-busy") {
      controller.togglePhoto("photo2");
      await processed(controller);
    }
    if (board === "attach-menu-busy") {
      frozen = true;
      controller.togglePhoto("photo3");
    }
    return controller;
  }

  const timetable = await samplePicture("课表.png", 1200, 1600, "#9FD9C4");
  const notice = await samplePicture("通知.png", 1600, 1000, "#F2C48D");
  const notes = new File(["第一周：导论"], "课程安排.txt", { type: "text/plain" });
  controller.addFiles("image", board === "attach-missing" ? [timetable, notice] : [timetable, notice, timetable]);
  await processed(controller);
  if (board === "attach-tray-busy") {
    controller.addFiles("text", [new File([new Uint8Array(300 * 1024)], "很长的记录.csv", { type: "text/csv" })]);
    controller.addFiles("image", [new File(["坏的"], "坏图.jpg", { type: "image/jpeg" })]);
    await processed(controller);
    const [first] = controller.getState().attachments;
    controller.removeAttachment(first.key);
    frozen = true;
    controller.addFiles("image", [timetable]);
    controller.addFiles("text", [notes]);
    return controller;
  }
  controller.addFiles("text", [notes]);
  await processed(controller);

  if (board !== "attach-tray") {
    controller.setComposer("把这些安排都加进去");
    controller.submit();
    await settle(120);
  }
  if (board === "attach-refused-text") {
    while (isReplying(controller.getState().messages)) await settle();
    controller.setComposer("图里第二节课是几点");
    controller.submit();
    await settle(120);
  }
  if (board === "attach-missing") {
    const { session_id } = controller.getState();
    controller.newSession();
    if (session_id) await controller.pickSession(session_id);
  }
  return controller;
}
