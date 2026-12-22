import { ExternalLink, Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { Popover } from '@platform/ui/components/popover'
import { StateView } from '@platform/ui/components/state'

import { SideDrawer } from '@platform/ui/components/side-drawer'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { usePolicyPathText } from './PolicyPathTextContext'
import { policyPathDay, policyPathMonth } from './policyPathMonth'

import { POLICY_PATH_OUTCOME_ORDER, POLICY_PATH_OUTCOMES, namedOutcomes } from '../../contracts/policyPath'
import type { PolicyPathReading } from '../../policy-path/policyPathQueryService'
import { conclusionView, percentOf } from './policyPathSettlementText'
import './policyPathDrawer.css'

/**
 * The policy reading's detail: the projection path, the vote behind the last decision, and the basis
 * of the odds. Every number here can be opened at its source, which is the point of the drawer.
 *
 * It opens on the left because the card that opens it lives in the right rail: the rail stays
 * visible, and the reader keeps the calendar in sight while reading the same meeting's projections.
 */
export type PolicyPathDrawerText = Readonly<{
  title: string; sepPath: string; decision: string; basis: string; close: string; openSource: string
  median: string; sepRange: string; previous: string; vote: string; dissents: string; venue: string; asOf: string; empty: string
  odds: string; change24h: string; range30d: string; quote: string
  meeting: string; daysAway: string; projection: string; unchanged: string; range: string
  /** Same split as the card: the month and the bucket stay separate so English can order them. */
  outcomeLead: string
  /** The SEP table's open-ended column, which is a phrase rather than a year. */
  longerRun: string
  /** The two FRED series behind the range, labelled so the series ids do not have to be memorised. */
  rangeLower: string; rangeUpper: string
  /** Where the odds come from and what they are not: one sentence, visible under the basis table. */
  basisNote: string
  preferred: Readonly<Record<'raise' | 'lower' | 'maintain', string>>
  /** Why a dash appears where a 24h change belongs: the series is younger than the window. */
  change24hPending: string
  /** Short enough to sit beside the dash, so the reader is not left guessing. */
  /** "The median is one 25bp step above the range midpoint" - the design's core question. */
  sepSteps: string; sepStepsLevel: string
  outcomes: Readonly<Record<'no-change' | 'hike-25' | 'hike-50-plus' | 'cut-25' | 'cut-50-plus', string>>
  /** The settlement section: the realised band against the price one hour before it. */
  settlementTitle: string; settlementPricingBefore: string; settlementOther: string
  settlementPricedDetail: string; settlementStatementLink: string
  settlementConclusionLabel: string; voteTally: string
  /** The row label above the realised band; the date sits in the value. */
  settlementActualLabel: string
  /** The fallback baseline, labelled with the hours since the decision. */
  settlementPricingAfter: string
  settlementActual: string
  settlementPricedConclusion: string; settlementHawkish: string; settlementDovish: string
  settlementConclusionMissing: string
  /** Every bucket at one instant, not just the one the card leads with. */
  distributionTitle: string
  shortOutcomes: Readonly<Record<'no-change' | 'hike-25' | 'hike-50-plus' | 'cut-25' | 'cut-50-plus', string>>
  /** The comparison columns: today, a day ago, a week ago. */
  compareNow: string; compareDay: string; compareWeek: string
  /** Says what a dash in the comparison columns means. */
  compareHint: string
}>

/**
 * The projection columns come from the stored table, not from a fixed list: next year's SEP covers a
 * different four-year window, and a hardcoded 2026–2029 would print four dashes for it.
 */
function projectionColumns(medianPath: Readonly<Record<string, number>> | undefined, text: PolicyPathDrawerText) {
  const keys = Object.keys(medianPath ?? {}).filter((key) => key === 'longerRun' || /^y\d{4}$/.test(key))
  return keys.sort((left, right) => (left === 'longerRun' ? 1 : right === 'longerRun' ? -1 : left.localeCompare(right)))
    .map((key) => ({ key, label: key === 'longerRun' ? text.longerRun : key.slice(1) }))
}

export function PolicyPathDrawer({ reading, text, onClose, returnFocusTo, layer = 'overlay' }: Readonly<{
  reading: PolicyPathReading
  text: PolicyPathDrawerText
  onClose: () => void
  /** 关闭后焦点回到触发它的按钮（关键指标抽屉里的「详情」）。 */
  returnFocusTo?: HTMLElement | null
  /**
   * 抽屉栈档位：默认 `overlay` 保留卡片路径（叠在关键指标抽屉上、无遮罩）；
   * 从殿头像打开的 surface 走 `inline`（有遮罩、inert、回焦），与戌狗驾驶舱同一档。
   */
  layer?: 'inline' | 'overlay'
}>): React.ReactElement {
  // 日历日按读者语言写（`policyPathDay`），概率快照的时刻按统一格式化（`formatTime`）——
  // 两处都不许自己切字符串（红线第 4 条）。
  const locale = useShellLanguage()
  const formatTime = useShellTimeFormat()
  // ⓘ 只收键，句子由这条解析器取：组件里不写文案（红线第 3 条）。
  const resolveProductText = usePolicyPathText()
  const probability = reading.probability
  const vote = reading.lastDecision?.vote
  // On the decision day the next meeting is the one after the realised one; the calendar still
  // returns today's meeting until the date passes, so the strip's own next meeting wins.
  const nextMeeting = reading.settlement?.nextMeeting
  const meetingDate = nextMeeting?.meetingDate ?? reading.meetingDate
  const daysAway = nextMeeting?.daysUntil ?? reading.daysUntilMeeting
  // 买卖与近 30 日也进同一颗 ⓘ（界面上是两行数值，没有链接，搬得动）。
  const range30dText = probability?.range30d === undefined
    ? '—'
    : `${percentOf(probability.range30d.min)}–${percentOf(probability.range30d.max)}`
  const quoteText = probability?.quote === undefined
    ? '—'
    : `${(probability.quote.bid * 100).toFixed(0)} / ${(probability.quote.ask * 100).toFixed(0)}`
  // 24h 那一行不再常驻正文（大数字旁边已经有「+0.1pp · 24h」，正文再写一遍是同一事实说两遍）：
  // 值与缺值原因一起进「盘口与口径」的 ⓘ，正文那一格不再重复。
  const change24hText = probability?.changeInPp24h === undefined
    ? `—（${text.change24hPending}）`
    : `${probability!.changeInPp24h > 0 ? '+' : ''}${probability!.changeInPp24h.toFixed(1)}pp`
  // SEP 的「截至/区间/上一季」那行也进它自己的 ⓘ（9 月 16 日这个日期卡片上本来就有，抽屉里不必常驻）；
  // 五列数字留在正文。
  const sepAsOfText = reading.sep === undefined ? undefined : [
    `${text.asOf} ${reading.sep.asOf}`,
    ...(reading.sep.rangeCurrentYear === undefined ? [] : [`${text.sepRange} ${reading.sep.rangeCurrentYear.low}–${reading.sep.rangeCurrentYear.high}%`]),
    ...(reading.sep.previousMedian === undefined ? [] : [`${text.previous} ${reading.sep.previousMedian}%`])
  ].join(' · ')
  // SEP 那句解读（中位比区间中点高/低几次 25bp）也进它自己的 ⓘ。
  const sepStepsText = reading.sep?.stepsFromCurrent === undefined ? undefined
    : reading.sep.stepsFromCurrent === 0
      ? text.sepStepsLevel
      : text.sepSteps.replace('{steps}', String(Math.abs(reading.sep.stepsFromCurrent)))
        .replace('{direction}', reading.sep.stepsFromCurrent > 0 ? '↑' : '↓')
  return <SideDrawer title={text.title} closeLabel={text.close} onClose={onClose} returnFocusTo={returnFocusTo} layer={layer}
    meta={<>
      <span>{text.meeting} {policyPathDay(meetingDate, locale)} · {text.daysAway.replace('{days}', String(daysAway))}</span>
      {reading.hasProjectionMaterials ? <em className="mi-policy-drawer__chip">{text.projection}</em> : null}
    </>}>

    {/* While the strip is up the odds below belong to a meeting that already decided; showing them
        would put a pre-decision price under a post-decision result. */}
    {reading.phase.kind === 'settlement' ? null : <div className="mi-policy-drawer__hero">
      <span className="mi-policy-drawer__value">{probability ? percentOf(probability.value) : '—'}</span>
      <span className="mi-policy-drawer__hero-label">{probability
        ? text.outcomeLead
          .replace('{month}', policyPathMonth(reading.meetingDate, locale))
          .replace('{outcome}', text.outcomes[probability.outcome])
        : ''}</span>
      {probability?.changeInPp24h === undefined ? null : <span className="mi-policy-drawer__delta" data-direction={probability.changeInPp24h > 0 ? 'up' : probability.changeInPp24h < 0 ? 'down' : 'flat'}>
        {probability.changeInPp24h > 0 ? '+' : ''}{probability.changeInPp24h.toFixed(1)}pp · {text.change24h}
      </span>}
    </div>}

    {reading.settlement ? <SettlementSection reading={reading} text={text} /> : null}

    {/* The card names one bucket; the reader still needs to see what the other four are priced at,
        or 30% looks like it does not exist. */}
    {reading.phase.kind !== 'settlement' && probability?.distribution ? <section className="mi-policy-drawer__section">
      <h3>
        <span className="mi-policy-drawer__section-label">{text.distributionTitle}
          {/* 图例是**读一段**的说明，不是正文：正文本不该常驻（界面设计 2026-11-25 的第五笔）。 */}
          <Popover
            content={<p className="mi-policy-drawer__basis-note">{text.compareHint}</p>}
            trigger={(triggerProps) => <IconButton
              {...triggerProps}
              ariaLabelKey="pages.intelligence.portal.dashboard.policyPath.compareHintInfoLabel"
              icon={Info}
              resolveText={resolveProductText}
              size="sm"
              variant="plain" />}
          />
        </span>
      </h3>
      {/* One row per bucket, one column per time point: the shape is the bar in the first cell,
          and the two right-hand columns say whether today's number is news or a week-old level. */}
      <table className="mi-policy-drawer__distribution">
        <thead><tr>
          <th scope="col">{''}</th><th scope="col">{text.compareNow}</th>
          <th scope="col">{text.compareDay}</th><th scope="col">{text.compareWeek}</th>
        </tr></thead>
        <tbody>{(() => {
          const named = new Set(namedOutcomes(probability.distribution!))
          return POLICY_PATH_OUTCOME_ORDER.map((outcome) => {
          const share = probability.distribution?.[outcome] ?? 0
          return <tr key={outcome} data-outcome={outcome} data-named={named.has(outcome) ? 'true' : 'false'}
            data-leading={outcome === probability.outcome ? 'true' : undefined}>
            <th scope="row">
              <span className="mi-policy-drawer__distribution-bar" aria-hidden="true"><i style={{ width: `${Math.max(share * 100, share > 0 ? 2 : 0)}%` }} /></span>
              {text.shortOutcomes[outcome]}
            </th>
            <td>{percentOf(share)}</td>
            <td>{probability.comparison?.day ? percentOf(probability.comparison.day[outcome]) : '—'}</td>
            <td>{probability.comparison?.week ? percentOf(probability.comparison.week[outcome]) : '—'}</td>
          </tr>
          })
        })()}</tbody>
      </table>
    </section> : null}

    <section className="mi-policy-drawer__section mi-policy-drawer__section--sep">
      <h3>
        <span className="mi-policy-drawer__section-label">{text.sepPath}
          {reading.sep === undefined ? null : <Popover
            content={<>
              {sepAsOfText === undefined ? null : <p className="mi-policy-drawer__basis-note">{sepAsOfText}</p>}
              {sepStepsText === undefined ? null : <p className="mi-policy-drawer__basis-note">{sepStepsText}</p>}
            </>}
            trigger={(triggerProps) => <IconButton
              {...triggerProps}
              ariaLabelKey="pages.intelligence.portal.dashboard.policyPath.sepStepsInfoLabel"
              icon={Info}
              resolveText={resolveProductText}
              size="sm"
              variant="plain" />}
          />}
        </span>
        {reading.sep ? <a href={reading.sep.sourceUrl} rel="noreferrer" target="_blank">{text.openSource}<ExternalLink aria-hidden="true" size={11} /></a> : null}
      </h3>
      {reading.sep ? <>
        <div className="mi-policy-drawer__path">
          {projectionColumns(reading.sep.medianPath, text).map(({ key, label }) => <div key={key} data-empty={reading.sep?.medianPath?.[key] === undefined ? 'true' : undefined}>
            <b>{reading.sep?.medianPath?.[key]?.toFixed(1) ?? '—'}</b><span>{label}</span>
          </div>)}
        </div>
      </> : <StateView state="empty" reasonCode="not-yet" size="md" />}
    </section>

    <section className="mi-policy-drawer__section">
      <h3>{text.decision}
        {reading.lastDecision?.statementUrl ? <a href={reading.lastDecision.statementUrl} rel="noreferrer" target="_blank">{text.openSource}<ExternalLink aria-hidden="true" size={11} /></a> : null}
      </h3>
      {vote ? <>
        <div className="mi-policy-drawer__vote">
          <b>{vote.for}–{vote.against}</b><span>{text.unchanged}</span>
        </div>
        <p className="mi-policy-drawer__note">{text.dissents} {(reading.lastDecision?.dissents ?? [])
          .map((row) => `${row.name}（${text.preferred[row.preferred]}）`).join('、') || '—'}</p>
      </> : <StateView state="empty" reasonCode="not-yet" size="md" />}
    </section>

    <section className="mi-policy-drawer__section">
      <h3>
        {/* 标题行 = 名称 + ⓘ + 来源链。口径那两句是**读一段**的说明，按平台分工进 Popover：
            正文留一份长句会把整节压成说明文（用户 2026-11-25：抽屉要更小）。
            ⓘ 在标题旁、不在正文末尾，读者想核对口径时就地展开。 */}
        <span className="mi-policy-drawer__section-label">{text.basis}
          <Popover
            content={<>
              {probability ? <p className="mi-policy-drawer__basis-note">{text.change24h} {change24hText}</p> : null}
              {probability ? <p className="mi-policy-drawer__basis-note">{text.range30d} {range30dText}</p> : null}
              {probability ? <p className="mi-policy-drawer__basis-note">{text.quote} {quoteText}</p> : null}
              <p className="mi-policy-drawer__basis-note">{text.basisNote}</p>
            </>}
            trigger={(triggerProps) => <IconButton
              {...triggerProps}
              ariaLabelKey="pages.intelligence.portal.dashboard.policyPath.basisInfoLabel"
              icon={Info}
              resolveText={resolveProductText}
              size="sm"
              variant="plain" />}
          />
        </span>
        {/* Both bounds, each to its own series: the row shows 3.75–4.00, and a reader should be
            able to check either half instead of trusting the pair. */}
        <span className="mi-policy-drawer__source-links">FRED ·
          <a href="https://fred.stlouisfed.org/series/DFEDTARL" rel="noreferrer" target="_blank">{text.rangeLower} DFEDTARL<ExternalLink aria-hidden="true" size={11} /></a>
          <a href="https://fred.stlouisfed.org/series/DFEDTARU" rel="noreferrer" target="_blank">{text.rangeUpper} DFEDTARU<ExternalLink aria-hidden="true" size={11} /></a>
        </span>
      </h3>
      <dl className="mi-policy-drawer__kv">
        {/* 正文只留三行：场所是**外链**，浮层不吃指针事件（`pointer-events: none`），搬进去就成了死链；
            政策区间与截至分别是大数字的口径与新鲜度，读者要一眼看到。买卖与近 30 日在 ⓘ 里。 */}
        <div><dt>{text.venue}</dt><dd>{probability?.marketUrl
          ? <a href={probability.marketUrl} rel="noreferrer" target="_blank">{probability.venue}<ExternalLink aria-hidden="true" size={11} /></a>
          : probability?.venue ?? '—'}</dd></div>
        <div><dt>{text.range}</dt><dd>{reading.targetRange ? `${reading.targetRange.lowerPercent.toFixed(2)}–${reading.targetRange.upperPercent.toFixed(2)}%` : '—'}</dd></div>
        {probability?.asOf ? <div><dt>{text.asOf}</dt><dd>{formatTime(probability.asOf)}</dd></div> : null}
      </dl>
      {/* 这里原来有一段「盘口取…不是模型预测」的常驻长句；它现在在标题旁的 ⓘ 里，
          正文不再留说明文。 */}
    </section>
  </SideDrawer>
}

/**
 * The settlement section: what the meeting did, what the market had priced an hour before it, and
 * the gap between the two. It repeats the card's arithmetic from the same reading, so the two
 * surfaces cannot describe the same decision differently.
 *
 * The pricing line names the leading band, the realised band and everything else as one number: the
 * three remaining buckets are noise at this width, and the point is what was priced, not a ladder.
 */
function SettlementSection({ reading, text }: Readonly<{ reading: PolicyPathReading; text: PolicyPathDrawerText }>): React.ReactElement | null {
  const settlement = reading.settlement
  // 已定的会议日同样是**日历日**：按读者语言写，不切字符串。
  const locale = useShellLanguage()
  if (!settlement) return null
  const conclusion = conclusionView(settlement, text)
  const vote = reading.lastDecision?.vote
  const distribution = settlement.pricedDistribution
  const leading = settlement.pricedOutcome
  const otherShare = distribution && leading
    ? POLICY_PATH_OUTCOMES
      .filter((outcome) => outcome !== leading && outcome !== settlement.actualOutcome)
      .reduce((sum, outcome) => sum + distribution[outcome], 0)
    : undefined
  const statementUrl = reading.lastDecision?.statementUrl
  return <section className="mi-policy-drawer__section" data-settlement>
    <h3>{text.settlementTitle}
      {statementUrl ? <a href={statementUrl} rel="noreferrer" target="_blank">{text.settlementStatementLink}<ExternalLink aria-hidden="true" size={11} /></a> : null}
    </h3>
    <dl className="mi-policy-drawer__kv">
      <div>
        <dt>{text.settlementActualLabel}</dt>
        <dd>{policyPathDay(settlement.decidedMeetingDate, locale)} · <b>{text.outcomes[settlement.actualOutcome]}</b></dd>
      </div>
      {vote ? <div><dt>{text.voteTally}</dt><dd>{vote.for}–{vote.against}</dd></div> : null}
      {distribution && leading && otherShare !== undefined ? <div>
        <dt>{settlement.pricingBasis === 'post-decision'
          ? text.settlementPricingAfter.replace('{hours}', String(settlement.pricedHoursAfter ?? 0))
          : text.settlementPricingBefore}</dt>
        <dd>{text.outcomes[leading]} {percentOf(distribution[leading])} · {text.outcomes[settlement.actualOutcome]} {percentOf(distribution[settlement.actualOutcome])} · {text.settlementOther} {percentOf(otherShare)}</dd>
      </div> : null}
      <div>
        <dt>{text.settlementConclusionLabel}</dt>
        <dd>{conclusion
          ? <em className="mi-policy-drawer__conclusion" data-direction={conclusion.direction}>{conclusion.label}</em>
          : <span className="mi-policy-drawer__muted">{text.settlementConclusionMissing}</span>}</dd>
      </div>
    </dl>
    {/* One note, not three: the reason is already inside the conclusion cell, and repeating it under
        the table is what made this block read as a wall of text. */}
    {settlement.conclusion.kind === 'relative' && settlement.priced !== undefined
      ? <p className="mi-policy-drawer__note">{text.settlementPricedDetail.replace('{value}', percentOf(settlement.priced))}</p>
      : null}
  </section>
}
