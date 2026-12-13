import type { ReactElement } from 'react'

import type { WorkLogTokens } from '../../../../../service/intelligence/store/workLogReader'
import { formatTokenCount } from '../zodiacHallUsage'
import './newsAnalysisDetail.css'

/**
 * 申猴 · 新闻分析内容页（用户 2026-12-12：殿抽屉与申猴自己的列表抽屉**共用这一份**）。
 *
 * 三条边界，写在组件头上防止后来人再长一套：
 * 1. **只吃数据，不吃入口上下文**：入参就是读口给出的那一个对象；不读 props.location、
 *    不认「这是殿还是申猴列表」，也不 import 任何入口壳（守卫用例会红）；
 * 2. **缺就整块不画**：任何一块字段缺席就不渲染，不写「暂无」「未写明」，不留空标题；
 * 3. **顺序固定**：结论 → 对象 → 为什么值得分析 → 这条新闻是什么 → 传导 → 印证/否证 →
 *    作废 → 缺口 →（折叠）这次用了什么。技术元数据只在折叠里。
 */
export type NewsAnalysisCheck = Readonly<{
  effect: 'supports' | 'contradicts' | 'unrelated'
  label: string
  value: string
  observedAt?: string
}>

export type NewsAnalysisMeta = Readonly<{
  asOf?: string
  facts?: number
  evidence?: number
  missingDomains?: readonly string[]
  model?: string
  calls?: number
  tokens?: WorkLogTokens
  triggerReason?: string
}>

export type NewsAnalysisDetailData = Readonly<{
  /** 结论与对象都可以缺席：投影拿不到就不画那一块，不补空行。 */
  verdict?: Readonly<{ line: string; sentence?: string }>
  object?: Readonly<{ title: string; meta?: string; url?: string }>
  /** 为什么值得分析：只两行（用户 2026-12-12）——「强度 N/5 · 依据 …」与「给 …」；理由行砍掉，怕与「这条新闻是什么」同义。 */
  why?: Readonly<{ strength?: number; strengthReason?: string; audience?: string }>
  whatText?: string
  transmission?: string
  checks?: readonly NewsAnalysisCheck[]
  invalidationText?: string
  /** 现在恒空（运行侧写死），块先不画；接上缺口计算再启用。 */
  gaps?: readonly string[]
  meta?: NewsAnalysisMeta
}>

export type NewsAnalysisDetailText = Readonly<{
  why: string
  whyReason: string
  whyStrength: string
  whyAudience: string
  what: string
  transmission: string
  supports: string
  contradicts: string
  invalidation: string
  gaps: string
  metaTitle: string
  metaAsOf: string
  metaFacts: string
  metaEvidence: string
  metaMissing: string
  metaModel: string
  metaCalls: string
  metaTokens: string
  metaTrigger: string
  factsUnit: string
  evidenceUnit: string
  callsUnit: string
}>

const joinUnits = (value: number, unit: string, language: 'zh' | 'en'): string =>
  language === 'en' ? `${value} ${unit}` : `${value} ${unit}`

