import { useState, type ReactNode } from "react";
import { Cake, Heart, Hourglass, ChevronLeft } from "lucide-react";
import Heatmap from "../../home/Heatmap";
import { addDays } from "../../model/day";
import { buildHeatmap } from "../../model/heatmap";
import { PAGES, type PageKey } from "../../shell/pages";
import { NavIconMotion } from "../NavIconMotion";
import { PageStack } from "../PageStack";
import { PageSwitch } from "../PageSwitch";
import { GlassCard, Glyph, Pill, RoundButton } from "./bits";
import { TaskRows, Week } from "./Enter";

/** 五个实心字形图标，path 与画板一致。 */
const GLYPHS: Record<PageKey, ReactNode> = {
  home: (
    <path
      d="M4.2 10.7 12 4.2l7.8 6.5V18.6a1.6 1.6 0 0 1-1.6 1.6h-3.5v-5.4H9.3v5.4H5.8a1.6 1.6 0 0 1-1.6-1.6z"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  ),
  todo: (
    <path
      fillRule="evenodd"
      d="M7 3.600h10a3.400 3.400 0 0 1 3.400 3.400v10a3.400 3.400 0 0 1-3.400 3.400H7a3.400 3.400 0 0 1-3.400-3.400V7A3.400 3.400 0 0 1 7 3.600zM6.600 12.400l1.500-1.500 2.500 2.500 4.900-5.200 1.500 1.400-6.300 6.800z"
    />
  ),
  calendar: (
    <>
      <rect x="7.1" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <rect x="14.7" y="2.6" width="2.2" height="4.6" rx="1.1" />
      <path
        fillRule="evenodd"
        d="M6.6 4.9h10.8A3.4 3.4 0 0 1 20.8 8.3v9.3a3.4 3.4 0 0 1-3.4 3.4H6.6a3.4 3.4 0 0 1-3.4-3.4V8.3a3.4 3.4 0 0 1 3.4-3.4zM6 10.2a.8.8 0 0 0 0 1.6h12a.8.8 0 0 0 0-1.6z"
      />
    </>
  ),
  stats: (
    <>
      <rect x="3.6" y="12" width="4.6" height="8.6" rx="1.8" />
      <rect x="9.7" y="4.2" width="4.6" height="16.4" rx="1.8" />
      <rect x="15.8" y="8.6" width="4.6" height="12" rx="1.8" />
    </>
  ),
  settings: (
    <path
      fillRule="evenodd"
      d="M10.3 2.9h3.4l.5 2.5 1.7.9 2.4-.9 1.7 2.9-1.9 1.7v2l1.9 1.7-1.7 2.9-2.4-.9-1.7.9-.5 2.5h-3.4l-.5-2.5-1.7-.9-2.4.9-1.7-2.9 1.9-1.7v-2L4 8.3l1.7-2.9 2.4.9 1.7-.9zM12 8.9a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2z"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
  ),
};

const order = PAGES.map(p => p.key);
const heatmap = buildHeatmap({
  days: Array.from({ length: 139 }, (_, i) => ({
    day: addDays("2026-12-26", -i), done_count: (i * i * 39 + i * 7 + 5) % 17 % 9,
  })),
  streak_days: 6,
}, "2026-12-26");
const scroll = "nx-scroll absolute inset-0 flex flex-col gap-[18px] overflow-y-auto overscroll-contain px-[22px] pt-5 pb-[calc(var(--nx-nav-h)+24px)]";
const title = "text-[32px] leading-[46px] font-bold tracking-[-0.3px]";
const dates = [
  ["在一起", "明天", "12/27", Heart, "#C4588F"],
  ["妈妈生日", "5", "12/31", Cake, "#C08424"],
  ["开题答辩", "79", "3/15", Hourglass, "#4C97D8"],
  ["春节", "42", "2/6", Hourglass, "#C08424"],
  ["爸爸生日", "43", "2/7", Cake, "#087F5B"],
  ["奶奶生日", "126", "5/1", Cake, "#C4588F"],
  ["入职", "203", "7/17", Heart, "#5F6875"],
  ["CPA 考试", "245", "8/28", Hourglass, "#6A4FBE"],
] as const;

