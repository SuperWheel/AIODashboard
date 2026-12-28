import { useRef, useState } from "react";
import { Collapse, SwapView } from "../../motion";
import { Sheet, SheetContent, useSheetValue } from "../../sheet/ui";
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
  shortAddress,
  uniqueName,
} from "./logic";
import ModelsCard, { type ManualDraft } from "./ModelsCard";
import PickRow from "./PickRow";
import { DangerZone, Field, FieldCard, FieldLine, focusSheet, Hint, INPUT, useRequestTurn } from "./Sheet";
import type {
  Failed,
  ModelOption,
  ModelService,
  ModelServiceSource,
  ModelSettings,
  ServiceProbe,
} from "./types";
import type { ModelSettingsState } from "./useModelSettings";

type Fetching =
  | { state: "idle" | "busy" }
  | { state: "failed"; text: string }
  /** probing 是还在试探强度的那几个，空的就是全部做完 */
  | { state: "done"; models: ModelOption[]; probing: string[] };

type Page = "preset" | "custom";
const PAGES: { key: Page; name: string }[] = [
  { key: "preset", name: "常用服务商" },
  { key: "custom", name: "自定义接口" },
];

/** 每个服务商和自定义接口各填各的，来回切换不丢，密钥也不会跟到另一家去。 */
interface Filled {
  draft: string;
  models: ModelOption[];
  readFrom: string | null;
  manual: ManualDraft | null;
}
const BLANK: Filled = { draft: "", models: [], readFrom: null, manual: null };

/** 模型多到一个个点 × 太慢时，给一个全部移除。 */
const CLEAR_AT = 10;
const LINK =
  "relative font-semibold text-[var(--aci)] after:absolute after:-inset-x-[4px] after:-inset-y-[12px]";

/** 清单从哪里读来的：协议和地址都算。 */
const origin = (protocol: string, url: string) => `${protocol} ${url}`;

interface ServiceFormProps {
  source: ModelServiceSource;
  /** 协议和常用服务商的名单在这里面 */
  settings: ModelSettings;
  service: ModelService | null;
  /** 打开时直接展开这个模型的档位 */
  openModel?: string | null;
  apply: ModelSettingsState["apply"];
  onClose: () => void;
}

/** 添加或编辑第三方服务，service 为 null 是添加。编辑时不能换成另一家，所以没有两页切换。 */
export default function ServiceSheet({ open, session, settings, ...props }: Omit<ServiceFormProps, "settings"> & {
  open: boolean;
  session: number;
  settings: ModelSettings | null;
}) {
  const turn = useRequestTurn(open, session);
  const title = props.service ? "编辑第三方服务" : "添加第三方服务";
  return (
    <Sheet open={open} title={title} onClose={props.onClose} deferBody={!props.openModel}>
      {settings && (
        <ServiceForm key={session} settings={settings} sheetTitle={title} turn={turn} {...props} />
      )}
    </Sheet>
  );
}