export function NewsAnalysisDetailContent(props: Readonly<{
  data: NewsAnalysisDetailData
  text: NewsAnalysisDetailText
  language: 'zh' | 'en'
  /** 折叠区是否展开：交给宿主（两处入口各自记状态），组件本身不存。 */
  metaOpen?: boolean
  onToggleMeta?: () => void
}>): ReactElement {
  const { data, text, language } = props
  const block = (label: string, inner: ReactElement | null): ReactElement | null =>
    inner === null ? null : (
      <section className="zodiac-hall__na-block">
        <h3 className="zodiac-hall__na-label">{label}</h3>
        {inner}
      </section>
    )

  // 依据行：强度与依据必须同时有（只写「强度 3/5」等于把结论抄一遍）；audience 单独一行。
  const whyLines: string[] = []
  if (data.why?.strength !== undefined && data.why.strengthReason !== undefined) {
    whyLines.push(data.why.strengthReason === '' ? '' : `${text.whyStrength} ${data.why.strength}/5 · ${data.why.strengthReason}`)
  }
  if (data.why?.audience !== undefined && data.why.audience !== '') {
    whyLines.push(`${text.whyAudience} ${data.why.audience}`)
  }
  const why = whyLines.filter((line) => line !== '')

  const checks = (data.checks ?? []).filter((check) => check.effect !== 'unrelated')
  const supports = checks.filter((check) => check.effect === 'supports')
  const contradicts = checks.filter((check) => check.effect === 'contradicts')

  const reads = (kind: 'supports' | 'contradicts', rows: readonly NewsAnalysisCheck[]): ReactElement | null =>
    rows.length === 0 ? null : (
      <div>
        <span className="zodiac-hall__na-kind">{kind === 'supports' ? text.supports : text.contradicts}</span>
        <ul className="zodiac-hall__na-list">
          {rows.map((row) => (
            <li key={`${kind}:${row.label}:${row.value}`}>
              {row.label}：{row.value}
              {row.observedAt === undefined ? null : <span className="zodiac-hall__na-when"> · {row.observedAt}</span>}
            </li>
          ))}
        </ul>
      </div>
    )

  const meta = data.meta
  const metaRows: Array<Readonly<{ label: string; value: string }>> = []
  if (meta !== undefined) {
    const push = (label: string, value: string | undefined): void => {
      if (value !== undefined && value !== '') metaRows.push({ label, value })
    }
    push(text.metaAsOf, meta.asOf)
    push(text.metaFacts, meta.facts === undefined ? undefined : joinUnits(meta.facts, text.factsUnit, language))
    push(text.metaEvidence, meta.evidence === undefined ? undefined : joinUnits(meta.evidence, text.evidenceUnit, language))
    push(text.metaMissing, meta.missingDomains === undefined || meta.missingDomains.length === 0 ? undefined : meta.missingDomains.join('、'))
    push(text.metaModel, meta.model)
    push(text.metaCalls, meta.calls === undefined ? undefined : joinUnits(meta.calls, text.callsUnit, language))
    push(text.metaTokens, meta.tokens?.input === undefined || meta.tokens.output === undefined
      ? undefined
      : `${formatTokenCount(meta.tokens.input + meta.tokens.output)} tok`)
    push(text.metaTrigger, meta.triggerReason)
  }

  return (
    <>
      {data.verdict === undefined ? null : (
        <section className="zodiac-hall__na-block">
          <span className="zodiac-hall__na-verdict">{data.verdict.line}</span>
          {data.verdict.sentence === undefined ? null : <p className="zodiac-hall__na-sentence">{data.verdict.sentence}</p>}
        </section>
      )}

      {data.object === undefined ? null : (
        <section className="zodiac-hall__na-block">
          {data.object.url === undefined
            ? <p className="zodiac-hall__na-object">{data.object.title}</p>
            : <p className="zodiac-hall__na-object"><a href={data.object.url} rel="noreferrer" target="_blank">{data.object.title}</a></p>}
          {data.object.meta === undefined ? null : <p className="zodiac-hall__na-meta">{data.object.meta}</p>}
        </section>
      )}

      {why.length === 0 ? null : (
        <section className="zodiac-hall__na-block">
          <h3 className="zodiac-hall__na-label">{text.why}</h3>
          {why.map((line) => <p className="zodiac-hall__na-why-line" key={line}>{line}</p>)}
        </section>
      )}

      {block(text.what, data.whatText === undefined ? null : <p className="zodiac-hall__na-text">{data.whatText}</p>)}
      {block(text.transmission, data.transmission === undefined ? null : <p className="zodiac-hall__na-text">{data.transmission}</p>)}

      {supports.length === 0 && contradicts.length === 0 ? null : (
        <section className="zodiac-hall__na-block">
          <div className="zodiac-hall__na-reads">
            {reads('supports', supports)}
            {reads('contradicts', contradicts)}
          </div>
        </section>
      )}

      {block(text.invalidation, data.invalidationText === undefined ? null : <p className="zodiac-hall__na-text">{data.invalidationText}</p>)}

      {/* 缺口块暂不画：运行侧现在恒 gaps: []，缺口计算未实现（用户 2026-12-12）；接上后再按原型补。 */}

      {metaRows.length === 0 ? null : (
        <section className="zodiac-hall__na-meta-block">
          <button
            aria-expanded={props.metaOpen === true}
            className="zodiac-hall__na-meta-head"
            onClick={props.onToggleMeta}
            type="button"
          >
            {text.metaTitle}
          </button>
          {props.metaOpen === true ? (
            <dl className="zodiac-hall__na-meta-rows">
              {metaRows.map((row) => (
                <div className="zodiac-hall__na-meta-row" key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>
      )}
    </>
  )
}
