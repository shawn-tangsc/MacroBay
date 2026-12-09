import { moduleSignalPolicy } from '../../../contracts/moduleSignal'

// 徽记色的唯一一处定义：这张表的 colorToken 全部落在这个文件里，组件里零色值。
import './analysisPosterBadges.css'
import { triggerOriginOf, type TriggerOriginCategory } from '../../../contracts/analysisTriggerOrigin'
// 播报的 🐂 只有一处定义（播报那条线自己的常量）；这里只借它的值，不另写一枚字面量。
import { calendarBroadcastBadge } from '../../../service/intelligence/macro-calendar/calendarEventReminderCopy'
import type { ModuleSignalModuleId } from '../../../contracts/moduleSignal'

/**
 * 时间轴的徽记：**一条来源一枚生肖**（用户 2026-11-30 定，对应关系即契约，加模块才动）。
 *
 * 键与导读路由同一套闭集：九个模块 id（`moduleSignalPolicy.modules`）＋ 三种非模块触发
 * （定时盘口 / 读者重跑 / 来源未知）。时间轴、结论卡、详情三处取的是**同一张表**，
 * 所以「同一模块三处同形同色」不是靠自觉，而是靠这里只有一份。
 *
 * 三条形态约定（界面设计 2026-11-30 出稿，用户点头）：
 * 1. **形状分三档**：模块触发＝圆形，非模块触发（盘口 / 读者重跑）＝方形，来源未知＝虚线圈。
 *    虚线本身就表达「判不出来」，不是「没有」。
 * 2. **生肖用系统 emoji**，不手绘剪影：15px 下 emoji 认得出，手绘十二只风格必然花。
 *    跨平台画风不同（Apple Color Emoji / Segoe UI Emoji），但框与位置不变。
 * 3. **徽记不是唯一标识**：模块名永远在徽记右边。
 *
 * 两只源可以共用一枚头像（用户 2026-12-05：ETF 并入资金面、费率并入永续持仓、美债并入宏观发布），
 * 但**颜色 token 各自一枚**——「一档一色」不变，两条线靠颜色与名字分开。
 * 空出来的亥猪／午马／巳蛇谁也不许用：它们已经许给「看行情做交易／复盘／审稿发帖」三档，
 * 但那三档**还没有生产者**——表里挂上去就是死键，等角色真跑起来再挂。
 */

/**
 * 日历刷新的触发键：**精确匹配**，不是前缀。
 *
 * 它确实由日历刷新引起，但那条路径的运行行没有模块归属（`module_id` 为 null），所以徽记在这里
 * 按这一个键补回 macro-calendar 那枚；`calendar.publish.confirmed` 这类历史条目键不在其中。
 */
const CALENDAR_REFRESH_TRIGGER_KEY = 'calendar.refresh'

/**
 * 日报那一行的**精确键**（不是前缀）：日报不是分析运行，没有模块、没有组，靠这一个键认出它。
 * 与 `calendar.refresh` 同一条规矩——精确键，不猜。新增一类来源时才加一条。
 */
export const DAILY_BRIEFING_TRIGGER_KEY = 'briefing.entry'

export type AnalysisPosterBadgeShape = 'circle' | 'square' | 'dashed'

export type AnalysisPosterBadge = Readonly<{
  shape: AnalysisPosterBadgeShape
  /** 生肖 emoji：系统字体渲染，跨平台字形不同，语义不变。 */
  emoji: string
  /** 颜色 token 名（不是色值）：组件里零十六进制，深浅两套由 CSS 一处定义。 */
  colorToken: string
}>

/** 五种非模块触发：其中盘口/日报/日历播报各有头像，读者重跑与来源未知**不配生肖**。 */
export const analysisPosterNonModuleKeys = Object.freeze(['scheduledOpen', 'readerRerun', 'unknown', 'dailyBriefing', 'calendarBroadcast'] as const)
export type AnalysisPosterNonModuleKey = (typeof analysisPosterNonModuleKeys)[number]

export const analysisPosterModuleBadges = Object.freeze({
  'market-state': { shape: 'circle', emoji: '🐭', colorToken: '--mi-badge-market-state' },
  'news-sentiment': { shape: 'circle', emoji: '🐵', colorToken: '--mi-badge-news-sentiment' },
  // 2026-12-10：日历发布解读的署名从辰龙移交丑牛，头像跟着作者走（与推送署名同一只）。
  'macro-calendar': { shape: 'circle', emoji: '🐂', colorToken: '--mi-badge-macro-calendar' },
  // 市场资金流并入资金面（未羊，用户 2026-12-05「兔要合并给羊」）：头像共用，颜色仍自己一枚。
  'etf-flows': { shape: 'circle', emoji: '🐐', colorToken: '--mi-badge-etf-flows' },
  'open-interest': { shape: 'circle', emoji: '🐶', colorToken: '--mi-badge-open-interest' },
  capital: { shape: 'circle', emoji: '🐐', colorToken: '--mi-badge-capital' },
  // 资金费率并入永续持仓（戌狗，用户 2026-12-05「资金费率不是已经给狗了吗」）：头像共用，颜色自己一枚。
  'funding-rate': { shape: 'circle', emoji: '🐶', colorToken: '--mi-badge-funding-rate' },
  'fear-greed': { shape: 'circle', emoji: '🐯', colorToken: '--mi-badge-fear-greed' },
  // 美债利率并入宏观发布：徽记跟 macro-calendar 走（用户 2026-12-03），不再单独一枚。
  // 徽记图形与美债并入宏观发布（辰龙），颜色仍是它自己那一枚：同一枚色被两档共用会破坏「一档一色」。
  'ust-rates': { shape: 'circle', emoji: '🐉', colorToken: '--mi-badge-ust-rates' }
} as const satisfies Record<(typeof moduleSignalPolicy.modules)[number], AnalysisPosterBadge>)

