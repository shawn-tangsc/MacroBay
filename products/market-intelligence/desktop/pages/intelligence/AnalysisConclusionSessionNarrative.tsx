import type { ReactElement } from 'react'

import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineViews'

/**
 * 结论正文：**一整段连续的人话**（用户 2026-12-07 定稿：「我要的分析是一段人话，不是还要我
 * 点开详情看的东西」）。
 *
 * 形态：
 * - 一个自然段、**不分小标题、不空行**，句子按固定顺序连写：刚刚发生了什么/现在什么状态 →
 *   谁跟谁同向（结论，不带数字）→ 依据（数字集中在这里）→ 什么情况说明判断作废 → 怎么做；
 * - 每段内容在记录里仍是分开的字段（来源可查、缺口可追），**只在渲染时连成一段**；
 * - 动作那段的「建议／避免」两行并进同一段（用句号收尾，不换行）；
 * - 缺哪一件就在原位写具名缺口，不许整段不发；
 * - 读数触发时最前面那句「刚刚发生了什么」也接在同一段里（手动触发一个字都不写）。
 *
 * 之前是「四段各自成段、段间空一行」——用户看图后否掉了：他要读一段，不想拼四块。
 */
type Narrative = NonNullable<MarketAnalysisTimelineDetail['summary']>['sessionNarrative']

/** 触发句要用的名字表：规则名、读数名与两条模板（与时间轴那行同一份账本、同一份文案）。 */
export type TriggerNoteNames = Readonly<{
  ruleUnnamed: string
  triggerSentence: string
  triggerSentenceNoReadings: string
  /** 「数据修订」那一档的句子（前后两个值都要念出来）；缺省就不写修订句。 */
  triggerRevision?: string
  /** 「补跑」那一档的句子：上次没跑成，这次重来（别让读者以为又来了新数据）。 */
  triggerRetry?: string
  rule: Readonly<Record<string, string>>
  value: Readonly<Record<string, string>>
  /** 规则名查不到时那句完整缺口话（不拼接半句）。 */
  ruleMissing: string
  /**
   * 触发句的「发生了什么事」句式（用户 2026-12-09：「这个触发。人看不懂啊」）。
   * 内部分类名（突破区间 / 急动 / 判读变化）读者不需要，这里按触发**事实**说。
   */
  triggerWhat: Readonly<{
    whyNow: string
    rangeBreakHigh: string
    rangeBreakLow: string
    sharpMove: string
    flip: string
    flipFromTo: string
    flipNow: string
    flipUnknown: string
    flipGap: string
    noMatch: string
    schedule: string
  }>
  /** 五条腿与盘口槽位的读者名（触发句里要用「BTC」而不是 `btc`）。 */
  legNames: Readonly<Record<string, string>>
  /** 剧本序号 → 读者名（`readingScenarioIds` 的顺序 + `productText.reading.scenarios` 那一份名字）。 */
  scenarioNames?: readonly (string | undefined)[]
}>

/**
 * 正文最开头那句「刚刚发生了什么」：**读数触发才有**。
 *
 * 数据日必须出现（ETF 是交易日、稳定币是 UTC 数据日），不许写「刚刚」；读数只念账本里真有的，
 * 一个都没有就只写规则名 + 数据日，不补数。
 */
