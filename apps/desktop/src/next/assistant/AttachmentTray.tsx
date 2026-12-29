import type { ReactNode } from "react";
import { Presence } from "../motion";
import { Icon } from "./icons";
import { openerProps, takeFocus } from "./menuOpener";
import type { PendingAttachment } from "./state";
import { useAttachmentImage, type ReadImage } from "./useAttachmentImage";

function Remove({ name, className, onClick }: { name: string; className: string; onClick(): void }) {
  return (
    <button
      type="button"
      data-press-scope="on"
      data-press="icon"
      aria-label={`移除：${name}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`flex size-[36px] flex-none items-center justify-center ${className}`}
    >
      <span className="flex size-[20px] items-center justify-center rounded-full bg-[#4A5262] text-white">
        <Icon name="close" size={12} weight={3} />
      </span>
    </button>
  );
}

const Spinner = ({ size }: { size: number }) => (
  <span className="as-spin flex"><Icon name="spinner" size={size} weight={2.4} /></span>
);

function ImageTile({ item, read }: { item: PendingAttachment; read: ReadImage }) {
  const url = useAttachmentImage(item.status === "ready" ? item.attachment.attachment_id : null, read);
  const shown = url && url !== "failed";
  return (
    <div
      role={shown ? undefined : "img"}
      aria-label={shown ? undefined : `${item.name}，${item.status === "failed" ? item.error : "处理中"}`}
      className={`as-tile flex size-[64px] flex-col items-center justify-center gap-[4px] overflow-hidden rounded-[14px] ${item.status === "failed" ? "text-[#c2412d]" : "text-[#646B78]"}`}
      data-failed={item.status === "failed" || undefined}
    >
      {shown ? (
        <img src={url} alt={item.name} draggable={false} className="as-fade size-full object-cover" />
      ) : item.status === "failed" ? (
        <>
          <Icon name="alert" size={18} weight={2.6} />
          <span className="px-[4px] text-center text-[11px] leading-[1.2]">{item.error}</span>
        </>
      ) : (
        <Spinner size={20} />
      )}
    </div>
  );
}

function FileChip({ item, onRemove }: { item: PendingAttachment; onRemove(): void }) {
  const failed = item.status === "failed";
  return (
    <div
      className="as-tile flex h-[36px] max-w-[230px] items-center rounded-[14px] pl-[10px] text-[14px]"
      data-failed={failed || undefined}
    >
      <span className={`mr-[7px] flex flex-none ${failed ? "text-[#c2412d]" : "text-[var(--as-aci)]"}`}>
        {item.status === "processing" ? <Spinner size={16} /> : <Icon name={failed ? "alert" : "doc"} size={16} weight={2.2} />}
      </span>
      <span className="truncate leading-[1.3]">{item.name}</span>
      {failed && <span className="ml-[6px] flex-none text-[12px] text-[#c2412d]">{item.error}</span>}
      <Remove name={item.name} className="" onClick={onRemove} />
    </div>
  );
}

function More({ size, onClick }: { size: string; onClick(): void }) {
  return (
    <button
      {...openerProps}
      type="button"
      data-press-scope="on"
      data-press="icon"
      aria-label="再加图片或文件"
      aria-haspopup="dialog"
      onClick={(e) => {
        takeFocus(e.currentTarget);
        onClick();
      }}
      className={`${size} box-border flex flex-none items-center justify-center rounded-[14px] border-[1.5px] border-dashed border-[#C3C9D2] text-[#646B78]`}
    >
      <Icon name="plus" size={18} weight={2.2} />
    </button>
  );
}

const ROW = "as-scroll flex gap-[8px] overflow-x-auto overscroll-x-contain px-[14px]";

/** 输入框里文字上方的附件：图片一行、文件一行，放不下时横着滑。 */
export function AttachmentTray({ attachments, read, onRemove, onMore }: {
  attachments: PendingAttachment[];
  read: ReadImage;
  onRemove(key: string): void;
  /** 再加一些。只有图时右边的圆钮是发送，加号就没有了 */
  onMore?(): void;
}) {
  const images = attachments.filter((a) => a.kind === "image");
  const files = attachments.filter((a) => a.kind === "text");
  const show = (item: PendingAttachment, children: ReactNode) => (
    <Presence key={item.key} role="listitem" open appear preset="scale" className="relative flex-none">
      {children}
    </Presence>
  );
  return (
    <div className="pt-[2px] pb-[4px]">
      {images.length > 0 && (
        <div className={`${ROW} pt-[8px] pb-[4px]`} role="list" aria-label="要发的图片">
          {images.map((item) => show(item, (
            <>
              <ImageTile item={item} read={read} />
              <Remove name={item.name} className="absolute -top-[12px] -right-[12px]" onClick={() => onRemove(item.key)} />
            </>
          )))}
          {onMore && <More size="size-[64px]" onClick={onMore} />}
        </div>
      )}
      {files.length > 0 && (
        <div className={`${ROW} pt-[6px] pb-[2px]`} role="list" aria-label="要发的文件">
          {files.map((item) => show(item, <FileChip item={item} onRemove={() => onRemove(item.key)} />))}
          {onMore && images.length === 0 && <More size="size-[36px]" onClick={onMore} />}
        </div>
      )}
    </div>
  );
}
