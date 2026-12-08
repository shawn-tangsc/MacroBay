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
  locale: string
): string | undefined {
  if (trigger === undefined || trigger.dataDay === undefined) return undefined
  const rule = names.rule[trigger.ruleId] ?? names.ruleUnnamed
  const readings = trigger.readings.map((reading) => {
    const label = names.value[reading.key] ?? reading.key
    const percent = /pct|percent/iu.test(reading.key)
    return `${label} ${reading.value.toLocaleString(locale)}${percent ? '%' : ''}`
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
