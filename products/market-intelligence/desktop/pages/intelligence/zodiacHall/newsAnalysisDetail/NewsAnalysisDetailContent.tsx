import { useState } from 'react'
import type { ReactElement } from 'react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'

import type { WorkLogTokens } from '../../../../../service/intelligence/store/workLogReader'
import { formatTokenCount } from '../zodiacHallUsage'
import './newsAnalysisDetail.css'

const KEY = 'pages.intelligence.portal.dashboard.workLog.hall'

/**
 * 申猴 · 新闻分析详情页（用户 2026-12-13 定稿，原型 v2）。
 *
 * 三条边界：①只吃数据、不 import 入口壳；②缺态分四档（变长不画／分组常在空写「暂无记录」、
 * 缺项写「未记录 · 字段未落」／主块全缺一句「数据未上报」）；③运行号、版本号、失败码不上屏。
 * 顺序：结论头 → 量级 → 谁最关心 → 经济影响 → 发生了什么 → 传导 → 读数 → 怎么看会变 → 是否转深评
 * →（平台折叠）评分组成 / 原始问答 / 数据面 / 这次怎么跑了。
 */
export type NewsAnalysisCheck = Readonly<{
  effect: 'supports' | 'contradicts' | 'unrelated'
  label: string
  value: string
  observedAt?: string
}>

export type NewsAnalysisQuestion = Readonly<{
  index: number
  name: string
  answer: string
  ask?: string
}>

export type NewsAnalysisMeta = Readonly<{
  asOf?: string
  facts?: number
  evidence?: number
  missingDomains?: readonly string[]
  caveats?: number
  sources?: number
  model?: string
  calls?: number
  tokens?: WorkLogTokens
  triggerReason?: string
  /** 触发依据：哪条信号、严重度、当时的量级值（只写人话名，不写内部键）。 */
  triggerSignal?: string
  triggerSeverity?: string
  triggerMagnitude?: number
}>

export type NewsAnalysisDetailData = Readonly<{
  verdict?: Readonly<{ line: string; sentence?: string }>
  object?: Readonly<{ title: string; meta?: string; url?: string }>
  /** GDELT 三字段 + 谁最关心；缺哪项不画哪项，三项全缺整块不画。 */
  why?: Readonly<{
    magnitude?: number
    systemic?: boolean
    sensitivity?: 'high' | 'medium' | 'low'
  }>
  /** 谁最关心：单独一块（不再只当结论行里的标签）。 */
  audienceText?: string
  /** 经济影响（第七问）：涉及多少钱 / 谁的账本 / 持续多久。 */
  economicImpactText?: string
  /** 这条新闻拆出了什么：事件类 / 实体 / 原文引句。 */
  extracted?: Readonly<{
    eventKind?: string
    entities?: readonly string[]
    quotes?: readonly string[]
  }>
  /** 评分组成：问答留痕读口落地前缺席，整块不画。 */
  scoring?: Readonly<{
    questions: readonly Readonly<{ id: string; name: string; answer: string; parsed?: string; mismatch?: boolean }>[]
    gates: readonly Readonly<{ name: string; pass: boolean; magnitude?: number }>[]
  }>
  whatText?: string
  transmission?: string
  checks?: readonly NewsAnalysisCheck[]
  invalidationText?: string
  /**
   * 要不要转深评（用户 2026-12-13 定：暂时不做实质转出，只留结论与理由）。
   * `transfer` 缺席整块不出现；`false` 只写「不转」，没有理由就不留空行。
   */
  deepReview?: Readonly<{ transfer: boolean; reason?: string }>
  /** 六问原文：某问缺席不画那一行；整表缺席整块不画。 */
  io?: readonly NewsAnalysisQuestion[]
  meta?: NewsAnalysisMeta
}>

