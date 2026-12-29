import { useEffect, useState } from "react";

export type ReadImage = (attachment_id: string) => Promise<Uint8Array>;

/** 一张图的地址：读取中是 null，读不到是 "failed"。id 为 null 时不读 */
export function useAttachmentImage(id: string | null, read: ReadImage): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (id === null) return;
    let made: string | null = null;
    let gone = false;
    setUrl(null);
    read(id).then(
      (bytes) => {
        if (gone) return;
        made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
        setUrl(made);
      },
      () => {
        if (!gone) setUrl("failed");
      },
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id, read]);
  return url;
}
