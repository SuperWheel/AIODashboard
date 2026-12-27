import { useState, type FormEvent } from "react";
import { Dialog } from "./Dialog";
import type { SyncConfig } from "./types";

const FIELD =
  "nx-soft-chip box-border h-[48px] w-full rounded-[18px] px-[14px] text-[16px] outline-none! placeholder:text-[var(--nx-ink-3)] focus:shadow-[0_0_0_2px_color-mix(in_srgb,var(--ac)_55%,#fff)]";

/** 地址和令牌在后端是一起保存的，所以两行点进来是同一个小窗。 */
export function SyncDialog({
  config,
  focus,
  onSave,
  onClose,
}: {
  config: SyncConfig;
  focus: "server" | "token";
  onSave: (url: string, token: string) => Promise<void>;
  onClose: () => void;
}) {
  const [url, setUrl] = useState(config.url ?? "");
  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!url.trim() || !token.trim()) {
      setError(url.trim() ? "请填访问令牌" : "请填服务器地址");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(url.trim(), token.trim());
      onClose();
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "没有保存成功");
      setSaving(false);
    }
  };

  return (
    <Dialog title="同步服务器" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-[14px] px-[4px] pt-[8px] pb-[4px]">
        <label className="flex flex-col gap-[7px] text-[13px] leading-[1.2] text-[var(--nx-ink-3)]">
          <span className="pl-[6px]">服务器地址</span>
          <input
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            data-autofocus={focus === "server" ? "" : undefined}
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className={FIELD}
          />
        </label>
        <label className="flex flex-col gap-[7px] text-[13px] leading-[1.2] text-[var(--nx-ink-3)]">
          <span className="pl-[6px]">访问令牌</span>
          <input
            type="password"
            autoComplete="off"
            data-autofocus={focus === "token" ? "" : undefined}
            placeholder={config.token_set ? "已保存，改动时重新填一遍" : ""}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className={FIELD}
          />
        </label>
        {error && (
          <p role="alert" className="m-0 px-[6px] text-[13px] leading-[1.45] text-[var(--nx-late)]">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={saving}
          className="nx-btn-primary h-[48px] rounded-[24px] text-[16px] font-semibold disabled:opacity-60"
        >
          {saving ? "正在保存" : "保存"}
        </button>
      </form>
    </Dialog>
  );
}