function Days({ back }: { back: () => void }) {
  return (
    <div className="nx-scroll h-full overflow-y-auto px-[22px] py-5">
      <RoundButton aria-label="返回总览" onClick={back}><ChevronLeft /></RoundButton>
      <h1 className={title + " mt-3"}>全部特殊日</h1>
      <p className="my-3 text-[13px] text-[var(--nx-ink-3)]">从左边缘向右滑，返回总览</p>
      <div className="grid grid-cols-2 gap-[10px]">
        {dates.map(([name, left, date, Icon, color]) => (
          <div key={name} className="nx-glass relative flex h-[132px] flex-col justify-between overflow-hidden rounded-[24px] p-[15px]">
            <Icon aria-hidden size={82} color={color} className="absolute -right-2 -bottom-4 -rotate-12 opacity-[0.13]" />
            <h2 className="flex items-center gap-2 text-sm font-bold"><Icon size={18} color={color} />{name}</h2>
            <div className="text-[13px] font-semibold text-[var(--nx-ink-2)]">
              <b className="nx-num mr-1 text-[32px] font-extrabold text-[var(--nx-ink)]">{left}</b>
              {left === "明天" ? "3 周年" : "天后"}
              <div className="nx-num text-xs text-[var(--nx-ink-3)]">{date}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Home({ push, dialog, setDialog }: { push: () => void; dialog: boolean; setDialog: (open: boolean) => void }) {
  const [count, setCount] = useState(0);
  return (
    <>
      <div className={scroll} {...(dialog ? { inert: "" } : {})}>
        <header className="text-[15px] font-semibold text-[var(--nx-ink-2)]">
          12月26日 · 星期六
          <h1 className="nx-num my-1.5 text-[66px] leading-none font-bold tracking-[-2.5px] text-[var(--nx-ink)]">19:24</h1>
          切换页面后，计数和滚动位置都会保留
        </header>
        <Heatmap model={heatmap} />
        <button type="button" onClick={push} aria-label="全部特殊日"
          className="nx-glass flex shrink-0 items-center gap-2 rounded-[22px] p-4 text-[15px] font-bold">
          <Heart color="#C4588F" fill="#C4588F" size={18} /> 明天 · 在一起 3 周年
          <span className="ml-auto text-sm text-[var(--aci)]">全部特殊日 ›</span>
        </button>
        <GlassCard>
          <header className="mb-2.5 flex items-center justify-between px-2 pt-1">
            <h2 className="text-[19px] font-bold">今天</h2>
            <Pill onClick={() => setCount(n => n + 1)}>计数 {count} <Glyph name="plus" size={15} /></Pill>
            <Pill active onClick={() => setDialog(true)}>打开弹窗</Pill>
          </header>
          <TaskRows ids={[0, 2, 1, 7, 4, 5, 8, 6]} />
        </GlassCard>
      </div>
      {dialog && (
        <div role="dialog" aria-modal="true" aria-label="总览弹窗"
          className="nx-scrim absolute inset-0 z-40 grid place-items-center p-8"
          onClick={() => setDialog(false)}>
          <div className="nx-soft-glass w-full rounded-[28px] p-6 text-center" onClick={e => e.stopPropagation()}>
            <h2 className="text-xl font-bold">总览弹窗</h2>
            <p className="mt-2 mb-5 text-sm text-[var(--nx-ink-2)]">遮罩盖住了下方的导航栏</p>
            <Pill active className="w-full justify-center" onClick={() => setDialog(false)}>关闭</Pill>
          </div>
        </div>
      )}
    </>
  );
}

function OtherPage({ page }: { page: Exclude<PageKey, "home"> }) {
  const [tag, setTag] = useState(0);
  const [query, setQuery] = useState("");
  return (
    <div className={scroll}>
      <h1 className={title}>{page === "calendar" ? "2026/12" : PAGES.find(p => p.key === page)?.label}</h1>
      {page === "calendar" && <Week />}
      {page === "todo" && (
        <>
          <div className="flex gap-2">
            {["全部", "学习", "工作", "生活"].map((name, i) => (
              <Pill key={name} active={tag === i} onClick={() => setTag(i)}>{name}</Pill>
            ))}
          </div>
          <GlassCard>
            <TaskRows day={26} key={tag} ids={[[0, 1, 2, 3, 4, 6, 8], [0, 2, 3, 8], [1], [4, 6]][tag]} />
          </GlassCard>
        </>
      )}
      {page === "stats" && (
        <>
          <h2 className="font-bold text-[var(--aci)]">本周 · 12/21–27</h2>
          <GlassCard className="grid grid-cols-3 text-center text-sm text-[var(--nx-ink-3)]">
            {["完成", "按时", "剩余"].map((label, i) => (
              <div key={label} className="py-1">{label}
                <div className="nx-num text-[30px] font-extrabold text-[var(--nx-ink)]">{["24 件", "88%", "7 件"][i]}</div>
              </div>
            ))}
          </GlassCard>
          <GlassCard>
            <h2 className="p-2 text-[17px] font-bold">每天完成</h2>
            <svg viewBox="0 0 320 144" className="w-full" aria-label="周一到周六分别完成 5、3、4、6、2、4 件">
              <defs><linearGradient id="mo-stats-area" x2="0" y2="1">
                <stop stopColor="var(--ac)" stopOpacity=".25" /><stop offset="1" stopColor="var(--ac)" stopOpacity="0" />
              </linearGradient></defs>
              {[16, 50, 84, 118].map(y => <path key={y} d={"M12 " + y + "h296"} stroke="var(--nx-line)" />)}
              <path d="M16 33 C34 54 44 67 64 67 S96 58 112 50 S146 16 160 16 S194 84 208 84 S242 61 256 50 V118 H16Z" fill="url(#mo-stats-area)" />
              <path d="M16 33 C34 54 44 67 64 67 S96 58 112 50 S146 16 160 16 S194 84 208 84 S242 61 256 50" fill="none" stroke="var(--ac)" strokeWidth={2} />
              {Array.from("一二三四五六日", (d, i) => <text key={d} x={10 + i * 48} y="137" fontSize="12" fill="var(--nx-ink-3)">{d}</text>)}
            </svg>
          </GlassCard>
          <Heatmap model={heatmap} />
        </>
      )}
      {page === "settings" && (
        <>
          <input className="nx-glass h-[46px] rounded-full px-5" type="search" placeholder="搜索设置"
            aria-label="搜索设置" value={query} onChange={e => setQuery(e.target.value)} />
          {[["同步", "状态", "已连接", "上次同步", "2 分钟前"], ["外观", "主题色", "青玉", "明暗", "浅色"],
            ["助手", "长按小球说话", "开启", "动手前让我确认", "始终开启"]]
            .filter(row => row.join("").includes(query)).map(([name, a, b, c, d]) => (
              <GlassCard key={name}>
                <h2 className="p-2 text-sm font-semibold text-[var(--nx-ink-3)]">{name}</h2>
                {[[a, b], [c, d]].map(([k, v]) => <div key={k} className="flex h-[52px] items-center justify-between px-2">
                  {k}<span className="text-sm text-[var(--aci)]">{v}</span>
                </div>)}
              </GlassCard>
            ))}
        </>
      )}
    </div>
  );
}

export default function Pages() {
  const [page, setPage] = useState<PageKey>("home");
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const back = () => setOpen(false);
  return (
    <PageStack open={open} onBack={back} className="nx" base={
      <>
        <PageSwitch page={page} order={order} keepAlive={["home"]} render={key => key === "home"
          ? <Home push={() => setOpen(true)} dialog={dialog} setDialog={setDialog} />
          : <OtherPage page={key} />} />
        <nav aria-label="主导航" {...(dialog ? { inert: "" } : {})}
          className="absolute inset-x-0 bottom-0 flex h-[var(--nx-nav-h)] items-start border-t border-white/95 bg-white/[0.76] px-[14px] pt-2 shadow-[0_-10px_30px_rgb(24_39_75/0.08)] backdrop-blur-[24px] backdrop-saturate-[1.6]">
          {PAGES.map(({ key, label }) => (
            <button key={key} type="button" aria-label={label} aria-current={page === key ? "page" : undefined}
              onClick={() => setPage(key)} className="flex h-[58px] flex-1 items-center justify-center rounded-2xl"
              style={{ color: page === key ? "var(--ac)" : "var(--nx-idle)" }}>
              <NavIconMotion active={page === key}>
                <svg aria-hidden width="28" height="28" viewBox="0 0 24 24" fill="currentColor">{GLYPHS[key]}</svg>
              </NavIconMotion>
            </button>
          ))}
        </nav>
      </>
    }>
      <Days back={back} />
    </PageStack>
  );
}