export type NewsAnalysisDetailText = Readonly<{
  why: string
  magnitude: string
  systemic: string
  sensitivity: string
  ofTen: string
  yes: string
  no: string
  high: string
  medium: string
  low: string
  what: string
  transmission: string
  reads: string
  invalidation: string
  deepReviewTitle: string
  deepReviewYes: string
  deepReviewNo: string
  qaTitle: string
  qaCount: string
  qaAsk: string
  qaAnswer: string
  metaTitle: string
  metaAsOf: string
  metaFacts: string
  metaEvidence: string
  metaMissing: string
  metaModel: string
  metaCalls: string
  metaUsage: string
  metaInput: string
  metaOutput: string
  metaCached: string
  metaTrigger: string
  audienceTitle: string
  economicTitle: string
  extractedTitle: string
  eventKind: string
  entities: string
  quotes: string
  dataTitle: string
  caveats: string
  sources: string
  scoringTitle: string
  scoringCount: string
  parsedLabel: string
  mismatchLabel: string
  gateTitle: string
  gatePass: string
  gateFail: string
  triggerSignal: string
  severity: string
  sepColon: string
  sepDot: string
  listSeparator: string
  emptyAll: string
  emptyGroup: string
  missingField: string
  factsUnit: string
  evidenceUnit: string
  callsUnit: string
}>

