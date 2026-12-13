import { useState } from 'react'
import type { ReactElement } from 'react'

import type { WorkLogTokens } from '../../../../../service/intelligence/store/workLogReader'
import { formatTokenCount } from '../zodiacHallUsage'
import './newsAnalysisDetail.css'

/**
 * 申猴 · 新闻分析详情页（用户 2026-12-13 定稿，原型 v2）。
 *
 * 三条边界，写在组件头上防止后来人再长一套：
 * 1. **只吃数据，不吃入口上下文**：入参就是投影给出的那一个对象；不读 location、不认「这是殿
 *    还是申猴列表」，也不 import 任何入口壳（守卫用例会红）；
 * 2. **缺就整块不画**：任何一块字段缺席就不渲染，不写「暂无」「未写明」，不留空标题、不留空行；
 * 3. **不印内部东西**：各种运行号与条目标识、三个版本号、失败码与重试计数，一律不上屏
 *    （守卫用例扫源码）。
 *
 * 顺序：结论头 → 量级三字段 → 这条新闻是什么 → 传导 → 读数核对 → 什么情况下这个看法会变 →
 * 已转深评 →（折叠）原始问答 →（折叠）这次怎么跑了。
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
  caveats?: number
  sources?: number
  model?: string
  calls?: number
  tokens?: WorkLogTokens
  triggerReason?: string
}>

export type NewsAnalysisDetailData = Readonly<{
  verdict?: Readonly<{ line: string; sentence?: string }>
  object?: Readonly<{ title: string; meta?: string; url?: string }>
  /** GDELT 三字段 + 谁最关心；缺哪项不画哪项，三项全缺整块不画。 */
  why?: Readonly<{
    magnitude?: number
    systemic?: boolean
    sensitivity?: 'high' | 'medium' | 'low'
    audience?: string
  }>
  whatText?: string
  transmission?: string
  checks?: readonly NewsAnalysisCheck[]
  invalidationText?: string
  /** 已转深评：没转就没有这个字段。 */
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
  qaTitle: string
  qaCount: string
  qaAsk: string
  qaAnswer: string
  metaTitle: string
  metaAsOf: string
  metaFacts: string
  metaEvidence: string
  metaModel: string
  metaCalls: string
  metaUsage: string
  metaInput: string
  metaOutput: string
  metaCached: string
  metaTrigger: string
  factsUnit: string
  evidenceUnit: string
  callsUnit: string
}>

export function NewsAnalysisDetailContent(props: Readonly<{
  data: NewsAnalysisDetailData
  text: NewsAnalysisDetailText
  /** 展开哪一处折叠；宿主管状态，组件不自持（两处入口各自记）。 */
  openFold?: 'qa' | 'meta' | null
  onToggleFold?: (fold: 'qa' | 'meta') => void
}>): ReactElement {
  const { data, text } = props
  const [openQuestion, setOpenQuestion] = useState<number | null>(null)

  const section = (label: string, inner: ReactElement | null, count?: string): ReactElement | null =>
    inner === null ? null : (
      <section className="zodiac-hall__na-block">
        <h3 className="zodiac-hall__na-label">{label}{count === undefined ? null : <span className="zodiac-hall__na-count">{count}</span>}</h3>
        {inner}
      </section>
    )

  // 结论行本身已写「谁最关心」时不重复一遍；没有结论行才在量级块里补受众。
  const audienceLine = data.why?.audience === undefined || data.verdict !== undefined ? null : (
    <p className="zodiac-hall__na-audience">{data.why.audience}</p>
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
  const whyBlock = magCells.length === 0 && audienceLine === null ? null : (
    <section className="zodiac-hall__na-block">
      <h3 className="zodiac-hall__na-label">{text.why}</h3>
      {magCells.length === 0 ? null : <div className="zodiac-hall__na-mag">{magCells}</div>}
      {audienceLine}
    </section>
  )

  const checks = (data.checks ?? []).filter((check) => check.effect !== 'unrelated')
  const readsBlock = section(
    text.reads,
    checks.length === 0 ? null : (
      <ul className="zodiac-hall__na-reads">
        {checks.map((check) => (
          <li key={`${check.label}:${check.value}`}>
            {check.label}：{check.value}
            {check.observedAt === undefined ? null : <span className="zodiac-hall__na-when"> · {check.observedAt}</span>}
          </li>
        ))}
      </ul>
    )
  )

  const deepBlock = data.deepReview?.transfer === true ? section(
    text.deepReviewTitle,
    data.deepReview.reason === undefined ? null : <p className="zodiac-hall__na-deep">{data.deepReview.reason}</p>
  ) : null

  const questions = data.io ?? []
  const qaOpen = props.openFold === 'qa'
  const qaBlock = questions.length === 0 ? null : (
    <section className="zodiac-hall__na-fold">
      <button
        aria-expanded={qaOpen}
        className="zodiac-hall__na-fold-head"
        onClick={() => props.onToggleFold?.('qa')}
        type="button"
      >
        {text.qaTitle}
        <span className="zodiac-hall__na-count">{text.qaCount.replace('{count}', String(questions.length))}</span>
        <span className="zodiac-hall__na-chev">{qaOpen ? '⌄' : '›'}</span>
      </button>
      {qaOpen ? (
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
      ) : null}
    </section>
  )

  const meta = data.meta
  const metaRows: Array<Readonly<{ label: string; value: string }>> = []
  if (meta !== undefined) {
    const push = (label: string, value: string | undefined): void => {
      if (value !== undefined && value !== '') metaRows.push({ label, value })
    }
    push(text.metaAsOf, meta.asOf)
    push(text.metaFacts, meta.facts === undefined ? undefined : `${meta.facts} ${text.factsUnit}`)
    push(text.metaEvidence, meta.evidence === undefined ? undefined : `${meta.evidence} ${text.evidenceUnit}`)
    push(text.metaModel, meta.model)
    push(text.metaCalls, meta.calls === undefined ? undefined : `${meta.calls} ${text.callsUnit}`)
    push(text.metaTrigger, meta.triggerReason)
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
  const metaBlock = metaRows.length === 0 && usageRows.length === 0 ? null : (
    <section className="zodiac-hall__na-fold">
      <button
        aria-expanded={metaOpen}
        className="zodiac-hall__na-fold-head"
        onClick={() => props.onToggleFold?.('meta')}
        type="button"
      >
        {text.metaTitle}
        <span className="zodiac-hall__na-chev">{metaOpen ? '⌄' : '›'}</span>
      </button>
      {metaOpen ? (
        <dl className="zodiac-hall__na-meta">
          {[...metaRows, ...usageRows].map((row) => (
            <div className="zodiac-hall__na-meta-row" key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  )

  return (
    <>
      {data.object === undefined && data.verdict === undefined ? null : (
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
      {section(text.what, data.whatText === undefined ? null : <p className="zodiac-hall__na-text">{data.whatText}</p>)}
      {section(text.transmission, data.transmission === undefined ? null : <p className="zodiac-hall__na-text">{data.transmission}</p>)}
      {readsBlock}
      {section(text.invalidation, data.invalidationText === undefined ? null : <p className="zodiac-hall__na-text">{data.invalidationText}</p>)}
      {deepBlock}
      {qaBlock}
      {metaBlock}
    </>
  )
}