function ServiceForm({
  source,
  settings,
  service,
  openModel = null,
  apply,
  onClose,
  sheetTitle,
  turn,
}: ServiceFormProps & { sheetTitle: string; turn: React.MutableRefObject<number> }) {
  const { protocols, presets } = settings;
  // 从名单里去掉的那家，当作自定义接口来编辑
  const saved = presets.find((p) => p.id === service?.preset);
  const [page, setPage] = useState<Page>(
    (service ? saved : presets.length > 0) ? "preset" : "custom",
  );
  const [presetId, setPresetId] = useSheetValue(
    () => saved?.id ?? (presets.length === 1 ? presets[0].id : null),
  );
  const [protocolId, setProtocolId] = useSheetValue(() => service?.protocol ?? protocols[0]?.id ?? "");
  /** 服务商还没选时，名单直接展开 */
  const [picking, setPicking] = useState(page === "preset" && presetId === null);
  const shelf = useRef(new Map<string, Filled>());
  const [name, setName] = useState(service?.name ?? "");
  const [url, setUrl] = useState(service?.base_url ?? "");
  const [draft, setDraft] = useSheetValue(() => "");
  const [urlTouched, setUrlTouched] = useState(false);
  const [models, setModels] = useSheetValue(() => service?.models ?? []);
  /** 清单是从哪里读来的；地址或协议变了，重新获取就整份换掉 */
  const [readFrom, setReadFrom] = useState(
    service && origin(service.protocol ?? "", service.base_url),
  );
  const [manual, setManual] = useSheetValue<ManualDraft | null>(() => null);
  const [fetching, setFetching] = useState<Fetching>({ state: "idle" });
  const [busy, setBusy] = useState(false);
  const latest = useRef(models);
  latest.current = models;

  const preset = page === "preset" ? (presets.find((p) => p.id === presetId) ?? null) : null;
  const protocol = (page === "custom" ? protocolId : preset?.protocol) ?? "";
  const address = checkAddress(page === "custom" ? url : (preset?.base_url ?? ""), protocol);
  const from = address.ok ? origin(protocol, address.value) : null;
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
  const title =
    page === "preset" && !service ? uniqueName(preset?.name ?? "", settings.services) : name.trim();
  const canSave =
    title !== "" && connected && kept.length > 0 && !(leftover && !manualName.ok);

  // 边打字边报「写得不对」太吵，离开输入框再说；写成 http:// 则马上提示
  const addressError =
    page === "custom" &&
    !address.ok && url.trim() && (urlTouched || /^http:\/\//i.test(url.trim()))
      ? address.error
      : null;
  const keyError = typedKey && !key.ok ? key.error : null;

  /** 地址、协议或密钥变了，上一次获取的结果就不算数。 */
  const invalidate = () => {
    turn.current++;
    setFetching({ state: "idle" });
  };

  /** 换到另一页或另一家：收起现在填的，拿出那边上次填的。 */
  const move = (nextPage: Page, nextPreset: string | null) => {
    const slot = (p: Page, id: string | null) => (p === "custom" ? p : `preset ${id}`);
    const here = slot(page, presetId);
    const there = slot(nextPage, nextPreset);
    setPage(nextPage);
    if (presetId !== nextPreset) setPresetId(nextPreset);
    if (here === there) return;
    invalidate();
    // 还没选服务商时先填的，归第一个选中的那家
    const unclaimed = page === "preset" && nextPage === "preset" && presetId === null;
    if (unclaimed) return;
    shelf.current.set(here, { draft, models, readFrom, manual });
    const filled = shelf.current.get(there) ?? BLANK;
    if (draft !== filled.draft) setDraft(filled.draft);
    if (models.length || filled.models.length) setModels(filled.models);
    setReadFrom(filled.readFrom);
    if (manual !== filled.manual) setManual(filled.manual);
  };

  const fetchModels = async () => {
    if (!connected || !address.ok || from === null) return;
    const mine = ++turn.current;
    const probe: ServiceProbe = {
      service_id: service?.id ?? null,
      preset: page === "preset" ? presetId : null,
      base_url: address.value,
      protocol,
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
    const merged = mergeFetched(before, read, readFrom !== from);
    const probing = modelsToProbe(merged, read);
    setModels(merged);
    setReadFrom(from);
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

  const openKeyPage = () => {
    if (!preset?.key_url) return;
    if (!source.openKeyPage) return showNotice(`到 ${shortAddress(preset.key_url)} 创建`);
    source.openKeyPage(preset.id).catch(() => showNotice("网页没有打开"));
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
          name: title,
          base_url: address.value,
          protocol,
          preset: page === "preset" ? presetId : null,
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
  const outdated = readFrom !== null && from !== null && readFrom !== from && models.some((m) => !m.manual);
  const again =
    fetching.state === "done" ||
    (from !== null && readFrom === from && models.some((m) => !m.manual));

  return (
    <SheetContent
      title={sheetTitle}
      canSave={canSave}
      saving={busy}
      onSave={save}
      onClose={onClose}
    >
      {!service && presets.length > 0 && (
        <div role="tablist" aria-label="添加方式" className="flex flex-none gap-[8px]">
          {PAGES.map(({ key: k, name: text }) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={page === k}
              onClick={() => {
                move(k, presetId);
                setPicking(k === "preset" && presetId === null);
              }}
              className={`relative h-[42px] flex-1 rounded-[21px] text-[15px] after:absolute after:-inset-y-[1px] after:inset-x-0 ${
                page === k
                  ? "bg-[color-mix(in_srgb,var(--ac)_62%,#4a5a66)] font-bold text-white shadow-[0_6px_14px_rgb(24_39_75/0.14)]"
                  : "bg-white font-medium text-[var(--nx-ink-2)]"
              }`}
            >
              {text}
            </button>
          ))}
        </div>
      )}

      <div className="flex-none">
        <SwapView
          swapKey={page}
          axis="x"
          direction={page === "custom" ? 1 : -1}
          className="flex-col gap-[12px]"
          style={{ display: "flex" }}
        >
          {(page === "custom" || service) && (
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
          )}
          {page === "preset" && (
            <FieldCard>
              <PickRow
                label="服务商"
                options={service ? presets.filter((p) => p.id === presetId) : presets}
                chosen={presetId}
                fallback="选一个"
                open={picking}
                onOpen={setPicking}
                onPick={(id) => move("preset", id)}
              />
            </FieldCard>
          )}

          <FieldCard>
            {page === "custom" && (
              <>
                {protocol && (
                  <>
                    <PickRow
                      label="接口协议"
                      options={protocols}
                      chosen={protocol}
                      fallback={protocol}
                      open={picking}
                      onOpen={setPicking}
                      onPick={(id) => {
                        if (id === protocolId) return;
                        setProtocolId(id);
                        invalidate();
                      }}
                    />
                    {!picking && <FieldLine />}
                  </>
                )}
                <Field label="接口地址">
                  <input
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={protocols.find((p) => p.id === protocol)?.example ?? "https://"}
                    aria-invalid={addressError !== null}
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      invalidate();
                    }}
                    onBlur={(e) => {
                      if (!e.currentTarget.closest("[inert]")) setUrlTouched(true);
                    }}
                    className={INPUT}
                  />
                </Field>
                <FieldLine />
              </>
            )}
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
          ) : page === "custom" ? (
            <Hint>
              地址只接受 https，{source.sample ? "这是示例，密钥不会发出去。" : "密钥只发往这个地址。"}
            </Hint>
          ) : (
            <Hint>
              地址和协议已经配好，只需要填密钥。
              {preset?.key_url && (
                <button type="button" onClick={openKeyPage} className={LINK}>
                  去哪里拿密钥
                </button>
              )}
            </Hint>
          )}
        </SwapView>
      </div>

      <div className="flex-none">
        <ModelsCard
          models={models}
          missing={missing}
          probing={probing}
          fetchButton={
            <button
              type="button"
              disabled={!connected || working}
              onClick={(event) => {
                focusSheet(event.currentTarget);
                void fetchModels();
              }}
              className={`relative flex h-[36px] flex-none items-center gap-[6px] rounded-[18px] px-[14px] text-[14px] font-bold after:absolute after:-inset-[4px] disabled:cursor-default ${
                connected
                  ? "bg-[color-mix(in_srgb,var(--ac)_14%,#fff)] text-[var(--aci)]"
                  : "bg-[#eef1f4] text-[#a9afba]"
              }`}
            >
              <Refresh spinning={working} />
              {fetching.state === "busy"
                ? "正在获取"
                : working
                  ? "正在检测强度"
                  : again
                    ? "重新获取"
                    : "获取可用模型"}
            </button>
          }
          status={
            <div role="status">
              <Collapse open={fetching.state === "failed"}>
                <p className="m-0 px-[18px] pb-[10px] text-[14px] leading-[1.5] text-[var(--nx-late)]">
                  没有获取成功：{fetching.state === "failed" && fetching.text}。
                </p>
              </Collapse>
              <Collapse open={fetching.state === "done" && read.length === 0}>
                <p className="m-0 px-[18px] pb-[10px] text-[14px] leading-[1.5] text-[var(--nx-ink-2)]">
                  这个服务没有给出模型。
                </p>
              </Collapse>
              {read.length > 0 && <span className="sr-only">读到 {read.length} 个模型</span>}
            </div>
          }
          empty={
            read.length > 0
              ? "都移除了。至少留一个才能保存。"
              : fetching.state === "failed" || fetching.state === "done"
                ? "可以再获取一次，或者自己填模型名。至少要有一个才能保存。"
                : connected
                  ? "读取这把密钥能用的模型和各自的思考强度，也可以自己添加。"
                  : page === "preset"
                    ? "填好密钥后，读取它能用的模型和各自的思考强度。"
                    : "填好地址和密钥后，读取能用的模型和各自的思考强度。"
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
        <Collapse open={outside.length > 0 || models.length > 0} innerClassName="pt-[12px]">
          <Hint>
            <span className="mr-[12px]">
              {outside.length > 0 ? (
                <>
                  读到的里有 {outside.length} 个不在列表里。
                  <button
                    type="button"
                    onClick={(event) => {
                      focusSheet(event.currentTarget);
                      setModels([...models, ...outside]);
                    }}
                    className={LINK}
                  >
                    全部加入
                  </button>
                </>
              ) : outdated ? (
                "地址或协议换过了，这份清单可能对不上，重新获取一次。"
              ) : (
                "点 × 移除不用的，保存后只留列表里的模型。"
              )}
            </span>
            {models.length > CLEAR_AT && (
              <button
                type="button"
                onClick={(event) => {
                  focusSheet(event.currentTarget);
                  setModels([]);
                }}
                className={LINK}
              >
                全部移除
              </button>
            )}
          </Hint>
        </Collapse>
      </div>

      {service && (
        <DangerZone
          label="删除这个服务"
          question="密钥会一起删掉，不能恢复。"
          confirm="删除"
          busy={busy}
          onConfirm={() => void commit(apply(source.removeService(service.id)), "没有删除成功")}
        />
      )}
    </SheetContent>
  );
}