export const analysisPosterNonModuleBadges = Object.freeze({
  // 盘口与读者重跑是「人/时钟」叫的，不是模块自己判出来的：方框区分。
  // 鸡报晓＝报时（用户 2026-12-05）：正对「三个开盘准点出分析」。马空出来留给速度类模块；
  // 方框不变——**方框表达「时钟/人叫的」，头像表达「哪一档」**，两者互不绑定。
  scheduledOpen: { shape: 'square', emoji: '🐔', colorToken: '--mi-badge-session' },
  // 读者重跑**不占生肖**（用户 2026-12-05「鸡也不算职位，重跑还是跑的对应生肖的」）：
  // 头像跟被重跑的那一条走（模块有归属时是那枚模块生肖）；解析不出就不配生肖，只留方框与名字。
  // 方框表达「人是这么叫起来的」，名字（分类名）表达「读者重跑」——都还在，不需要一枚鸟。
  readerRerun: { shape: 'square', emoji: '', colorToken: '--mi-badge-manual' },
  // 判不出来源：虚线圈 + 牛（牛不能挨着会出方向的结论）。
  // 未知来源不配生肖（用户 2026-12-03 22:49）：虚线圈表达「判不出来源」，不给头像。
  unknown: { shape: 'dashed', emoji: '', colorToken: '--mi-badge-unknown' },
  // 日报条目在这条轴上；头像**卯兔**（用户 2026-12-05：卯时出报，猪改去看行情做交易）。
  // 它不是模块，按非模块触发那一档登记；颜色仍自己一枚。
  dailyBriefing: { shape: 'square', emoji: '🐰', colorToken: '--mi-badge-daily' },
  // 日历播报（用户 2026-12-04：丑牛播报也要在殿上看到）；不是运行、不是模块，同样方框。
  calendarBroadcast: { shape: 'square', emoji: calendarBroadcastBadge.emoji, colorToken: '--mi-badge-calendar-broadcast' }
} as const satisfies Record<AnalysisPosterNonModuleKey, AnalysisPosterBadge>)

export type AnalysisPosterBadgeKey = keyof typeof analysisPosterModuleBadges | AnalysisPosterNonModuleKey

/**
 * 一次运行该用哪枚徽记：先按模块 id 取，再按非模块触发方式取，都不认就是「来源未知」。
 *
 * 认不出的**不猜**：猜出来的徽记会让读者以为这条结论来自某个它其实没看的东西——与触发来源
 * 那一行的规矩同一条。
 */
/**
 * 这次运行用的是**哪一枚**徽记（十二枚闭集里的键）。
 *
 * 三处（时间轴行、详情、卡片）要在这枚徽记后面写干支名，名字必须从同一个键取——
 * 各写一份判断，某天就会「时间轴是子鼠、详情是牛」。
 */
export function analysisPosterBadgeKeyFor(input: Readonly<{ moduleId?: string; category?: string }>): AnalysisPosterBadgeKey {
  if (input.moduleId !== undefined && Object.hasOwn(analysisPosterModuleBadges, input.moduleId)) {
    return input.moduleId as AnalysisPosterBadgeKey
  }
  if (input.category !== undefined && Object.hasOwn(analysisPosterNonModuleBadges, input.category)) {
    return input.category as AnalysisPosterBadgeKey
  }
  return 'unknown'
}

export function analysisPosterBadgeFor(input: Readonly<{ moduleId?: string; category?: string }>): AnalysisPosterBadge {
  if (input.moduleId !== undefined) {
    const byModule = (analysisPosterModuleBadges as Readonly<Record<string, AnalysisPosterBadge | undefined>>)[input.moduleId]
    if (byModule !== undefined) return byModule
  }
  if (input.category !== undefined) {
    const byCategory = (analysisPosterNonModuleBadges as Readonly<Record<string, AnalysisPosterBadge | undefined>>)[input.category]
    if (byCategory !== undefined) return byCategory
  }
  return analysisPosterNonModuleBadges.unknown
}
/** 一次运行该用哪枚徽记，连同它的分类名（分类名决定「昵称」那一列写什么）。 */
export type AnalysisPosterBadgeForRun = Readonly<{
  badge: AnalysisPosterBadge
  category: TriggerOriginCategory
  /** 十二枚闭集里的键：干支名按它取（三处同一份）。 */
  key: AnalysisPosterBadgeKey
}>

