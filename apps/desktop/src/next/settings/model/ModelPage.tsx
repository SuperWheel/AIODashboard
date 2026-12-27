import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { showNotice } from "../../shell/Notice";
import { RadioRow, Section, SegmentBar } from "./choices";
import { Back, Edit, Plus } from "./icons";
import KeySheet from "./KeySheet";
import { FAILURE_TEXT, THINKING, currentService, shortAddress, visibleModels } from "./logic";
import ServiceSheet from "./ServiceSheet";
import type { ModelList, ModelService, ModelServiceSource, ModelSettings } from "./types";
import type { ModelSettingsState } from "./useModelSettings";

const NOTE = "m-0 text-[13px] leading-[1.45] text-[var(--nx-ink-3)]";
const TEXT_BUTTON =
  "min-h-[44px] self-start px-[10px] text-left text-[14px] font-semibold text-[var(--aci)]";

/** 「模型服务」子页：盖住底部导航栏，自己带背景。 */
export default function ModelPage({
  source,
  state,
  onBack,
}: {
  source: ModelServiceSource;
  state: ModelSettingsState;
  onBack: () => void;
}) {
  const { settings, failed, apply, reload } = state;
  const page = useRef<HTMLDivElement>(null);
  /** 正在编辑的服务 id，"new" 是新加 */
  const [editing, setEditing] = useState<string | null>(null);
  const closeSheet = useCallback(() => setEditing(null), []);
  useLayoutEffect(() => page.current?.focus({ preventScroll: true }), []);

  const change = (request: Promise<ModelSettings>) => {
    apply(request).catch(() => showNotice("没有改成功，再试一次"));
  };

  const service = settings && currentService(settings);
  const edited = settings?.services.find((s) => s.id === editing) ?? null;
  const thinkable = service?.model?.supports_thinking !== false;

  return (
    <div
      ref={page}
      role="region"
      aria-label="模型服务"
      tabIndex={-1}
      className="nx absolute inset-0 z-30 overflow-hidden"
      style={{ outline: "none" }}
    >
      <div
        className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain px-[22px] pt-[var(--nx-top)] pb-[calc(28px+env(safe-area-inset-bottom))]"
      >
        {source.sample && (
          <p className="pointer-events-none absolute inset-x-0 top-[calc(var(--nx-top)-24px)] m-0 text-center text-[12px] leading-none text-[var(--nx-ink-3)]">
            示例数据，不会真的连接
          </p>
        )}
        <header className="flex flex-none flex-col gap-[14px]">
          <button
            type="button"
            aria-label="返回设置"
            onClick={onBack}
            className="nx-glass flex size-[46px] items-center justify-center rounded-full"
          >
            <Back />
          </button>
          <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">模型服务</h1>
        </header>

        {failed && !settings && (
          <Section title="用哪个服务">
            <p className={`${NOTE} px-[10px] pt-[6px]`}>模型服务没读出来。</p>
            <button type="button" onClick={reload} className={TEXT_BUTTON}>
              重试
            </button>
          </Section>
        )}

        {settings && service && (
          <>
            <Section title="用哪个服务">
              <div role="radiogroup" aria-label="用哪个服务" className="flex flex-col">
                {settings.services.map((s) => (
                  <div key={s.id} className="flex items-center">
                    <RadioRow
                      group="model-service"
                      checked={s.id === service.id}
                      title={s.name}
                      detail={
                        <>
                          <span className="truncate">{shortAddress(s.base_url)}</span>
                          <span className="flex-none whitespace-pre">
                            {" · "}
                            {s.key_saved ? (
                              "密钥已保存"
                            ) : (
                              <span className="text-[var(--nx-late)]">还没填密钥</span>
                            )}
                          </span>
                        </>
                      }
                      onChoose={() => change(source.chooseService(s.id))}
                    />
                    <button
                      type="button"
                      aria-label={`编辑 ${s.name}`}
                      onClick={() => setEditing(s.id)}
                      className="mr-[4px] flex size-[44px] flex-none items-center justify-center rounded-full text-[var(--nx-ink-3)]"
                    >
                      <Edit />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setEditing("new")}
                className="mx-[2px] my-[4px] box-border flex h-[48px] items-center justify-center gap-[6px] rounded-[16px] border-[1.5px] border-dashed border-[rgb(20_24_33/0.2)] text-[15px] font-semibold text-[var(--aci)]"
              >
                <Plus />
                添加第三方服务
              </button>
            </Section>

            <ModelSection
              // 换了服务、地址或密钥都要重新读列表
              key={[service.id, service.base_url, service.key_hint, service.key_saved].join()}
              source={source}
              service={service}
              onChoose={(id) => change(source.chooseModel(service.id, id))}
            />

            <Section title="思考强度">
              <SegmentBar
                label="思考强度"
                options={THINKING}
                value={settings.thinking}
                disabled={!thinkable}
                onChange={(level) => change(source.setThinking(level))}
              />
              <p className={`${NOTE} mx-[10px] mt-[6px] mb-[8px]`}>
                {thinkable
                  ? "强度越高，回答越慢，用的额度也越多。"
                  : "这个模型不能调思考强度，换一个模型才能用。"}
              </p>
            </Section>

            <p className={`${NOTE} mx-[12px] mt-[2px]`}>
              密钥只保存在这台设备上，不同步，保存后不会再显示出来。
            </p>
          </>
        )}
      </div>

      {edited?.official && (
        <KeySheet source={source} service={edited} apply={apply} onClose={closeSheet} />
      )}
      {(editing === "new" || (edited && !edited.official)) && (
        <ServiceSheet source={source} service={edited} apply={apply} onClose={closeSheet} />
      )}
    </div>
  );
}

function ModelSection({
  source,
  service,
  onChoose,
}: {
  source: ModelServiceSource;
  service: ModelService;
  onChoose: (modelId: string) => void;
}) {
  const { id, official, base_url, key_saved, model } = service;
  const [list, setList] = useState<ModelList | null>(null);
  const [all, setAll] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reads = !official && key_saved;

  useEffect(() => {
    if (!reads) return;
    let live = true;
    setList(null);
    source.listModels({ service_id: id, base_url, key: null, model: null }).then(
      (result) => live && setList(result),
      () => live && setList({ ok: false, failure: "unknown" }),
    );
    return () => {
      live = false;
    };
  }, [source, reads, id, base_url, attempt]);

  const { shown, total } = visibleModels(
    official ? service.models : list?.ok ? list.models : [],
    model,
    all,
  );
  const empty = shown.length === 0;

  return (
    <Section title="模型">
      <div role="radiogroup" aria-label="模型" className="flex flex-col">
        {shown.map((m) => (
          <RadioRow
            key={m.id}
            group="model"
            checked={m.id === model?.id}
            title={m.name}
            onChoose={() => onChoose(m.id)}
          />
        ))}
      </div>
      {shown.length < total && (
        <button type="button" onClick={() => setAll(true)} className={TEXT_BUTTON}>
          显示全部 {total} 个
        </button>
      )}
      <div aria-live="polite" className="flex flex-col">
        {reads && !list && <p className={`${NOTE} px-[10px] pt-[2px] pb-[8px]`}>正在读取模型列表</p>}
        {reads && list && !list.ok && (
          <>
            <p className={`${NOTE} px-[10px] pt-[2px]`}>
              没读到模型列表：{FAILURE_TEXT[list.failure]}。
              {empty ? "可以点上面的铅笔自己填模型名。" : "先用自己填的这个。"}
            </p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className={TEXT_BUTTON}>
              重新读取
            </button>
          </>
        )}
        {reads && list?.ok && empty && (
          <p className={`${NOTE} px-[10px] pt-[2px] pb-[8px]`}>
            这个服务没有给出模型，可以点上面的铅笔自己填模型名。
          </p>
        )}
        {!official && !key_saved && (
          <p className={`${NOTE} px-[10px] pt-[2px] pb-[8px]`}>填好密钥后才能读取模型列表。</p>
        )}
      </div>
    </Section>
  );
}
