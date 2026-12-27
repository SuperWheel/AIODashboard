import { useState } from "react";
import { Sheet, SheetContent, useSheetValue } from "../../sheet/ui";
import { showNotice } from "../../shell/Notice";
import KeyField from "./KeyField";
import { checkKey, shortAddress } from "./logic";
import { DangerZone, FieldCard, Hint, useRequestTurn } from "./Sheet";
import type { ModelService, ModelServiceSource } from "./types";
import { ConnectionTest, useConnection } from "./useConnection";
import type { ModelSettingsState } from "./useModelSettings";

interface KeyFormProps {
  source: ModelServiceSource;
  service: ModelService;
  apply: ModelSettingsState["apply"];
  onClose: () => void;
}

/** 填官方密钥。 */
export default function KeySheet({ open, session, service, ...props }: Omit<KeyFormProps, "service"> & {
  open: boolean;
  session: number;
  service: ModelService | null;
}) {
  const turn = useRequestTurn(open, session);
  return (
    <Sheet open={open} title={service?.name ?? ""} onClose={props.onClose}>
      {service && <KeyForm key={session} turn={turn} service={service} {...props} />}
    </Sheet>
  );
}

function KeyForm({ source, service, apply, onClose, turn }: KeyFormProps & {
  turn: React.MutableRefObject<number>;
}) {
  const [draft, setDraft] = useSheetValue(() => "");
  const [busy, setBusy] = useState(false);
  const { connection, reset, refuse, run } = useConnection(source, turn);
  const key = checkKey(draft);
  const typed = draft.trim() !== "";
  // 已经有密钥、什么都没改时，勾就是「好了」
  const canSave = typed ? key.ok : service.key_saved;

  const commit = async (request: Promise<unknown>, failure: string) => {
    setBusy(true);
    try {
      await request;
      onClose();
    } catch {
      showNotice(failure);
      setBusy(false);
    }
  };
  const save = () => {
    if (!typed) return onClose();
    if (key.ok) void commit(apply(source.setKey(service.id, key.value)), "密钥没有保存成功");
  };
  const test = () => {
    if (!typed && !service.key_saved) return refuse("先填密钥");
    if (typed && !key.ok) return refuse(key.error);
    void run({
      service_id: service.id,
      preset: null,
      base_url: service.base_url,
      protocol: service.protocol,
      key: key.ok ? key.value : null,
      model: service.model?.id ?? null,
    });
  };
  const openKeyPage = () => {
    if (!source.openKeyPage) return showNotice("到 platform.deepseek.com 的 API keys 页面创建");
    source.openKeyPage(null).catch(() => showNotice("网页没有打开"));
  };

  return (
    <SheetContent title={service.name} canSave={canSave} saving={busy} onSave={save} onClose={onClose}>
      <FieldCard>
        <KeyField
          value={draft}
          saved={service.key_saved}
          hint={service.key_hint}
          onChange={(text) => {
            setDraft(text);
            reset();
          }}
        />
      </FieldCard>
      {typed && !key.ok ? (
        <Hint bad>{key.error}</Hint>
      ) : (
        <Hint>
          {source.sample ? "这是示例，密钥不会发出去。" : `密钥只发往 ${shortAddress(service.base_url)}。`}
          <button
            type="button"
            onClick={openKeyPage}
            className="relative font-semibold text-[var(--aci)] after:absolute after:-inset-x-[4px] after:-inset-y-[12px]"
          >
            去哪里拿密钥
          </button>
        </Hint>
      )}
      <ConnectionTest connection={connection} onTest={test} />
      {service.key_saved && (
        <DangerZone
          label="清除密钥"
          question="清除后要重新填一把，助手才能用这个服务。"
          confirm="清除"
          busy={busy}
          onConfirm={() => void commit(apply(source.clearKey(service.id)), "密钥没有清除成功")}
        />
      )}
    </SheetContent>
  );
}