export function NewsAnalysisDetailContent(props: Readonly<{
  data: NewsAnalysisDetailData
  text: NewsAnalysisDetailText
  /** 折叠头走平台组件，需要键解析；只是格式化口，不吃入口上下文。 */
  resolveText: (key: string) => string
  /** 展开哪一处折叠；宿主管状态，组件不自持（两处入口各自记）。 */
  openFold?: 'qa' | 'meta' | 'data' | 'scoring' | null
  onToggleFold?: (fold: 'qa' | 'meta' | 'data' | 'scoring') => void
}>): ReactElement {
  const { data, text } = props
  const [openQuestion, setOpenQuestion] = useState<number | null>(null)
  const [openScoring, setOpenScoring] = useState<string | null>(null)

  const section = (label: string, inner: ReactElement | null, count?: string): ReactElement | null =>
    inner === null ? null : (
      <section className="zodiac-hall__na-block">
        <h3 className="zodiac-hall__na-label">{label}{count === undefined ? null : <span className="zodiac-hall__na-count">{count}</span>}</h3>
        {inner}
      </section>
    )

  const magCells: ReactElement[] = []
  if (data.why?.magnitude !== undefined) {
    magCells.push(
      <div className="zodiac-hall__na-mag-cell" key="magnitude">
        <span className="zodiac-hall__na-mag-k">{text.magnitude}</span>
        <span className="zodiac-hall__na-mag-v">{data.why.magnitude}<small>{text.ofTen}</small></span>
      </div>
    )
  }
  if (data.why?.systemic !== undefined) {
    magCells.push(
      <div className="zodiac-hall__na-mag-cell" key="systemic">
        <span className="zodiac-hall__na-mag-k">{text.systemic}</span>
        <span className="zodiac-hall__na-mag-v">{data.why.systemic ? text.yes : text.no}</span>
      </div>
    )
  }
  if (data.why?.sensitivity !== undefined) {
    const word = data.why.sensitivity === 'high' ? text.high : data.why.sensitivity === 'low' ? text.low : text.medium
    magCells.push(
      <div className="zodiac-hall__na-mag-cell" key="sensitivity">
        <span className="zodiac-hall__na-mag-k">{text.sensitivity}</span>
        <span className="zodiac-hall__na-mag-v">{word}</span>
      </div>
    )
  }
  const whyBlock = magCells.length === 0 ? null : (
    <section className="zodiac-hall__na-block">
      <h3 className="zodiac-hall__na-label">{text.why}</h3>
      {magCells.length === 0 ? null : <div className="zodiac-hall__na-mag">{magCells}</div>}
    </section>
  )

  const scoring = data.scoring
  const scoringOpen = props.openFold === 'scoring'
  const scoringBlock = scoring === undefined || scoring.questions.length === 0 ? null : (
    <CollapsibleGroup
      metaKey={`${KEY}.naScoringCount`}
      metaParams={{ count: String(scoring.questions.length + scoring.gates.length) }}
      onOpenChange={(next) => { if (next !== scoringOpen) props.onToggleFold?.('scoring') }}
      open={scoringOpen}
      resolveText={props.resolveText}
      titleKey={`${KEY}.naScoringTitle`}
    >
        <>
          <div className="zodiac-hall__na-qa">
            {scoring.questions.map((question, index) => {
              const open = openScoring === question.id
              return (
                <div className="zodiac-hall__na-qa-item" data-open={open} key={question.id}>
                  <button
                    aria-expanded={open}
                    className="zodiac-hall__na-qa-head"
                    onClick={() => setOpenScoring(open ? null : question.id)}
                    type="button"
                  >
                    <span className="zodiac-hall__na-qa-n">{index + 1}</span>
                    <span className="zodiac-hall__na-qa-q">
                      {question.name}
                      {question.mismatch === true ? <span className="zodiac-hall__na-warn">{text.mismatchLabel}</span> : null}
                    </span>
                    <span className="zodiac-hall__na-chev">{open ? '⌄' : '›'}</span>
                  </button>
                  {open ? (
                    <div className="zodiac-hall__na-qa-more">
                      <div>
                        <div className="zodiac-hall__na-qa-label">{text.qaAnswer}</div>
                        <p className="zodiac-hall__na-qa-text">{question.answer}</p>
                      </div>
                      {question.parsed === undefined ? null : (
                        <div>
                          <div className="zodiac-hall__na-qa-label">{text.parsedLabel}</div>
                          <p className="zodiac-hall__na-qa-text">{question.parsed}</p>
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
          {scoring.gates.length === 0 ? null : (
            <div className="zodiac-hall__na-gates">
              <div className="zodiac-hall__na-qa-label">{text.gateTitle}</div>
              {scoring.gates.map((gate) => (
                <div className="zodiac-hall__na-gate" key={gate.name}>
                  <span className="zodiac-hall__na-gate-name">{gate.name}</span>
                  <span className={gate.pass ? 'zodiac-hall__na-gate-ok' : 'zodiac-hall__na-gate-no'}>{gate.pass ? text.gatePass : text.gateFail}</span>
                  {gate.magnitude === undefined ? null : <span className="zodiac-hall__na-gate-mag">{text.magnitude} {gate.magnitude}</span>}
                </div>
              ))}
            </div>
          )}
        </>
    </CollapsibleGroup>
  )

  const audienceBlock = data.audienceText === undefined ? null : section(
    text.audienceTitle,
    <p className="zodiac-hall__na-text">{data.audienceText}</p>
  )

  const economicBlock = data.economicImpactText === undefined ? null : section(
    text.economicTitle,
    <p className="zodiac-hall__na-text">{data.economicImpactText}</p>
  )

  const extracted = data.extracted
  const extractedRows: ReactElement[] = []
  if (extracted?.eventKind !== undefined) {
    extractedRows.push(<div className="kv" key="kind"><dt className="kv__k">{text.eventKind}</dt><dd className="kv__v">{extracted.eventKind}</dd></div>)
  }
  if (extracted?.entities !== undefined && extracted.entities.length > 0) {
    extractedRows.push(
      <div className="kv" key="entities">
        <dt className="kv__k">{text.entities}</dt>
        <dd className="kv__v">{extracted.entities.map((name) => <i className="zodiac-hall__na-tag" key={name}>{name}</i>)}</dd>
      </div>
    )
  }
  if (extracted?.quotes !== undefined && extracted.quotes.length > 0) {
    extractedRows.push(
      <div className="kv" key="quotes">
        <dt className="kv__k">{text.quotes}</dt>
        <dd className="kv__v">{extracted.quotes.map((quote) => <q key={quote}>{quote}</q>)}</dd>
      </div>
    )
  }
  const extractedBlock = extractedRows.length === 0 ? null : section(
    text.extractedTitle,
    <dl className="zodiac-hall__na-kv">{extractedRows}</dl>
  )

  const checks = (data.checks ?? []).filter((check) => check.effect !== 'unrelated')
  const readsBlock = section(
    text.reads,
    checks.length === 0 ? null : (
      <ul className="zodiac-hall__na-reads">
        {checks.map((check) => (
          <li key={`${check.label}:${check.value}`}>
            {check.label}{text.sepColon}{check.value}
            {check.observedAt === undefined ? null : <span className="zodiac-hall__na-when"> · {check.observedAt}</span>}
          </li>
        ))}
      </ul>
    )
  )

  // 只给结论：要转 / 不转；不再读「深评包落没落」那个事实。
  const deepBlock = data.deepReview === undefined ? null : section(
    text.deepReviewTitle,
    <>
      <p className="zodiac-hall__na-deep-state">{data.deepReview.transfer ? text.deepReviewYes : text.deepReviewNo}</p>
      {data.deepReview.transfer && data.deepReview.reason !== undefined
        ? <p className="zodiac-hall__na-deep">{data.deepReview.reason}</p>
        : null}
    </>
  )

  const questions = data.io ?? []
  const qaOpen = props.openFold === 'qa'
  const qaBlock = questions.length === 0 ? null : (
    <CollapsibleGroup
      metaKey={`${KEY}.naQaCount`}
      metaParams={{ count: String(questions.length) }}
      onOpenChange={(next) => { if (next !== qaOpen) props.onToggleFold?.('qa') }}
      open={qaOpen}
      resolveText={props.resolveText}
      titleKey={`${KEY}.naQaTitle`}
    >
      {(
        <div className="zodiac-hall__na-qa">
          {questions.map((question) => {
            const open = openQuestion === question.index
            return (
              <div className="zodiac-hall__na-qa-item" data-open={open} key={question.index}>
                <button
                  aria-expanded={open}
                  className="zodiac-hall__na-qa-head"
                  onClick={() => setOpenQuestion(open ? null : question.index)}
                  type="button"
                >
                  <span className="zodiac-hall__na-qa-n">{question.index}</span>
                  <span className="zodiac-hall__na-qa-q">{question.name}</span>
                  <span className="zodiac-hall__na-chev">{open ? '⌄' : '›'}</span>
                </button>
                {open ? (
                  <div className="zodiac-hall__na-qa-more">
                    {question.ask === undefined ? null : (
                      <div>
                        <div className="zodiac-hall__na-qa-label">{text.qaAsk}</div>
                        <p className="zodiac-hall__na-qa-text">{question.ask}</p>
                      </div>
                    )}
                    <div>
                      <div className="zodiac-hall__na-qa-label">{text.qaAnswer}</div>
                      <p className="zodiac-hall__na-qa-text">{question.answer}</p>
                    </div>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}
    </CollapsibleGroup>
  )

  const meta = data.meta
  const metaRows: Array<Readonly<{ label: string; value: string }>> = []
  if (meta !== undefined) {
    const push = (label: string, value: string | undefined): void => {
      if (value !== undefined && value !== '') metaRows.push({ label, value })
    }
    push(text.metaAsOf, meta.asOf ?? text.missingField)
    push(text.metaFacts, meta.facts === undefined ? undefined : `${meta.facts} ${text.factsUnit}`)
    push(text.metaEvidence, meta.evidence === undefined ? undefined : `${meta.evidence} ${text.evidenceUnit}`)
    push(text.metaModel, meta.model ?? text.missingField)
    push(text.metaCalls, meta.calls === undefined ? `${text.missingField}` : `${meta.calls} ${text.callsUnit}`)
    push(text.metaTrigger, meta.triggerReason)
    const basis = [meta.triggerSignal, meta.triggerSeverity === undefined ? undefined : `${text.severity} ${meta.triggerSeverity}`,
      meta.triggerMagnitude === undefined ? undefined : `${text.magnitude} ${meta.triggerMagnitude}`].filter((part) => part !== undefined)
    push(text.triggerSignal, basis.length === 0 ? undefined : basis.join(text.sepDot))
  }
  const metaOpen = props.openFold === 'meta'
  const usageRows: Array<Readonly<{ label: string; value: string }>> = []
  if (meta?.tokens !== undefined) {
    const total = meta.tokens.input !== undefined && meta.tokens.output !== undefined
      ? formatTokenCount(meta.tokens.input + meta.tokens.output)
      : undefined
    if (total !== undefined) usageRows.push({ label: text.metaUsage, value: `${total} tok` })
    if (meta.tokens.input !== undefined) usageRows.push({ label: text.metaInput, value: `${formatTokenCount(meta.tokens.input)} tok` })
    if (meta.tokens.output !== undefined) usageRows.push({ label: text.metaOutput, value: `${formatTokenCount(meta.tokens.output)} tok` })
    if (meta.tokens.cached !== undefined) usageRows.push({ label: text.metaCached, value: `${formatTokenCount(meta.tokens.cached)} tok` })
  }
  const dataRows: Array<Readonly<{ label: string; value: string }>> = []
  if (meta !== undefined) {
    const push = (label: string, value: string | undefined): void => {
      if (value !== undefined && value !== '') dataRows.push({ label, value })
    }
    push(text.metaFacts, meta.facts === undefined ? undefined : `${meta.facts} ${text.factsUnit}`)
    push(text.metaEvidence, meta.evidence === undefined ? undefined : `${meta.evidence} ${text.evidenceUnit}`)
    push(text.caveats, meta.caveats === undefined ? undefined : `${meta.caveats} ${text.factsUnit}`)
    push(text.sources, meta.sources === undefined ? undefined : `${meta.sources} ${text.factsUnit}`)
    push(text.metaMissing, meta.missingDomains === undefined || meta.missingDomains.length === 0 ? undefined : meta.missingDomains.join(text.listSeparator))
  }
  const dataOpen = props.openFold === 'data'
  const dataBlock = (
    <CollapsibleGroup
      metaText={String(dataRows.length)}
      onOpenChange={(next) => { if (next !== dataOpen) props.onToggleFold?.('data') }}
      open={dataOpen}
      resolveText={props.resolveText}
      titleKey={`${KEY}.naDataTitle`}
    >
      {dataRows.length === 0 ? <p className="zodiac-hall__na-empty">{text.emptyGroup}</p> : (
        <dl className="zodiac-hall__na-meta">
          {dataRows.map((row) => (
            <div className="zodiac-hall__na-meta-row" key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </CollapsibleGroup>
  )

  // 「这次怎么跑了」是常驻分组：缺项写「未记录 · 字段未落」，整组不消失。
  const metaBlock = (
    <CollapsibleGroup
      metaText={String(metaRows.length + usageRows.length)}
      onOpenChange={(next) => { if (next !== metaOpen) props.onToggleFold?.('meta') }}
      open={metaOpen}
      resolveText={props.resolveText}
      titleKey={`${KEY}.naMetaTitle`}
    >
      {metaRows.length === 0 && usageRows.length === 0 ? <p className="zodiac-hall__na-empty">{text.emptyGroup}</p> : (
        <dl className="zodiac-hall__na-meta">
          {[...metaRows, ...usageRows].map((row) => (
            <div className="zodiac-hall__na-meta-row" key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </CollapsibleGroup>
  )

  if (data.object === undefined && data.verdict === undefined) {
    return <div className="zodiac-hall__na-scope"><p className="zodiac-hall__na-empty">{text.emptyAll}</p></div>
  }

  return (
    <div className="zodiac-hall__na-scope">
      {(
        <section className="zodiac-hall__na-hero">
          {data.object === undefined ? null : (
            <h2 className="zodiac-hall__na-object">
              {data.object.url === undefined
                ? data.object.title
                : <a href={data.object.url} rel="noreferrer" target="_blank">{data.object.title}</a>}
            </h2>
          )}
          {data.verdict === undefined ? null : <p className="zodiac-hall__na-verdict">{data.verdict.line}</p>}
          {data.object?.meta === undefined ? null : <p className="zodiac-hall__na-meta-line">{data.object.meta}</p>}
        </section>
      )}

      {whyBlock}
      {scoringBlock}
      {audienceBlock}
      {economicBlock}
      {section(text.what, data.whatText === undefined ? null : <p className="zodiac-hall__na-text">{data.whatText}</p>)}
      {extractedBlock}
      {section(text.transmission, data.transmission === undefined ? null : <p className="zodiac-hall__na-text">{data.transmission}</p>)}
      {readsBlock}
      {section(text.invalidation, data.invalidationText === undefined ? null : <p className="zodiac-hall__na-text">{data.invalidationText}</p>)}
      {deepBlock}
      {qaBlock}
      {dataBlock}
      {metaBlock}
    </div>
  )
}
