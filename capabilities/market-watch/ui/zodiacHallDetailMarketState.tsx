import { useState, type ReactElement } from 'react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { helpTrigger } from '@platform/ui/components/popover'
import { StatusPill, type StatusPillTone } from '@platform/ui/components/status-pill'

import type { MarketStateDetail, MarketStateLeg } from '../store/marketStateDetailFacts'
import { MARKET_STATE_STEP_IDS, type MarketStateStepId } from '../store/marketStateStepNames'
import { levelText, percentInText, percentShort, percentSigned } from './marketStateDetailPercent'
import './zodiacHallDetailMarketState.css'

/** 详情读模型里这一块真正用到的字段：不 import 产品，`WorkLogDetail`（含扩展字段）结构上满足。 */
type MarketStateWorkLogDetail = Readonly<{
  marketStateDetail?: MarketStateDetail
  analysisBody?: Readonly<{ paragraphs: readonly string[] }>
  items: readonly Readonly<{ titleParams?: Readonly<Record<string, unknown>> }>[]
}>

/**
 * 殿详情「子鼠 · 市场状态」那一单（2026-12-12 原型，2026-12-15 升级为盘中详情页）。
 *
 * 顺序照原型逐块：**方向牌 → 报道四段 → 这次为什么跑 → 这次的读数（含缺口）**。
 * 判断记录那一块盘中不写台账，所以不画；八步痕迹要等逐问留痕能读（见报告）。
 *
 * 五条边界（用户与产品经理一起定的，别在这里加花）：
 * 1. **空的块不画**：任一块读不到就整块不出现——不写「暂无」「未抓到」；
 * 2. **正文原样**：段落来自 `detail.analysisBody`，不改写、不截断，只把百分数收到两位（展示用）；
 * 3. **不加可见元素**：没有小字说明、图标行、分隔标题；
 * 4. **方向牌**：偏多绿、偏空红（只取平台语义 token，且整块只在 --surface 上）；震荡中性实线、
 *    暂不判断中性虚线；颜色是第二信号，词一定写出来；
 * 5. **读数写「这次没读到」**：缺的腿单独一句，不写 0、不拿别的窗口凑；每条读数带自己的时刻。
 */
const KEYS = {
  trigger: 'pages.intelligence.portal.dashboard.workLog.hall.detailTrigger',
  subject: 'pages.intelligence.portal.dashboard.workLog.hall.detailSubject',
  invalidation: 'pages.intelligence.portal.dashboard.workLog.hall.detailInvalidation',
  reads: 'pages.intelligence.portal.dashboard.workLog.hall.detailReads',
  readsWindow: 'pages.intelligence.portal.dashboard.workLog.hall.detailReadsWindow24h',
  missing: 'pages.intelligence.portal.dashboard.workLog.hall.detailReadsMissing',
  indexProxy: 'pages.intelligence.portal.dashboard.workLog.hall.legIndexProxy',
  judgedUndecided: 'pages.intelligence.portal.dashboard.workLog.hall.detailJudgedUndecided',
  trace: 'pages.intelligence.portal.dashboard.workLog.hall.detailTrace',
  traceMeta: 'pages.intelligence.portal.dashboard.workLog.hall.detailTraceMeta',
  step: {
    move: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepMove',
    nature: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepNature',
    sync: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepSync',
    watch: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepWatch',
    direction: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepDirection',
    conclusion: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepConclusion',
    action: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepAction',
    report: 'pages.intelligence.portal.dashboard.workLog.hall.detailStepReport'
  } as Record<MarketStateStepId, string>,
  triggerLow: 'pages.intelligence.portal.dashboard.workLog.hall.triggerRangeBreakLow',
  triggerHigh: 'pages.intelligence.portal.dashboard.workLog.hall.triggerRangeBreakHigh',
  direction: {
    bullish: 'pages.intelligence.portal.dashboard.workLog.hall.direction.bullish',
    bearish: 'pages.intelligence.portal.dashboard.workLog.hall.direction.bearish',
    range: 'pages.intelligence.portal.dashboard.workLog.hall.direction.range',
    undecided: 'pages.intelligence.portal.dashboard.workLog.hall.direction.undecided',
    mixed: 'pages.intelligence.portal.dashboard.workLog.hall.direction.mixed'
  },
  leg: {
    btc: 'pages.intelligence.portal.dashboard.workLog.hall.legBitcoin',
    eth: 'pages.intelligence.portal.dashboard.workLog.hall.legEthereum',
    index: 'pages.intelligence.portal.dashboard.workLog.hall.legNasdaq',
    dollar: 'pages.intelligence.portal.dashboard.workLog.hall.legDollar',
    gold: 'pages.intelligence.portal.dashboard.workLog.hall.legGold'
  },
  strength: {
    weak: 'pages.intelligence.portal.dashboard.workLog.hall.strength.weak',
    medium: 'pages.intelligence.portal.dashboard.workLog.hall.strength.medium',
    strong: 'pages.intelligence.portal.dashboard.workLog.hall.strength.strong'
  }
} as const

