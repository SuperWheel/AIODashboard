import { useEffect, useRef, useState } from "react";
import { Check } from "../../home/icons";
import { showNotice } from "../../shell/Notice";
import { Refresh } from "./icons";
import KeyField from "./KeyField";
import {
  applyProbed,
  checkAddress,
  checkKey,
  checkModelName,
  failureText,
  keyStaysValid,
  manualModel,
  mergeFetched,
  modelsToProbe,
  outsideModels,
} from "./logic";
import ModelsCard, { type ManualDraft } from "./ModelsCard";
import { DangerZone, Field, FieldCard, FieldLine, Hint, INPUT, Sheet } from "./Sheet";
import type {
  Failed,
  ModelOption,
  ModelService,
  ModelServiceSource,
  ServiceProbe,
} from "./types";
import type { ModelSettingsState } from "./useModelSettings";

type Fetching =
  | { state: "idle" | "busy" }
  | { state: "failed"; text: string }
  /** probing 是还在试探强度的那几个，空的就是全部做完 */
  | { state: "done"; models: ModelOption[]; probing: string[] };

/** 添加或编辑第三方服务，service 为 null 是添加。 */
export default function ServiceSheet({
  source,
  service,
  openModel = null,
  apply,
  onClose,
}: {
  source: ModelServiceSource;
  service: ModelService | null;
  /** 打开时直接展开这个模型的档位 */
  openModel?: string | null;
  apply: ModelSettingsState["apply"];
  onClose: () => void;
}) {
  const [name, setName] = useState(service?.name ?? "");
  const [url, setUrl] = useState(service?.base_url ?? "");
  const [draft, setDraft] = useState("");
  const [urlTouched, setUrlTouched] = useState(false);
  const [models, setModels] = useState(service?.models ?? []);
  /** 清单是从哪个地址读来的；地址变了，重新获取就整份换掉 */
  const [readFrom, setReadFrom] = useState(service?.base_url ?? null);
  const [manual, setManual] = useState<ManualDraft | null>(null);
  const [fetching, setFetching] = useState<Fetching>({ state: "idle" });
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const latest = useRef(models);
  latest.current = models;
  useEffect(
    () => () => {
      turn.current++;
    },
    [],
  );

  const address = checkAddress(url);
  const key = checkKey(draft);
  const typedKey = draft.trim() !== "";
  const keptKey = keyStaysValid(service, address);
  const moved = service?.key_saved === true && address.ok && !keptKey;
  const connected = address.ok && (typedKey ? key.ok : keptKey);

  // 填好了名字还没点「添加」就保存，也算加进去
  const manualName = checkModelName(manual?.name ?? "", models);
  const leftover = !!manual?.name.trim();
  const read = fetching.state === "done" ? fetching.models : [];
  const kept =
    manual && manualName.ok
      ? [...models, manualModel(manualName.value, manual.levels, read)]
      : models;
  const canSave =
    name.trim() !== "" && connected && kept.length > 0 && !(leftover && !manualName.ok);

  // 边打字边报「写得不对」太吵，离开输入框再说；写成 http:// 则马上提示
  const addressError =
    !address.ok && url.trim() && (urlTouched || /^http:\/\//i.test(url.trim()))
      ? address.error
      : null;
  const keyError = typedKey && !key.ok ? key.error : null;

  /** 地址或密钥变了，上一次获取的结果就不算数。 */
  const invalidate = () => {
    turn.current++;
    setFetching({ state: "idle" });
  };

  const fetchModels = async () => {
    if (!connected || !address.ok) return;
    const mine = ++turn.current;
    const probe: ServiceProbe = {
      service_id: service?.id ?? null,
      base_url: address.value,
      key: key.ok ? key.value : null,
      model: null,
    };
    const broken = (): Failed => ({ ok: false, failure: "unknown", http_status: null });

    // 第 1 步：读列表，马上显示
    setFetching({ state: "busy" });
    const list = await source.listModels(probe).catch(broken);
    if (mine !== turn.current) return;
    if (!list.ok) return setFetching({ state: "failed", text: failureText(list) });
    const read = list.models;
    if (read.length === 0) return setFetching({ state: "done", models: [], probing: [] });
    const before = latest.current;
    const merged = mergeFetched(before, read, readFrom !== address.value);
    const probing = modelsToProbe(merged, read);
    setModels(merged);
    setReadFrom(address.value);
    setFetching({ state: "done", models: read, probing });

    // 第 2 步：试探服务没写明的强度，试出来再补上
    const probed = await source.probeModels(probe, probing).catch(broken);
    if (mine !== turn.current) return;
    if (!probed.ok && probed.failure === "key_rejected") {
      // 不带密钥也能读列表的服务，到这一步才知道密钥无效：整次获取不算数
      setModels(before);
      setReadFrom(readFrom);
      return setFetching({ state: "failed", text: failureText(probed) });
    }
    const results = probed.ok ? probed.models : [];
    setModels((current) => applyProbed(current, results));
    setFetching({ state: "done", models: applyProbed(read, results), probing: [] });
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
    if (!canSave || !address.ok) return;
    const current =
      kept.find((m) => m.id === service?.model?.id) ??
      kept.find((m) => m.tools_ok !== false) ??
      kept[0];
    void commit(
      apply(
        source.saveService({
          service_id: service?.id ?? null,
          name: name.trim(),
          base_url: address.value,
          key: key.ok ? key.value : null,
          models: kept,
          model: current.id,
        }),
      ),
      "没有保存成功",
    );
  };

  const probing = fetching.state === "done" ? fetching.probing : [];
  const working = fetching.state === "busy" || probing.length > 0;
  const outside = outsideModels(models, read);
  const missing = new Set(
    read.length > 0
      ? models.filter((m) => !m.manual && !read.some((r) => r.id === m.id)).map((m) => m.id)
      : [],
  );
  const again =
    fetching.state === "done" ||
    (address.ok && readFrom === address.value && models.some((m) => !m.manual));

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

      <div className="flex flex-none items-center gap-[12px]">
        <button
          type="button"
          disabled={!connected || working}
          onClick={() => void fetchModels()}
          className={`flex h-[46px] flex-none items-center gap-[7px] rounded-[23px] px-[20px] text-[15px] font-bold disabled:cursor-default ${
            again || !connected
              ? "bg-white disabled:text-[#a9afba]"
              : "bg-[color-mix(in_srgb,var(--ac)_62%,#4a5a66)] text-white shadow-[0_6px_14px_rgb(24_39_75/0.14)] disabled:opacity-70"
          }`}
        >
          <Refresh spinning={working} />
          {fetching.state === "busy"
            ? "正在获取"
            : working
              ? "正在检测强度"
              : again
                ? "重新获取"
                : "获取模型配置"}
        </button>
        <span
          role="status"
          className={`flex min-w-0 items-center gap-[6px] text-[14px] leading-[1.4] font-semibold ${
            fetching.state === "failed" ? "text-[var(--nx-late)]" : "text-[var(--aci)]"
          }`}
        >
          {fetching.state === "failed" && fetching.text}
          {read.length > 0 && (
            <>
              <Check size={15} strokeWidth={3} />
              读到 {read.length} 个模型
            </>
          )}
          {fetching.state === "done" && read.length === 0 && (
            <span className="text-[var(--nx-ink-3)]">这个服务没有给出模型</span>
          )}
        </span>
      </div>

      <ModelsCard
        models={models}
        missing={missing}
        probing={probing}
        empty={
          read.length > 0
            ? "都移除了。至少留一个才能保存。"
            : fetching.state === "failed" || fetching.state === "done"
              ? "可以再获取一次，或者自己填模型名。至少要有一个才能保存。"
              : "地址和密钥填好后，点上面的按钮，读取这把密钥能用的模型和各自的思考强度。"
        }
        startOpen={openModel}
        manual={manual}
        manualName={manualName}
        onChange={setModels}
        onManual={setManual}
        onAdd={() => {
          setModels(kept);
          setManual(null);
        }}
      />
      {outside.length > 0 ? (
        <Hint>
          读到的里有 {outside.length} 个不在列表里。
          <button
            type="button"
            onClick={() => setModels([...models, ...outside])}
            className="relative font-semibold text-[var(--aci)] after:absolute after:-inset-x-[4px] after:-inset-y-[12px]"
          >
            全部加入
          </button>
        </Hint>
      ) : (
        models.length > 0 && <Hint>点 × 移除不用的，保存后只留列表里的模型。</Hint>
      )}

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
