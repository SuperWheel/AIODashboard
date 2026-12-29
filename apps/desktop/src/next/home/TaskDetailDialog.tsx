import { useEffect, useState } from "react";
import type { TodoAttachment, TodoDetail } from "../api/types";
import { formatCreatedDay } from "../model/day";
import { eventStateText, lateText, linkHost, whenLabel } from "../model/tasks";
import type { TaskItem } from "../model/types";
import { Popup } from "../motion";
import Checkbox from "./Checkbox";
import EventIcon from "./EventIcon";
import { ChevronRight, Clock, Close, ImageIcon, Link, Pencil } from "./icons";

interface TaskDetailDialogProps {
  task: TaskItem | null;
  today: string;
  loadDetail: (id: string) => Promise<TodoDetail>;
  loadImage: (sha256: string) => Promise<Uint8Array>;
  onToggleDone: (id: string, done: boolean) => void;
  /** 不传时「编辑」按钮不可用 */
  onEdit?: (id: string) => void;
  onClose: () => void;
}

const chipLook = "nx-soft-chip inline-flex h-[32px] items-center rounded-[16px] text-[13px] leading-none font-semibold";

function AttachmentHeading({ label, count }: { label: string; count: number }) {
  return (
    <h3 className="m-0 flex items-center gap-[6px] text-[13px] leading-[1.3] font-semibold text-[var(--nx-ink-3)]">
      <span>{label}</span>
      <span className="nx-num font-bold text-[var(--nx-ink-2)]">{count}</span>
    </h3>
  );
}