type Resolve = (key: string, params?: Record<string, string | number>) => string

/** 内部 1–5 的强度换成词：1–2 弱、3 中等、4–5 强；超出范围就不给。 */
export function strengthWordKey(strength: number | undefined): string | undefined {
  if (strength === undefined || !Number.isFinite(strength)) return undefined
  if (strength >= 1 && strength <= 2) return KEYS.strength.weak
  if (strength === 3) return KEYS.strength.medium
  if (strength >= 4 && strength <= 5) return KEYS.strength.strong
  return undefined
}

/**
 * 方向词：只认闭集里的五个。`mixed`（信号冲突）不是这一原型里的四档之一，但它是已有的合法结论，
 * 照原词写出来、用中性的实线（与震荡同一形态），不许静默改成「暂不判断」。
 */
export function directionWordKey(direction: string | undefined): string | undefined {
  if (direction === undefined) return undefined
  return (KEYS.direction as Record<string, string | undefined>)[direction]
}

/** 方向牌的形态：四档，颜色只给偏多/偏空。 */
export function directionTagState(direction: string | undefined): 'bullish' | 'bearish' | 'range' | 'undecided' {
  return direction === 'bullish' ? 'bullish'
    : direction === 'bearish' ? 'bearish'
      // 「信号冲突」也是「没有单边方向」，与震荡同一形态；词仍照原样写（分歧），不改成暂不判断。
      : direction === 'range' || direction === 'mixed' ? 'range' : 'undecided'
}

/**
 * 方向牌的四个状态 → 平台 `StatusPill` 的档位（界面设计 2026-12-15 裁定①）。
 *
 * 原来这里是手写药丸（`.zodiac-hall__dir-word` + `[data-dir]`），与「状态词一律 StatusPill」的规矩
 * 打架。换成平台组件后，**四档里「暂不判断」的虚线丢了**（StatusPill 只有五档实线 tone）：
 * 它退成 `muted`，与「震荡」的差别只剩**字**（震荡 / 暂不判断），不再有形状差别。
 * 这是有意的取舍：同一页里出现第二种药丸，读者会以为它们是两种东西。
 */
export function directionPillToneOf(state: 'bullish' | 'bearish' | 'range' | 'undecided'): StatusPillTone {
  return state === 'bullish' ? 'ok'
    : state === 'bearish' ? 'bad'
      : state === 'range' ? 'info' : 'muted'
}

/**
 * 八步痕迹默认**展开**（界面设计 2026-12-15 第 3 条）：同殿 postgen 详情用受控 `open`，
 * 这里也不能靠平台 `CollapsibleGroup` 的非受控默认（那是收起）。只在本页受控，不改全局默认。
 */
function ExpandedTraceGroup(props: Readonly<{
  titleKey: string
  metaKey: string
  metaParams: Readonly<Record<string, string>>
  resolveText: (key: string) => string
  children: ReactElement
}>): ReactElement {
  const [open, setOpen] = useState(true)
  return (
    <CollapsibleGroup
      titleKey={props.titleKey}
      metaKey={props.metaKey}
      metaParams={props.metaParams}
      resolveText={props.resolveText}
      open={open}
      onOpenChange={setOpen}
    >
      {props.children}
    </CollapsibleGroup>
  )
}