export function composeTriggerNote(
  trigger: NonNullable<Narrative>['trigger'],
  names: TriggerNoteNames,
  locale: string,
  /**
   * 规则名表的第二来源（2026-12-09）：子鼠那四条规则的名字由产出它们的线维护
   * （`signals/marketStateRuleNames`），不在这里再抄一份。查表顺序：专用表 → 渲染层词表。
   */
  extraRuleNames?: Readonly<Record<string, string>>
): string | undefined {
  if (trigger === undefined || trigger.dataDay === undefined) return undefined
  /**
   * 子鼠这四类触发一律说**发生了什么事**，不说规则名（用户 2026-12-09）。
   * 「BTC 突破近三日区间（收 50,542.7，区间上沿 48,750）」对人还是术语：区间是什么、上沿是什么，
   * 为什么值得给一份分析，都没说。所以这里改成「刚刚 BTC 冲过了最近三天的最高点：从 48,750 涨到
   * 50,542。所以现在给你这份分析。」
   */
  const plain = plainTriggerSentence(trigger, names, locale)
  if (plain !== undefined) return plain
  const ruleName = extraRuleNames?.[trigger.ruleId] ?? names.rule[trigger.ruleId]
  /**
   * 拿不到规则名就写成**一句完整的缺口话**，不许把「规则未记录」这种半成品拼进句子
   * （2026-12-09 真机：「刚刚触发：规则未记录在 2026-12-09 那天命中，close 50,542.7…」）。
   */
  if (ruleName === undefined) return names.ruleMissing
  const rule = ruleName
  /**
   * 读数只念**有读者词**的那几项：没有映射的键（`rangeHigh` 这类）不许原样印出来。
   * 一个能念的都没有 → 退回「只写规则名 + 数据日」，不补数、不印键。
   */
  const readings = trigger.readings.flatMap((reading) => {
    const label = names.value[reading.key]
    if (label === undefined) return []
    const percent = /pct|percent/iu.test(reading.key)
    return [`${label} ${reading.value.toLocaleString(locale)}${percent ? '%' : ''}`]
  })
  // 补跑档（用户 2026-12-08）：上次没跑成，这次重来——不许让读者以为又来了新数据。
  if (trigger.retry === true && names.triggerRetry !== undefined) {
    return names.triggerRetry.replace('{rule}', rule).replace('{day}', trigger.dataDay)
  }
  // 数据修订档（用户 2026-12-08 拍板 A）：写明「数被改了」与前后两个值，读者才知道为什么又跑一次。
  const revision = trigger.revision
  if (revision !== undefined && names.triggerRevision !== undefined) {
    const label = names.value[revision.key] ?? revision.key
    const percent = /pct|percent/iu.test(revision.key)
    const format = (value: number): string => `${value.toLocaleString(locale, { maximumFractionDigits: 4 })}${percent ? '%' : ''}`
    return names.triggerRevision
      .replace('{rule}', rule)
      .replace('{day}', trigger.dataDay)
      .replace('{label}', label)
      .replace('{from}', format(revision.previous))
      .replace('{to}', format(revision.current))
  }
  const template = readings.length === 0 ? names.triggerSentenceNoReadings : names.triggerSentence
  return template
    .replace('{rule}', rule)
    .replace('{day}', trigger.dataDay)
    .replace('{readings}', readings.length === 0 ? '' : `，${readings.join('，')}`)
}

