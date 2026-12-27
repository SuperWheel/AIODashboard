import { useRef } from "react";
import { showNotice } from "../../shell/Notice";
import { Field, INPUT, SmallButton } from "./Sheet";

/**
 * 密钥输入。已保存的密钥只以遮挡写法出现在占位文字里，输入框里永远只有这次新填的内容，
 * 而且按密码显示，输入法不会记住。
 */
export default function KeyField({
  value,
  saved,
  hint,
  onChange,
}: {
  value: string;
  /** 现在这把还能不能用 */
  saved: boolean;
  hint: string | null;
  onChange: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  const paste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!input.current || input.current.closest("[inert]")) return;
      if (text) onChange(text);
      else showNotice("剪贴板里没有文字");
    } catch {
      // 有的系统不让网页读剪贴板
      input.current?.focus();
      showNotice("读不到剪贴板，请直接在输入框里粘贴");
    }
  };

  return (
    <Field label="API Key" action={<SmallButton onClick={() => void paste()}>粘贴</SmallButton>}>
      <input
        ref={input}
        type="password"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder={saved ? (hint ?? "已保存") : "粘贴或输入密钥"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} ${saved ? "placeholder:text-[var(--nx-ink)]!" : ""}`}
      />
    </Field>
  );
}
