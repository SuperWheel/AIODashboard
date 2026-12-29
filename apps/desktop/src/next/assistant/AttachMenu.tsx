import { useLayoutEffect, useRef, type ReactNode } from "react";
import { BottomSheet, Collapse } from "../motion";
import type { RecentPhoto } from "./client";
import { Icon } from "./icons";
import { TEXT_ACCEPT } from "./readTextFile";

type Kind = "image" | "text";

/** 从「最近的照片」里选的，以及是不是还在处理 */
type PickedPhotos = ReadonlyMap<string, "processing" | "ready">;

const Badge = ({ status }: { status?: "processing" | "ready" }) => (
  <span className="as-photo-badge absolute top-[6px] right-[6px] flex size-[22px] items-center justify-center rounded-full" data-on={status && ""}>
    {status === "ready" ? <Icon name="check" size={12} weight={3.2} />
      : status && <span className="as-spin flex"><Icon name="spinner" size={12} weight={3.2} /></span>}
  </span>
);

/** 「最近的照片」：点一下选上，再点一下去掉。还没读到时先占着位置 */
function Photos({ photos, picked, onPhoto }: {
  photos: RecentPhoto[] | "loading";
  picked: PickedPhotos;
  onPhoto(photo_id: string): void;
}) {
  return (
    <>
      <div className="flex justify-between px-[6px] text-[13px] leading-[18px] font-semibold text-[#4A5262]">
        <span id="as-photos-title">最近的照片</span>
        <span role="status" className="text-[var(--as-aci)]">{picked.size > 0 && `已选 ${picked.size} 张`}</span>
      </div>
      <div
        role="group"
        aria-labelledby="as-photos-title"
        aria-busy={photos === "loading" || undefined}
        className="as-photos as-scroll -mx-[16px] mt-[14px] flex gap-[10px] overflow-x-auto overflow-y-hidden overscroll-x-contain pr-[52px] pl-[16px]"
      >
        {photos === "loading"
          ? Array.from({ length: 5 }, (_, i) => <span key={i} className="as-tile size-[84px] flex-none rounded-[18px]" />)
          : photos.map(({ photo_id, thumbnail }, i) => {
              const status = picked.get(photo_id);
              return (
                <button
                  key={photo_id}
                  type="button"
                  data-press="card"
                  aria-label={`第 ${i + 1} 张照片`}
                  aria-pressed={status !== undefined}
                  aria-busy={status === "processing" || undefined}
                  onClick={() => onPhoto(photo_id)}
                  className="as-photo relative size-[84px] flex-none overflow-hidden rounded-[18px]"
                >
                  <img src={thumbnail} alt="" draggable={false} decoding="async" className="size-full object-cover" />
                  <Badge status={status} />
                </button>
              );
            })}
      </div>
    </>
  );
}

function Key({ icon, label, onClick }: { icon: "camera" | "album" | "clip"; label: string; onClick(): void }) {
  return (
    <button
      type="button"
      data-press="button"
      onClick={onClick}
      className="as-attach-key flex h-[88px] min-w-0 flex-1 flex-col items-center justify-center gap-[8px] rounded-[22px] text-[15px] font-semibold"
    >
      <span className="flex text-[var(--as-aci)]"><Icon name={icon} size={24} weight={2} /></span>
      {label}
    </button>
  );
}

/** 加号菜单：在键盘的位置升起来，选好文件、点外面、按返回键都会关上。 */
export function AttachMenu({ open, photos, picked, onPhoto, onFiles, onHeight, onClose }: {
  open: boolean;
  /** 空的就没有「最近的照片」那一行，面板跟着变矮 */
  photos: RecentPhoto[] | "loading";
  picked: PickedPhotos;
  onPhoto(photo_id: string): void;
  onFiles(kind: Kind, files: File[]): void;
  /** 面板现在多高，上面的内容要让出这么多 */
  onHeight(height: number): void;
  onClose(): void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const row = photos === "loading" || photos.length > 0;
  const picker = (kind: Kind) => ({
    type: "file" as const,
    hidden: true,
    onChange(e: React.ChangeEvent<HTMLInputElement>) {
      const picked = [...(e.target.files ?? [])];
      // 清空后再选同一张也会触发
      e.target.value = "";
      if (picked.length > 0) onFiles(kind, picked);
    },
  });
  return (
    <>
      {/* 放在面板外面：系统的选择界面回来时，面板可能已经收起了 */}
      <input ref={camera} {...picker("image")} accept="image/*" capture="environment" aria-label="拍照" />
      <input ref={album} {...picker("image")} accept="image/*" multiple aria-label="从相册选图片" />
      <input ref={files} {...picker("text")} accept={TEXT_ACCEPT} multiple aria-label="选择文件" />
      <BottomSheet
        label="添加图片或文件"
        open={open}
        onClose={onClose}
        zIndex={44}
        data-press-scope="on"
        scrimClassName="as-attach-scrim"
        className="as-root as-attach box-border outline-none"
      >
        <Measured onHeight={onHeight}>
          <Collapse open={row} innerClassName="pb-[14px]">
            {row && <Photos photos={photos} picked={picked} onPhoto={onPhoto} />}
          </Collapse>
          <div className="flex gap-[10px]">
            <Key icon="camera" label="拍照" onClick={() => camera.current?.click()} />
            <Key icon="album" label="相册" onClick={() => album.current?.click()} />
            <Key icon="clip" label="文件" onClick={() => files.current?.click()} />
          </div>
        </Measured>
      </BottomSheet>
    </>
  );
}

function Measured({ onHeight, children }: { onHeight(height: number): void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    // 面板上边有 1px 的白边
    const report = () => onHeight(el.offsetHeight + 1);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [onHeight]);
  return (
    <div
      ref={root}
      className="touch-pan-x px-[16px] pt-[18px]"
      style={{ paddingBottom: "max(35px, calc(var(--nx-safe-b, 0px) + 12px))" }}
    >
      {children}
    </div>
  );
}