function row(label: string, value: string, key: string): ReactElement {
  return (
    <div key={key}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

/**
 * 把模板里的 `{name}` 换成值：缺的换空串——**不留占位符**。
 *
 * 留着 `{bound}` 比少一个数更糟：读者会以为那是产品的写法，而不是我们少了一个数。
 * 只替换整词（`{leg}`），不做全量花括号替换，避免正文里偶然出现的括号被吃掉。
 */
export function fillTemplate(template: string, values: Readonly<Record<string, string | undefined>>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => values[name] ?? '')
}

/** 读数那一行的时刻：同一天只留时间，跨天带日期——与页面其它时刻同一口径（读者设置时区由外层给）。 */
function readingTime(atMs: string, formatClock: (iso: string) => string): string {
  const parsed = Date.parse(atMs)
  return Number.isFinite(parsed) ? formatClock(atMs) : ''
}

export function marketStateDetailContent(
  detail: MarketStateWorkLogDetail,
  resolveText: Resolve,
  formatClock: (iso: string) => string = (iso) => iso.slice(11, 16)
): ReactElement | null {
  const facts = detail.marketStateDetail
  const latest = detail.items.at(-1)
  const rawObject = (latest?.titleParams as Record<string, unknown> | undefined)?.object
  const object = typeof rawObject === 'string' ? rawObject.trim() : ''
  const paragraphs = (detail.analysisBody?.paragraphs ?? [])
    .map((paragraph) => percentInText(paragraph.trim()))
    .filter((paragraph) => paragraph !== '')
  const directionKey = directionWordKey(facts?.direction)
  const strengthKey = strengthWordKey(facts?.strength)
  const verdict = [directionKey, strengthKey]
    .filter((key): key is string => key !== undefined)
    .map((key) => resolveText(key))
    .filter((word) => word.trim() !== '')
    .join(' · ')
  /**
   * 触发句：**先取键、再自己填占位符**。
   *
   * 抽屉的 `resolveText` 只解析键、不认 `{time}` 这种参数（`TaskDetailDrawer.tsx:58-62`）：
   * 把参数传给它是白传，模板里的 `{leg}` / `{bound}` 一个都不会被替换——2026-12-15 真机
   * 截图里那一行原样印出了「（leg）(minutes) 分钟收盘 (close)…」就是它。参数替换由调用方自己做，
   * 与 `zodiacHallDetailDefaults.tsx` 的 `.replace('{object}', object)` 同一条规矩。
   */
  const triggerLine = facts?.trigger === undefined || facts.leg === undefined
    ? ''
    : fillTemplate(resolveText(facts.trigger.side === 'low' ? KEYS.triggerLow : KEYS.triggerHigh), {
        leg: facts.leg,
        minutes: String(Math.max(1, Math.round(facts.trigger.bucketMs / 60_000))),
        close: levelText(facts.trigger.close),
        bound: levelText(facts.trigger.bound),
        breached: percentShort(facts.trigger.breachedPercent),
        threshold: percentShort(facts.trigger.thresholdPercent)
      })
  const conditions = (facts?.conditions ?? []).map((condition) => percentInText(condition.trim())).filter((condition) => condition !== '')
  /**
   * 八步必须是完整的一条链：id 与顺序都对上才画。
   * 投影那边缺一步就整块不给；这里再挡一次，免得任何一条别的数据源喂进半条链还照画。
   */
  const rawSteps = facts?.steps
  const steps = rawSteps !== undefined && rawSteps.length === MARKET_STATE_STEP_IDS.length &&
    rawSteps.every((step, index) => step.questionId === MARKET_STATE_STEP_IDS[index])
    ? rawSteps
    : undefined
  const readings = facts?.readings ?? []
  const missing = facts?.missing ?? []
  const windowLabel = resolveText(KEYS.readsWindow)
  const legName = (leg: MarketStateLeg): string => {
    const key = (KEYS.leg as Record<string, string | undefined>)[leg]
    return key === undefined ? '' : resolveText(key)
  }
  if (verdict === '' && paragraphs.length === 0 && triggerLine === '' && object === '' && conditions.length === 0 &&
    readings.length === 0 && missing.length === 0 && steps === undefined && facts?.judged === undefined) return null

  const triggerLabel = resolveText(KEYS.trigger)
  const subjectLabel = resolveText(KEYS.subject)
  const invalidationLabel = resolveText(KEYS.invalidation)
  // 同一条规矩：`resolveText` 不认参数，缺口的腿名自己填（否则屏幕上会印出 `{legs}`）。
  const missingLine = missing.length === 0
    ? ''
    : fillTemplate(resolveText(KEYS.missing), { legs: missing.map(legName).filter((name) => name !== '').join('、') })
  return (
    <div className="zodiac-hall__detail-market-state">
      {verdict === ''
        ? null
        : (
          <p className="zodiac-hall__dir">
            {directionKey === undefined
              ? null
              : <StatusPill
                tone={directionPillToneOf(directionTagState(facts?.direction))}
                labelKey={directionKey}
                resolveText={resolveText}
              />}
            {strengthKey === undefined ? null : <span className="zodiac-hall__dir-strength">{resolveText(strengthKey)}</span>}
          </p>
        )}
      {facts?.judged?.state === 'undecided'
        ? <p className="zodiac-hall__judged" data-judged="undecided">{resolveText(KEYS.judgedUndecided)}</p>
        : null}
      {paragraphs.length === 0
        ? null
        : (
          <section className="zodiac-hall__analysis" data-market-state-body>
            {paragraphs.map((paragraph, index) => <p key={`${index}-${paragraph.slice(0, 12)}`}>{paragraph}</p>)}
          </section>
        )}
      {triggerLine === '' && object === '' && conditions.length === 0
        ? null
        : (
          <dl className="zodiac-hall__fields">
            {triggerLine === '' ? null : row(triggerLabel, triggerLine, 'trigger')}
            {object === '' ? null : row(subjectLabel, object, 'subject')}
            {conditions.length === 0 ? null : row(invalidationLabel, conditions.join('；'), 'invalidation')}
          </dl>
        )}
      {readings.length === 0 && missingLine === ''
        ? null
        : (
          <section className="zodiac-hall__reads" data-market-state-reads>
            <h3 className="zodiac-hall__reads-label">{resolveText(KEYS.reads)}</h3>
            <ul className="zodiac-hall__reads-list">
              {readings.map((reading) => (
                <li key={reading.leg} data-leg={reading.leg}>
                  <span className="zodiac-hall__reads-leg">{legName(reading.leg)}</span>
                  <span className="zodiac-hall__reads-value">{percentSigned(reading.value)}</span>
                  <span className="zodiac-hall__reads-when">
                    {windowLabel}
                    {' · '}
                    {readingTime(reading.atMs, formatClock)}
                    {/* 「QQQ 代理」是说明句（这行不是纳指自己的点位），按稿只许进 ⓘ。 */}
                    {reading.leg === 'index' ? helpTrigger({ text: resolveText(KEYS.indexProxy) }) : null}
                  </span>
                </li>
              ))}
            </ul>
            {missingLine === '' ? null : <p className="zodiac-hall__reads-gap">{missingLine}</p>}
          </section>
        )}
      {steps === undefined
        ? null
        : (
          <div className="zodiac-hall__ms-trace" data-market-state-trace>
            <ExpandedTraceGroup
              metaKey={KEYS.traceMeta}
              metaParams={{ count: String(steps.length) }}
              resolveText={resolveText}
              titleKey={KEYS.trace}
            >
              <div className="zodiac-hall__ms-steps">
                {steps.map((step, index) => (
                  <details className="zodiac-hall__ms-step" key={step.questionId}>
                    <summary>
                      <span className="zodiac-hall__ms-step-n">{index + 1}</span>
                      <span className="zodiac-hall__ms-step-name">{resolveText((KEYS.step as Record<string, string>)[step.questionId] ?? '')}</span>
                    </summary>
                    <p className="zodiac-hall__ms-step-body">{percentInText(step.text)}</p>
                  </details>
                ))}
              </div>
            </ExpandedTraceGroup>
          </div>
        )}
    </div>
  )
}