export function AnalysisConclusionSessionNarrative(input: Readonly<{
  narrative: NonNullable<Narrative>
  /** 动作两行：完整版在 `sessionPlan`，与正文同一份排版。 */
  plan: NonNullable<MarketAnalysisTimelineDetail['summary']>['sessionPlan']
  /** 平静日短版：只印有内容的那几段（短版两段就两段）。 */
  quiet: boolean
  /** 读数触发时那句「刚刚触发：…」；手动触发是 undefined。 */
  triggerNote: string | undefined
  /** 某一段没答出来时写进那一段的缺口句（具名缺口，不整段消失）。 */
  missingText: string
  /** 动作两行的前缀（「建议：」「避免：」）：可见文案零字面量，从文案表传进来。 */
  labels: Readonly<{ suggested: string; avoid: string }>
  /** 方向牌的原文（「偏空」）与结构化值：带上就出牌，旧记录没有就整颗不出现。 */
  directionText?: string
  direction?: string
}>): ReactElement {
  const { narrative, plan, quiet, triggerNote, missingText, labels, directionText, direction } = input
  /**
   * 旧记录把芯片那一问的答案写进了正文（「偏空｜置信度：中」）——用户 2026-12-07 三次追问
   * 「偏空偏多的 tag 呢」。历史不改库，**只在渲染时**把这行剔掉；方向改由方向牌显示。
   */
  const stripLegacyChip = (value: string | undefined): string | undefined => {
    const text = (value ?? '').trim()
    if (text === '') return undefined
    const kept = text
      .split('\n')
      .filter(line => !/(偏多|偏空|震荡|暂不判断|信号冲突)\s*[｜|]/u.test(line) && !/置信度\s*[：:]/u.test(line))
      .join('\n')
      .trim()
    return kept === '' ? undefined : kept
  }
  const missing = missingText.trim()
  const required = (value: string | undefined): string => {
    const text = stripLegacyChip(value) ?? missing
    return text === '' ? missing : text
  }
  const optional = (value: string | undefined): string | undefined => {
    const text = stripLegacyChip(value)
    return text === '' || text === undefined ? undefined : text
  }
  /**
   * 动作段：一句含义 + 段内两行（建议／避免）；整段都没有才算缺。
   *
   * 模型的 `plan` 正文里**已经写着**那两行（`sessionPlan` 就是从它解析出来的），所以先按前缀
   * 把这两行从正文里剔掉，再接回来——否则同一句话会印两遍（2026-12-07 真机样例里出现）。
   */
  const planParagraph = (): string | undefined => {
    const suggested = (plan?.suggested ?? '').trim()
    const avoid = (plan?.avoid ?? '').trim()
    const meaning = (stripLegacyChip(narrative.plan) ?? '')
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '' && !line.startsWith(labels.suggested) && !line.startsWith(labels.avoid))
      .join('\n')
    const lines = [
      ...(meaning === '' ? [] : [meaning]),
      ...(suggested === '' ? [] : [`${labels.suggested}${suggested}`]),
      ...(avoid === '' ? [] : [`${labels.avoid}${avoid}`])
    ]
    // 段内两行（建议／避免）各占一行；段与段之间才空一行（用户 2026-12-07 定稿）。
    return lines.length === 0 ? undefined : lines.map(line => (/[。！？.!?]$/u.test(line) ? line : `${line}。`)).join('\n')
  }
  const paragraphs = (quiet
    ? [optional(narrative.previous), optional(narrative.judgement), optional(narrative.expectation), planParagraph()]
    : [required(narrative.previous), required(narrative.judgement), required(narrative.expectation), planParagraph() ?? missing]
  ).filter((paragraph): paragraph is string => paragraph !== undefined)
  return (
    <>
      {/* 读数触发：正文最前面**单独一句**（用户 2026-12-07）；手动触发一个字都不写。 */}
      {triggerNote === undefined ? null : <p className="mi-analysis-timeline__trigger-note">{triggerNote}</p>}
      {/* 四段各自成段、**段间空一行**；不写小标题、不加分隔线（用户定稿）。 */}
      <p className="mi-analysis-timeline__session-narrative" data-session-narrative>
        {/* 方向牌**内联在正文最前面**（用户 2026-12-07：牌子本来就在头上，和正文不是割裂的）：
            同一个 `<p>` 内的第一个元素，后面直接接正文，不单独成行、不换行。 */}
        {directionText === undefined
          ? null
          : <span className="mi-analysis-timeline__direction" data-direction={direction}>{directionText}</span>}
        {paragraphs.join('\n\n')}
      </p>
    </>
  )
}

/** 账本里那条读数的数值（找不到就是 undefined，不补 0）。 */
function readingOf(readings: readonly Readonly<{ key: string; value: number }>[], key: string): number | undefined {
  return readings.find(reading => reading.key === key)?.value
}

