import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Collapse, DURATION, FlipList, PinHeader, PinPart, Presence, SwapView } from "../../motion";
import { showNotice } from "../../shell/Notice";
import { PIN_BLEED, ROUND_SCALE, ROW_LIFT } from "../../shell/PinTitle";
import { Dialog } from "../Dialog";
import { RadioRow, Section, SegmentBar } from "./choices";
import { Back, Edit, Plus } from "./icons";
import KeySheet from "./KeySheet";
import {
  THINKING,
  currentService,
  serviceHost,
  shortAddress,
  thinkingOptions,
  visibleModels,
} from "./logic";
import ServiceSheet from "./ServiceSheet";
import type { ModelService, ModelServiceSource, ModelSettings, ThinkingLevel } from "./types";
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
  const [{ editing, openModel, session }, setSheet] = useState<{
    editing: string | null;
    openModel: string | null;
    session: number;
  }>({ editing: null, openModel: null, session: 0 });
  const [consenting, setConsenting] = useState<string | null>(null);
  const openSheet = (id: string, model: string | null = null) => {
    setSheet((prev) => ({ editing: id, openModel: model, session: prev.session + 1 }));
  };
  const closeSheet = useCallback(() => {
    // 上次保存的回调晚到时，不关掉刚打开的表单。
    setSheet((prev) => prev.session === session ? { editing: null, openModel: null, session } : prev);
  }, [session]);
  const closeConsent = useCallback(() => setConsenting(null), []);
  useLayoutEffect(() => page.current?.focus({ preventScroll: true }), []);

  const change = (request: Promise<ModelSettings>) => {
    apply(request).catch(() => showNotice("没有改成功，再试一次"));
  };

  const service = settings && currentService(settings);
  const edited = settings?.services.find((s) => s.id === editing) ?? null;
  const asked = settings?.services.find((s) => s.id === consenting);

  // 第三方的模型第一次成为当前模型时，检查一次能不能调用工具。没检查成就算了，下次打开再试
  const checked = useRef(new Set<string>());
  const unchecked =
    service && !service.official && service.key_saved && service.model?.tools_ok === null
      ? service.model.id
      : null;
  const serviceId = service?.id;
  useEffect(() => {
    if (editing !== null) return checked.current.clear();
    if (!serviceId || !unchecked) return;
    const key = JSON.stringify([serviceId, unchecked]);
    if (checked.current.has(key)) return;
    checked.current.add(key);
    // 检查要好一会儿，期间可能又改了别的，所以做完再读一次最新的
    source
      .checkModel(serviceId, unchecked)
      .then(() => apply(source.load()))
      .catch(() => {});
  }, [apply, editing, serviceId, source, unchecked]);

  const choose = (s: ModelService) => {
    if (s.notice_accepted) change(source.chooseService(s.id, false));
    else setConsenting(s.id);
  };

  return (
    <div
      ref={page}
      role="region"
      aria-label="模型服务"
      tabIndex={-1}
      className="nx absolute inset-0 overflow-hidden"
      style={{ outline: "none" }}
    >
      <div
        data-keyboard-scroll
        className="nx-scroll absolute inset-0 box-border flex flex-col gap-[18px] overflow-y-auto overscroll-contain scroll-pt-[calc(var(--nx-top)+48px)] px-[22px] pb-[calc(28px+env(safe-area-inset-bottom))]"
      >
        {source.sample && (
          <p className="pointer-events-none absolute inset-x-0 top-[calc(var(--nx-top)-24px)] m-0 text-center text-[12px] leading-none text-[var(--nx-ink-3)]">
            示例数据，不会真的连接
          </p>
        )}
        <PinHeader className={`${PIN_BLEED} items-start gap-[14px]`}>
          <PinPart to={{ y: ROW_LIFT, scale: ROUND_SCALE }}>
            <button
              type="button"
              data-press="icon"
              aria-label="返回设置"
              onClick={onBack}
              className="nx-glass flex size-[46px] items-center justify-center rounded-full"
            >
              <Back />
            </button>
          </PinPart>
          <PinPart swap="out" range={[0, 0.5]} to={{ y: -32, opacity: 0 }}>
            <h1 className="m-0 text-[32px] leading-[1.1] font-bold tracking-[-0.3px]">模型服务</h1>
          </PinPart>
          <PinPart
            swap="in"
            range={[0.5, 1]}
            from={{ y: 8, opacity: 0 }}
            className="absolute inset-x-[82px] top-[calc(var(--nx-top)-4px)] flex h-[40px] items-center justify-center text-[17px] font-bold"
            style={{ pointerEvents: "none" }}
          >
            模型服务
          </PinPart>
        </PinHeader>

        <Section title="用哪个服务" open={failed && !settings}>
          <p className={`${NOTE} px-[10px] pt-[6px]`}>模型服务没读出来。</p>
          <button type="button" onClick={reload} className={TEXT_BUTTON}>
            重试
          </button>
        </Section>

        {settings && service && (
          <>
            <Section title="用哪个服务">
              <FlipList role="radiogroup" aria-label="用哪个服务">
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
                            {!s.key_saved ? (
                              <span className="text-[var(--nx-late)]">还没填密钥</span>
                            ) : s.official ? (
                              "密钥已保存"
                            ) : (
                              `${s.models.length} 个模型`
                            )}
                          </span>
                        </>
                      }
                      onChoose={() => choose(s)}
                    />
                    <button
                      type="button"
                      data-press="icon"
                      aria-label={`编辑 ${s.name}`}
                      onClick={() => openSheet(s.id)}
                      className="mr-[4px] flex size-[44px] flex-none items-center justify-center rounded-full text-[var(--nx-ink-3)]"
                    >
                      <Edit />
                    </button>
                  </div>
                ))}
              </FlipList>
              <Collapse open={!service.notice_accepted} innerClassName="flex flex-col px-[10px] pt-[4px]">
                <p className={NOTE}>
                  地址换过了，还没同意把对话发给「{service.name}」，助手暂时不能用它。
                </p>
                <button
                  type="button"
                  onClick={() => setConsenting(service.id)}
                  className={`${TEXT_BUTTON} -ml-[10px]`}
                >
                  查看并同意
                </button>
              </Collapse>
              <button
                type="button"
                data-press="card"
                onClick={() => openSheet("new")}
                className="mx-[2px] my-[4px] box-border flex h-[48px] items-center justify-center gap-[6px] rounded-[16px] border-[1.5px] border-dashed border-[rgb(20_24_33/0.2)] text-[15px] font-semibold text-[var(--aci)]"
              >
                <Plus />
                添加第三方服务
              </button>
            </Section>

            <ModelSection
              key={service.id}
              service={service}
              onChoose={(id) => change(source.chooseModel(service.id, id))}
            />
            <ThinkingSection
              service={service}
              value={settings.thinking}
              onChange={(level) => change(source.setThinking(level))}
              onSetLevels={() => openSheet(service.id, service.model?.id)}
            />

            <p className={`${NOTE} mx-[12px] mt-[2px]`}>
              {source.sample
                ? "这是示例，密钥不会真的保存，只留下遮挡后的样子，退出应用就清空。"
                : "密钥只保存在这台设备上，不同步，保存后不会再完整显示。"}
            </p>
          </>
        )}
      </div>

      <KeySheet
        open={!!edited?.official}
        session={session}
        source={source}
        service={edited}
        apply={apply}
        onClose={closeSheet}
      />
      <ServiceSheet
        open={editing === "new" || (!!edited && !edited.official)}
        session={session}
        source={source}
        settings={settings}
        service={edited}
        openModel={openModel}
        apply={apply}
        onClose={closeSheet}
      />
      <ConsentDialog
        service={asked}
        onClose={closeConsent}
        onAccept={() => {
          if (asked) change(source.chooseService(asked.id, true));
          closeConsent();
        }}
      />
    </div>
  );
}

