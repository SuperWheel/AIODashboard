/** 复制到剪贴板。旧版 WebView 没有 clipboard 时退回到选中再复制。返回有没有成功。 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 往下试老办法
  }
  const holder = document.createElement("textarea");
  holder.value = text;
  // 只读就不会带出键盘
  holder.readOnly = true;
  holder.style.cssText = "position:fixed;top:0;opacity:0";
  document.body.append(holder);
  holder.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    holder.remove();
  }
}
