import type { ReactElement } from 'react'

import type { FearGreedDetailRow, FearGreedDetailView } from './fearGreedDetailModel'
import { FEAR_GREED_DETAIL_KEY } from './fearGreedDetailModel'
import './fearGreedDetail.css'

/**
 * 殿详情抽屉里「寅虎 · 情绪交易所 · 情绪研判」的内容区（用户 2026-12-12 批准 1:1 实现原型）。
 *
 * 与原型逐值对齐：四块顺序（结论 → 读数 → 依据 → 失效条件）、块距 12px、标签 11px、
 * 数值 28px、行 grid 96/1fr/auto、每行时点各自带。样式全在 `fearGreedDetail.css`。
 * 文案只认键与参数：组件里没有一个读者能看见的字面量；没有的数据不画，不写「暂无」。
 */
export type FearGreedDetailBodyProps = Readonly<{
  view: FearGreedDetailView
  /** 文案解析（键 + 参数替换）。 */
  resolveText: (key: string, params?: Record<string, string | number>) => string
  /** 时刻格式化：按读者时区走统一格式化，组件不自己拼日期。 */
  formatInstant: (iso: string) => string
}>

const LABEL = FEAR_GREED_DETAIL_KEY

/**
 * 参数替换：`params` 里以 `pages.` 开头的字符串是**键**（例如上一档/这一档的档位词），
 * 先解析成词再交给模板——模型层不拼中文，模板层也不认识键。
 */
function resolvedParams(
  params: FearGreedDetailRow['params'],
  resolveText: FearGreedDetailBodyProps['resolveText']
): Record<string, string | number> | undefined {
  if (params === undefined) return undefined
  const out: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(params)) {
    out[name] = typeof value === 'string' && value.startsWith('pages.') ? resolveText(value) : value
  }
  return out
}

/** 模板占位替换：宿主解析器不认 `{name}` 时就地补一次；已经替换过的文本不会被二次改动。 */
function applyParams(text: string, params: Record<string, string | number> | undefined): string {
  if (params === undefined) return text
  return Object.entries(params).reduce((acc, [name, value]) => acc.split(`{${name}}`).join(String(value)), text)
}

function Rows(props: Readonly<{
  rows: readonly FearGreedDetailRow[]
  resolveText: FearGreedDetailBodyProps['resolveText']
  formatInstant: FearGreedDetailBodyProps['formatInstant']
}>): ReactElement {
  return (
    <>
      {props.rows.map((row, index) => (
        <div
          className={row.strong === true ? 'fear-greed-detail__row fear-greed-detail__row--strong' : 'fear-greed-detail__row'}
          key={`${row.labelKey}:${index}`}
        >
          <span className="fear-greed-detail__k">{props.resolveText(row.labelKey)}</span>
          <span className="fear-greed-detail__v">{applyParams(props.resolveText(row.valueKey, resolvedParams(row.params, props.resolveText)), resolvedParams(row.params, props.resolveText))}</span>
          <span className="fear-greed-detail__t">{row.observedAt === undefined ? '' : props.formatInstant(row.observedAt)}</span>
        </div>
      ))}
    </>
  )
}

export function FearGreedDetailBody(props: FearGreedDetailBodyProps): ReactElement {
  const { view, resolveText, formatInstant } = props
  return (
    <div className="fear-greed-detail">
      {view.currentState === undefined ? (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.conclusion`)}</h3>
          <div className="fear-greed-detail__verdict">
            <span className="fear-greed-detail__score">{view.verdict.score}</span>
            <span className="fear-greed-detail__unit">{resolveText(`${LABEL}.unit`)}</span>
            {view.verdict.bandKey === undefined ? null : (
              <span className="fear-greed-detail__band">{resolveText(view.verdict.bandKey)}</span>
            )}
          </div>
          {view.verdict.directionKey === undefined ? null : (
            <div className="fear-greed-detail__direction">
              <span className="fear-greed-detail__k">{resolveText(`${LABEL}.direction`)}</span>
              <span className="fear-greed-detail__v">{resolveText(view.verdict.directionKey)}</span>
            </div>
          )}
          {view.verdict.judgement === undefined ? null : (
            <p className="fear-greed-detail__say">{view.verdict.judgement}</p>
          )}
        </section>
      ) : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.currentState`)}</h3>
          <Rows rows={view.currentState} resolveText={resolveText} formatInstant={formatInstant} />
        </section>
      )}

      {view.readings.length === 0 ? null : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">
            <span>{resolveText(`${LABEL}.readings`)}</span>
            {view.readingsObservedAt === undefined ? null : (
              <span className="fear-greed-detail__time">{resolveText(`${LABEL}.observedAt`)} {formatInstant(view.readingsObservedAt)}</span>
            )}
          </h3>
          <Rows rows={view.readings} resolveText={resolveText} formatInstant={formatInstant} />
        </section>
      )}

      {view.evidence.length === 0 ? null : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.evidence`)}</h3>
          <Rows rows={view.evidence} resolveText={resolveText} formatInstant={formatInstant} />
        </section>
      )}

      {view.invalidation === undefined ? null : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.invalidation`)}</h3>
          <p className="fear-greed-detail__invalidation">{view.invalidation}</p>
        </section>
      )}
    </div>
  )
}
