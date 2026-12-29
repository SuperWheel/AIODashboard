import type { Attachment } from "./client";
import { Icon } from "./icons";
import { useAttachmentImage, type ReadImage } from "./useAttachmentImage";

/** 只有一张时按原来的比例，太长太宽的裁掉一点 */
function shapeOf({ width, height }: Attachment): number {
  return width && height ? Math.min(1.6, Math.max(0.7, width / height)) : 4 / 3;
}

function Picture({ image, single, read }: { image: Attachment; single: boolean; read: ReadImage }) {
  const url = useAttachmentImage(image.missing ? null : image.attachment_id, read);
  const lost = image.missing || url === "failed";
  return (
    <div
      className={`overflow-hidden rounded-[14px] bg-white/60 ${single ? "w-[220px] max-w-full" : "aspect-square w-[108px] min-w-0"}`}
      style={single ? { aspectRatio: lost ? 1.6 : shapeOf(image) } : undefined}
    >
      {lost ? (
        <div className="flex size-full flex-col items-center justify-center gap-[6px] px-[6px] text-center text-[13px] leading-[1.3] text-[#646B78]">
          <Icon name="album" size={22} weight={1.8} />
          {image.missing ? "图片已不在" : "图片没读出来"}
        </div>
      ) : (
        url && (
          // 长按归消息的菜单，图片自己不接手
          <img src={url} alt={image.name} draggable={false} className="as-fade pointer-events-none block size-full object-cover" />
        )
      )}
    </div>
  );
}

/** 自己发的消息带的图片和文件，排在文字上面。图片一张时单独放，多张时排成两列 */
export function MessageAttachments({ attachments, read }: { attachments: Attachment[]; read: ReadImage }) {
  const images = attachments.filter((a) => a.kind === "image");
  const files = attachments.filter((a) => a.kind === "text");
  return (
    // 气泡圆角 20px，图片离边 6px，圆角正好 14px
    <div className="-mx-[9px] -mt-[5px] flex flex-col gap-[6px] not-last:mb-[8px] last:-mb-[5px]">
      {images.length > 0 && (
        <div className={images.length > 1 ? "grid w-max max-w-full grid-cols-2 gap-[6px]" : ""}>
          {images.map((image) => (
            <Picture key={image.attachment_id} image={image} single={images.length === 1} read={read} />
          ))}
        </div>
      )}
      {files.map((file) => (
        <div key={file.attachment_id} className="flex h-[40px] max-w-full items-center gap-[8px] self-start rounded-[14px] bg-white/60 pr-[12px] pl-[10px] text-[14px] leading-none">
          <span className="flex text-[var(--as-aci)]"><Icon name="doc" size={18} weight={2} /></span>
          <span className="truncate leading-[1.3]">{file.name}</span>
          {file.missing && <span className="flex-none text-[13px] text-[#646B78]">已不在</span>}
        </div>
      ))}
    </div>
  );
}