/**
 * 时间轴 / 结论卡 / 详情**唯一**的取徽记入口。
 *
 * 输入是**运行行自己的两个事实**（服务端投影带出来），不是从触发键里解析出来的模块：
 *
 * - `moduleId` 有值 → 那枚模块生肖；
 * - `moduleId === null` → 新行但没有模块归属：只按**精确键族**判 `schedule.*` / `manual.*`，
 *   判不出就是「来源未知」的牛（日历刷新这类没有模块归属的运行也在这里，不替它借一个模块）；
 * - `moduleId` 缺席 → 上一版写下的行，确实不知道，牛。
 *
 * 只有 `triggerKey` 能判出非模块触发的那两档；`signal.*` 里的模块段**不再**被读取——那是渲染层
 * 解析触发键，R44 起由运行行负责。
 *
 * 一个事实都没有（既没带模块也没带触发键）时返回 `undefined`：**「这条记录没带」不是「认不出」**，
 * 没带就不贴徽记，不拿牛去顶替，否则读者会以为判过了、判不出。
 */
export function analysisPosterBadgeForRun(input: Readonly<{ moduleId?: string | null; triggerKey?: string }>): AnalysisPosterBadgeForRun | undefined {
  const { moduleId, triggerKey } = input
  if (moduleId === undefined && triggerKey === undefined) return undefined
  // 分类只看运行行的 `moduleId`（契约里那一处判据），不看键里的模块段。
  const category = triggerOriginOf({
    triggerKey,
    moduleId: (moduleId ?? null) as ModuleSignalModuleId | null
  })?.category ?? 'unknown'
  /**
   * 「没有模块归属」两种写法都算：显式 `null`（新投影）与缺席 `undefined`（没有这一列的旧行／
   * 殿上拼出来的行，例如日历播报 `broadcastEntryOf` 只带 triggerKey）。
   *
   * 2026-12-06 真机：丑牛播报行是**虚线空圈**——它的 triggerKey 明明是 `broadcast.entry`、
   * 分类也认得出，就因为 `moduleId` 是 `undefined` 而不是 `null`，掉进了 unknown 那支；
   * 名字却仍按 key 取到了「丑牛 · 日历播报」，于是出现「名字是丑牛、脸是虚线圈」的自相矛盾。
   */
  const hasNoModule = moduleId === null || moduleId === undefined
  const badge = typeof moduleId === 'string' && moduleId.length > 0
    ? analysisPosterBadgeFor({ moduleId })
    // 日历刷新是**这一个键**（不是 `calendar.*` 前缀，那是删掉的猜测）：它确实由日历刷新引起，
    // 但那条路径的运行行没有模块归属，所以在这里按精确键补回 🐉——旁边那列本来就是「宏观发布」。
    : hasNoModule && triggerKey === CALENDAR_REFRESH_TRIGGER_KEY
      ? analysisPosterModuleBadges['macro-calendar']
      // 非模块族（日报、日历播报、盘口、读者重跑）：键族识别在 `triggerOriginOf` 一处，
      // 这里只按它给出的分类查表——分类名与这张表的键同名是登记时保证的，不加别的判断。
      : hasNoModule && Object.hasOwn(analysisPosterNonModuleBadges, category) && category !== 'unknown'
        ? analysisPosterBadgeFor({ category })
      : analysisPosterNonModuleBadges.unknown
  return { badge, category, key: analysisPosterBadgeKeyFor({ moduleId: typeof moduleId === 'string' && moduleId.length > 0 ? moduleId : undefined, category: hasNoModule && triggerKey === CALENDAR_REFRESH_TRIGGER_KEY ? 'macro-calendar' : category }) }
}

/**
 * 徽记右边的名字：**干支名 · 来源名**（「子鼠 · 市场状态」）。
 *
 * 用户 2026-12-02：「已经有了十二生肖的头像，请你加上生肖的名字」。三处（时间轴行、详情、
 * 卡片）都读这一处，名字与徽记同源——各写一份判断，某天就会出现「时间轴是子鼠、详情是牛」。
 *
 * `resolve` 传渲染层的文案读取器（`useProductTextKey` 的返回值），键名两段都在这里拼，
 * 组件里零字面量。
 */
export function analysisPosterBadgeNameOf(
  badge: AnalysisPosterBadgeForRun | undefined,
  resolve: (key: string) => string
): string | undefined {
  if (badge === undefined) return undefined
  const prefix = 'pages.intelligence.portal.analysisWorkspace.triggerOrigin'
  const zodiac = resolve(`${prefix}.zodiac.${badge.key}`)
  const category = resolve(`${prefix}.category.${badge.category}`)
  // 不配生肖的档（读者重跑、来源未知）只说分类名：没有头像还留一个「 · 」在句首是排版噪声。
  return zodiac === '' ? category : `${zodiac}${resolve(`${prefix}.separator`)}${category}`
}