/**
 * 子鼠四类触发的「发生了什么」：**只讲事实，不讲分类名**（用户 2026-12-09）。
 *
 * 读的是账本 values 里那两个数：突破用 `close` 与 `rangeHigh`/`rangeLow`，
 * 急动用 `returnPercent`（或 `observedPercent`）。数字只留必要的两三个，其余不排。
 * 不是子鼠那四类就返回 `undefined`，走原来的（带规则名的）路径，不硬套。
 */
function plainTriggerSentence(
  trigger: NonNullable<NonNullable<Narrative>['trigger']>,
  names: TriggerNoteNames,
  locale: string
): string | undefined {
  // 老调用方/老词条没有这一份「发生了什么」的句式：整条退回带规则名的老路径，不猜、不印键名。
  const phrases = names.triggerWhat
  if (phrases === undefined || names.legNames === undefined) return undefined
  const ruleId = trigger.ruleId
  const number = (value: number): string => value.toLocaleString(locale, { maximumFractionDigits: 2 })
  const legOf = (id: string): string | undefined => names.legNames[id]
  const why = phrases.whyNow

  if (ruleId.startsWith('range-break-')) {
    const leg = legOf(ruleId.slice('range-break-'.length))
    const close = readingOf(trigger.readings, 'close')
    const high = readingOf(trigger.readings, 'rangeHigh')
    const low = readingOf(trigger.readings, 'rangeLow')
    if (leg === undefined || close === undefined) return undefined
    const template = high !== undefined && close >= high ? phrases.rangeBreakHigh
      : low !== undefined && close <= low ? phrases.rangeBreakLow
        : phrases.rangeBreakHigh
    const boundary = high ?? low
    if (boundary === undefined || boundary === 0) return undefined
    // 「涨了多少」是读者判断严重程度的那一个数：由账本这两个值算出来（不是另取一个数）。
    const pct = (Math.abs(close - boundary) / Math.abs(boundary)) * 100
    return `${template
      .replace('{leg}', leg)
      .replace('{from}', number(boundary))
      .replace('{to}', number(close))
      .replace('{pct}', pct.toLocaleString(locale, { maximumFractionDigits: 1 }))}${why}`
  }
  if (ruleId.startsWith('sharp-move-')) {
    const leg = legOf(ruleId.slice('sharp-move-'.length))
    const move = readingOf(trigger.readings, 'returnPercent') ?? readingOf(trigger.readings, 'observedPercent')
    if (leg === undefined || move === undefined) return undefined
    const pct = `${number(Math.abs(move))}`
    return `${phrases.sharpMove.replace('{leg}', leg).replace('{pct}', pct)}${why}`
  }
  if (ruleId === 'reading-flip' || ruleId === 'reading-no-match') {
    /**
     * 判读变化（2026-12-09）：账本现在带 `readingChange` / `previousLanded` / 两个序号。
     * `序号 → 剧本 id → 读者名` 一条链，名字只有 `productText.reading.scenarios` 那一份；
     * 查不到就写完整缺口句，**不印数字、不编名字**。
     */
    const value = (key: string): number | undefined => readingOf(trigger.readings, key)
    const names2 = names.scenarioNames
    const nameOf = (index: number | undefined): string | undefined =>
      index === undefined || index < 0 || names2 === undefined ? undefined : names2[index]
    const change = value('readingChange')
    const landed = value('previousLanded')
    const from = nameOf(value('previousScenarioIndex'))
    const to = nameOf(value('scenarioIndex'))
    // 凑不成组合：账本写 readingChange=1。
    if (change === 1) return `${phrases.flipUnknown}${why}`
    if (to === undefined) return `${phrases.flipGap}${why}`
    // 之前从没落地过：没有「从」可讲，直接说现在是什么。
    if (landed === 0) return `${phrases.flipNow.replace('{to}', to)}${why}`
    if (from === undefined) return `${phrases.flipGap}${why}`
    return `${phrases.flipFromTo.replace('{from}', from).replace('{to}', to)}${why}`
  }
  return undefined
}