function isWebLink(item: TodoAttachment): item is TodoAttachment & { url: string } {
  if (item.kind !== "link" || !item.url) return false;
  try {
    const { protocol } = new URL(item.url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

function LinkRow({ url, title }: { url: string; title: string | null }) {
  const host = linkHost(url);
  const name = title?.trim();
  return (
    <a
      href={url}
      data-press="row"
      target="_blank"
      rel="noreferrer noopener"
      className="nx-soft-chip flex min-h-[60px] items-center gap-[12px] rounded-[18px] py-[10px] pr-[8px] pl-[12px] text-inherit no-underline"
    >
      <span
        className="flex size-[38px] flex-none items-center justify-center rounded-[12px] border border-white/95 text-[var(--aci)]"
        style={{
          background: "linear-gradient(180deg, color-mix(in srgb, var(--ac) 8%, #fff), color-mix(in srgb, var(--ac) 20%, #fff))",
          boxShadow: "inset 0 1px 0 #fff",
        }}
      >
        <Link size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <span className="truncate text-[15px] leading-[1.35] font-semibold">{name || host}</span>
        {name && (
          <span className="truncate text-[13px] leading-[1.3] text-[var(--nx-ink-3)]">{host}</span>
        )}
      </span>
      <span className="flex flex-none text-[var(--nx-ink-3)]">
        <ChevronRight size={18} />
      </span>
    </a>
  );
}

function ImageTile({ item, loadImage }: {
  item: TodoAttachment;
  loadImage: TaskDetailDialogProps["loadImage"];
}) {
  const { blob_sha256: hash, mime } = item;
  const title = item.title?.trim();
  const [url, setUrl] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    setUrl(null);
    setReady(false);
    if (!hash) return;
    loadImage(hash).then((bytes) => {
      if (!active) return;
      const blob = new Blob([new Uint8Array(bytes)], { type: mime ?? "" });
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {
      if (active) setUrl(null);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [hash, mime, loadImage]);

  return (
    <div className="flex min-w-0 flex-col gap-[6px]">
      <div
        role="img"
        aria-label={title || "任务图片"}
        className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-[16px] border border-white/95"
        style={{
          background: "linear-gradient(160deg, color-mix(in srgb, var(--ac) 7%, #F4F6F8), color-mix(in srgb, var(--ac) 16%, #E9EDF1))",
          boxShadow: "0 6px 16px rgb(24 39 75 / 0.07)",
          color: "color-mix(in srgb, var(--ac) 45%, #9AA1AD)",
        }}
      >
        {!ready && <ImageIcon size={26} />}
        {url && (
          <img
            alt=""
            src={url}
            className={`absolute inset-0 size-full object-cover ${ready ? "" : "opacity-0"}`}
            onLoad={() => setReady(true)}
            onError={() => {
              setReady(false);
              setUrl(null);
            }}
          />
        )}
      </div>
      {title && (
        <span className="truncate text-[12px] leading-[1.3] text-[var(--nx-ink-3)]">{title}</span>
      )}
    </div>
  );
}

type AttachmentsProps = Pick<TaskDetailDialogProps, "loadDetail" | "loadImage"> & { id: string };

function Attachments({ id, loadDetail, loadImage }: AttachmentsProps) {
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<TodoAttachment[] | "failed" | null>(null);

  useEffect(() => {
    let active = true;
    setItems(null);
    loadDetail(id).then((detail) => {
      if (!active) return;
      setItems(detail.attachments
        .filter((item) => !item.deleted_at)
        .sort((a, b) => a.sort_order - b.sort_order));
    }).catch(() => {
      if (active) setItems("failed");
    });
    return () => { active = false; };
  }, [id, loadDetail, attempt]);

  if (!items) return null;
  if (items === "failed") {
    return (
      <div role="status" className="flex items-center gap-[6px] text-[15px] text-[var(--nx-ink-3)]">
        附件没有加载出来
        <button
          type="button"
          className="h-[44px] px-[8px] font-semibold text-[var(--aci)]"
          onClick={() => setAttempt((n) => n + 1)}
        >
          重试
        </button>
      </div>
    );
  }
  const links = items.filter(isWebLink);
  const images = items.filter((item) => item.kind === "image");
  return (
    <>
      {links.length > 0 && (
        <div className="flex flex-col gap-[8px]">
          <AttachmentHeading label="链接" count={links.length} />
          {links.map((link) => <LinkRow key={link.id} url={link.url} title={link.title} />)}
        </div>
      )}
      {images.length > 0 && (
        <div className="flex flex-col gap-[8px]">
          <AttachmentHeading label="图片" count={images.length} />
          <div className="grid grid-cols-2 gap-[10px]">
            {images.map((item) => <ImageTile key={item.id} item={item} loadImage={loadImage} />)}
          </div>
        </div>
      )}
    </>
  );
}

export default function TaskDetailDialog({
  task, today, loadDetail, loadImage, onToggleDone, onEdit, onClose,
}: TaskDetailDialogProps) {
  const when = task && whenLabel(task, today);
  const state = task && eventStateText(task);
  const place = task?.event && task.location;
  const created = task && formatCreatedDay(task.createdAt);

  return (
    <Popup
      open={task !== null}
      onClose={onClose}
      label="任务详情"
      variant="dialog"
      zIndex={40}
      className="nx-soft-glass flex max-h-[calc(100%-32px)] w-[calc(100%-32px)] min-w-0 flex-col overflow-hidden rounded-[28px] pt-[12px]"
      onContextMenu={(event) => {
        if (!(event.target instanceof Element && event.target.closest("a"))) event.preventDefault();
      }}
    >
      {task && (
        <>
          <div className="mx-[12px] flex flex-none items-center justify-between">
            <button
              type="button"
              aria-disabled={!onEdit}
              onClick={() => onEdit?.(task.id)}
              className="nx-btn-primary flex h-[44px] flex-none items-center gap-[6px] rounded-[22px] pr-[16px] pl-[14px] text-[15px] font-semibold"
            >
              <Pencil size={16} />
              <span>编辑</span>
            </button>
            <button
              type="button"
              aria-label="关闭"
              data-press="icon"
              className="nx-btn-quiet flex size-[44px] flex-none items-center justify-center rounded-full p-0"
              onClick={onClose}
            >
              <Close size={18} />
            </button>
          </div>
          <div key={task.id} className="nx-scroll min-h-0 overflow-y-auto overscroll-contain">
            <div className="flex flex-col gap-[16px] px-[16px] pt-[16px] pb-[18px]">
              <div className="-ml-[10px] flex items-start gap-[2px]">
                {task.event ? (
                  <span className="-mt-[7px] flex size-[44px] flex-none items-center justify-center">
                    <EventIcon event={task.event} size={24} />
                  </span>
                ) : (
                  <Checkbox
                    size="detail"
                    done={task.done}
                    late={lateText(task) !== ""}
                    label={task.title}
                    onToggle={(done) => onToggleDone(task.id, done)}
                  />
                )}
                <h2 className="m-0 min-w-0 flex-1 text-[21px] leading-[1.4] font-bold [overflow-wrap:anywhere]">
                  {task.title}
                </h2>
              </div>
              {(when || task.tag || place) && (
                <div className="flex flex-wrap gap-[8px]">
                  {when && (
                    <span className={`${chipLook} gap-[6px] pr-[12px] pl-[10px] text-[var(--nx-ink-body)]`}>
                      <Clock size={15} />
                      <span className="nx-num">{when}</span>
                    </span>
                  )}
                  {state && (
                    <span className={`${chipLook} px-[12px] ${task.event?.state === "ongoing" ? "text-[var(--aci)]" : "text-[var(--nx-ink-3)]"}`}>
                      {state}
                    </span>
                  )}
                  {task.tag && (
                    <span className={`${chipLook} gap-[7px] pr-[12px] pl-[11px] text-[var(--nx-ink-body)]`}>
                      <span
                        aria-hidden="true"
                        className="size-[8px] rounded-full"
                        style={{ background: task.tag.color }}
                      />
                      {task.tag.name}
                    </span>
                  )}
                  {place && (
                    <span className={`${chipLook} max-w-full px-[12px] text-[var(--nx-ink-body)]`}>
                      <span className="truncate leading-[1.3]">{place}</span>
                    </span>
                  )}
                </div>
              )}
              {task.notes.trim() && (
                <p className="m-0 text-[15px] leading-[1.6] whitespace-pre-wrap text-[var(--nx-ink-body)] [overflow-wrap:anywhere]">
                  {task.notes}
                </p>
              )}
              <Attachments id={task.id} loadDetail={loadDetail} loadImage={loadImage} />
              {created && (
                <p className="m-0 text-[12px] leading-[1.3] text-[var(--nx-ink-3)]">创建于 {created}</p>
              )}
            </div>
          </div>
        </>
      )}
    </Popup>
  );
}