function ModelSection({
  service,
  onChoose,
}: {
  service: ModelService;
  onChoose: (modelId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const { shown, total } = visibleModels(service.models, service.model, all);

  return (
    <Section title="模型">
      <Collapse open={total === 0}>
        <p className={`${NOTE} px-[10px] pt-[2px] pb-[8px]`}>
          还没有模型，点上面的铅笔去获取或添加。
        </p>
      </Collapse>
      <FlipList role="radiogroup" aria-label="模型" moveDelay={DURATION.instant}>
        {shown.map((m) => (
          <RadioRow
            key={m.id}
            group="model"
            checked={m.id === service.model?.id}
            title={m.name}
            onChoose={() => onChoose(m.id)}
          />
        ))}
      </FlipList>
      <Collapse open={service.model?.tools_ok === false}>
        <p className={`${NOTE} mx-[10px] mt-[2px] mb-[8px] [overflow-wrap:anywhere]`}>
          {service.model?.name} 能连上，但可能出不了待办卡片。
        </p>
      </Collapse>
      <Presence
        as="button"
        open={shown.length < total}
        type="button"
        onClick={() => setAll(true)}
        className={TEXT_BUTTON}
      >
        显示全部 {total} 个
      </Presence>
    </Section>
  );
}

function ThinkingSection({
  service,
  value,
  onChange,
  onSetLevels,
}: {
  service: ModelService;
  value: ThinkingLevel;
  onChange: (level: ThinkingLevel) => void;
  /** 去面板里给这个模型设档位 */
  onSetLevels: () => void;
}) {
  const { model, official } = service;
  const levels = model ? model.thinking_levels : null;
  const options = levels ? thinkingOptions(levels) : [];
  const usable = options.length > 0;
  let note = "先选一个模型。";
  if (model && levels === null) note = `还不知道 ${model.name} 支持哪几档，先不发送强度。`;
  else if (model && !usable) note = "这个模型不能调思考强度，换一个模型才能用。";
  else if (model && options.length === THINKING.length) note = "强度越高，回答越慢，用的额度也越多。";
  else if (model && options.length === 2) note = `${model.name} 支持两档。`;
  else if (model) note = `${model.name} 只支持这一档。`;

  return (
    <Section title="思考强度">
      <SegmentBar
        label="思考强度"
        options={usable ? options : THINKING}
        value={value}
        disabled={!usable}
        onChange={onChange}
      />
      <SwapView swapKey={note} axis="y" direction={0} className="flex-col" style={{ display: "flex" }}>
        <p className={`${NOTE} mx-[10px] mt-[6px] mb-[8px] [overflow-wrap:anywhere]`}>{note}</p>
        {model && levels === null && !official && (
          <button type="button" onClick={onSetLevels} className={`${TEXT_BUTTON} -mt-[10px]`}>
            自己设它支持的档位
          </button>
        )}
      </SwapView>
    </Section>
  );
}

/** 第一次启用某个第三方服务前，说明对话会发给谁。 */
function ConsentDialog({
  service,
  onAccept,
  onClose,
}: {
  service: ModelService | undefined;
  onAccept: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!service} title={service ? `启用「${service.name}」` : ""} onClose={onClose}>
      <p className="mx-[10px] mt-[6px] mb-[16px] text-[15px] leading-[1.6] text-[var(--nx-ink-2)] [overflow-wrap:anywhere]">
        启用后，你对助手说的话，还有近期待办的标题和日期，都会发到{" "}
        <b className="nx-num font-semibold text-[var(--nx-ink)]">{service && serviceHost(service)}</b>
        。对方怎么保存和使用这些内容，AIOlist 管不到。
      </p>
      <div className="flex gap-[10px]">
        <button
          type="button"
          onClick={onClose}
          className="h-[48px] flex-1 rounded-[24px] bg-white text-[16px] font-semibold"
        >
          取消
        </button>
        <button
          type="button"
          onClick={onAccept}
          className="nx-btn-primary h-[48px] flex-1 rounded-[24px] text-[16px] font-semibold"
        >
          同意并启用
        </button>
      </div>
    </Dialog>
  );
}
