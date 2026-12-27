import { useEffect, useRef, useState } from "react";
import { showNotice } from "../../shell/Notice";
import { RadioRow } from "./choices";
import KeyField from "./KeyField";
import { FAILURE_TEXT, checkAddress, checkKey, keyStaysValid } from "./logic";
import {
  DangerZone,
  Field,
  FieldCard,
  FieldLine,
  Hint,
  INPUT,
  Sheet,
  SmallButton,
} from "./Sheet";
import type { ModelList, ModelService, ModelServiceSource, ServiceProbe } from "./types";
import { ConnectionTest, useConnection } from "./useConnection";
import type { ModelSettingsState } from "./useModelSettings";

type Reading = { state: "idle" | "reading" } | { state: "done"; list: ModelList };

/** 添加或编辑第三方服务，service 为 null 是添加。 */
export default function ServiceSheet({
  source,
  service,
  apply,
  onClose,
}: {
  source: ModelServiceSource;
  service: ModelService | null;
  apply: ModelSettingsState["apply"];
  onClose: () => void;
}) {
  const [name, setName] = useState(service?.name ?? "");
  const [url, setUrl] = useState(service?.base_url ?? "");
  const [draft, setDraft] = useState("");
  const [model, setModel] = useState(service?.model?.id ?? "");
  const [urlTouched, setUrlTouched] = useState(false);
  const [reading, setReading] = useState<Reading>({ state: "idle" });
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { connection, reset, refuse, run } = useConnection(source);
  const modelInput = useRef<HTMLInputElement>(null);
  const readTurn = useRef(0);
  useEffect(
    () => () => {
      readTurn.current++;
    },
    [],
  );

  const address = checkAddress(url);
  const key = checkKey(draft);
  const typedKey = draft.trim() !== "";
  const keptKey = keyStaysValid(service, address);
  const moved = service?.key_saved === true && address.ok && !keptKey;
  const canSave =
    name.trim() !== "" && address.ok && (typedKey ? key.ok : keptKey);

  // 边打字边报「写得不对」太吵，离开输入框再说；写成 http:// 则马上提示
  const addressError =
    !address.ok && url.trim() && (urlTouched || /^http:\/\//i.test(url.trim()))
      ? address.error
      : null;
  const keyError = typedKey && !key.ok ? key.error : null;

  /** 地址或密钥变了，之前的测试结果和模型列表都不算数。 */
  const invalidate = () => {
    readTurn.current++;
    setReading({ state: "idle" });
    setRefusal(null);
    reset();
  };

  /** 测试和读列表共用；内容不够时返回要提示的话。 */
  const probe = (): ServiceProbe | string => {
    if (!address.ok) return address.error;
    if (typedKey ? !key.ok : !keptKey) return key.ok ? "先填密钥" : key.error;
    return {
      service_id: service?.id ?? null,
      base_url: address.value,
      key: key.ok ? key.value : null,
      model: model.trim() || null,
    };
  };

  const readModels = async () => {
    const request = probe();
    if (typeof request === "string") return setRefusal(request);
    const mine = ++readTurn.current;
    setRefusal(null);
    setReading({ state: "reading" });
    const list = await source
      .listModels(request)
      .catch(() => ({ ok: false, failure: "unknown" }) as const);
    if (mine !== readTurn.current) return;
    setReading({ state: "done", list });
    if (!list.ok || list.models.length === 0) modelInput.current?.focus();
  };
  const test = () => {
    const request = probe();
    if (typeof request === "string") refuse(request);
    else void run(request);
  };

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
    const content = probe();
    if (!canSave || typeof content === "string") return;
    void commit(apply(source.saveService({ ...content, name: name.trim() })), "没有保存成功");
  };

  const models = reading.state === "done" && reading.list.ok ? reading.list.models : [];

  return (
    <Sheet
      title={service ? "编辑第三方服务" : "添加第三方服务"}
      canSave={canSave}
      saving={busy}
      onSave={save}
      onClose={onClose}
    >
      <FieldCard>
        <Field label="名称">
          <input
            type="text"
            autoComplete="off"
            maxLength={30}
            placeholder="自己认得出来就行"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={INPUT}
          />
        </Field>
      </FieldCard>

      <FieldCard>
        <Field label="接口地址">
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://"
            aria-invalid={addressError !== null}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              invalidate();
            }}
            onBlur={() => setUrlTouched(true)}
            className={INPUT}
          />
        </Field>
        <FieldLine />
        <KeyField
          value={draft}
          saved={keptKey}
          hint={service?.key_hint ?? null}
          onChange={(text) => {
            setDraft(text);
            invalidate();
          }}
        />
      </FieldCard>
      {addressError || keyError ? (
        <Hint bad>{addressError ?? keyError}</Hint>
      ) : moved && !typedKey ? (
        <Hint bad>换了地址，要重新填一把密钥。</Hint>
      ) : (
        <Hint>要兼容 OpenAI 的接口格式，地址只接受 https。密钥只发往这个地址。</Hint>
      )}

      <FieldCard>
        <Field
          label="模型"
          action={
            <SmallButton disabled={reading.state === "reading"} onClick={() => void readModels()}>
              {reading.state === "reading" ? "正在读取" : "从服务读取"}
            </SmallButton>
          }
        >
          <input
            ref={modelInput}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="模型名"
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              reset();
            }}
            className={INPUT}
          />
        </Field>
        {models.length > 0 && (
          <>
            <FieldLine />
            <div
              role="radiogroup"
              aria-label="服务里的模型"
              className="nx-scroll flex max-h-[232px] flex-col overflow-y-auto px-[8px] py-[4px]"
            >
              {models.map((m) => (
                <div key={m.id} className="flex flex-none">
                  <RadioRow
                    group="service-model"
                    checked={m.id === model.trim()}
                    title={m.name}
                    onChoose={() => {
                      setModel(m.id);
                      reset();
                    }}
                  />
                </div>
              ))}
            </div>
          </>
        )}
      </FieldCard>
      {refusal ? (
        <Hint bad>{refusal}</Hint>
      ) : reading.state === "done" && !reading.list.ok ? (
        <Hint bad>没读到列表：{FAILURE_TEXT[reading.list.failure]}。自己填模型名也可以。</Hint>
      ) : reading.state === "done" && models.length === 0 ? (
        <Hint>这个服务没有给出模型，自己填模型名就行。</Hint>
      ) : models.length > 0 ? (
        <Hint>选一个，或者自己填模型名。</Hint>
      ) : (
        <Hint>读不到列表时可以自己填模型名。</Hint>
      )}

      <ConnectionTest connection={connection} onTest={test} />

      {service && (
        <DangerZone
          label="删除这个服务"
          question="密钥会一起删掉，不能恢复。"
          confirm="删除"
          busy={busy}
          onConfirm={() => void commit(apply(source.removeService(service.id)), "没有删除成功")}
        />
      )}
    </Sheet>
  );
}
