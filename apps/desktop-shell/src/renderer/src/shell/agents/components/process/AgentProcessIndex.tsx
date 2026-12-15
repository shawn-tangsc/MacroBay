import { StatusPill, type StatusPillTone } from '@platform/ui/components/status-pill'
import { LoadingState } from '@platform/ui/components/loading'

import type { AgentProcessRow } from './agentProcessViewModel'
import type { AgentProcessApprovalState, AgentProcessTimelineItem } from './agentProcessTimeline'

/** 审批状态 → 档位。等待是「请你动手」，超时是「没人处理」，两者都不是「被拒」。 */
const APPROVAL_TONE = {
  waiting: 'warn',
  allow: 'ok',
  deny: 'bad',
  timeout: 'warn'
} as const satisfies Record<string, StatusPillTone>

export type AgentProcessFoldView = {
  count: number
  status: 'loading' | 'ready' | 'failed'
  rows: readonly AgentProcessRow[]
}

type AgentProcessIndexProps = {
  items: readonly AgentProcessTimelineItem[]
  selectedSeq: number | null
  onSelect: (seq: number) => void
  resolveText: (key: string) => string
  label: string
  countLabel: string
  folds: Readonly<Record<string, AgentProcessFoldView>>
  expandedFolds: ReadonlySet<string>
  onToggleFold: (key: string, fromSeq: number, toSeq: number) => void
  /** 这一屏的句子从调用点进来，索引不自己拼人话。 */
  text: {
    unknownSummary: (count: number, types: string) => string
    folded: (count: number) => string
    expand: string
    collapse: string
    expandFailed: string
    callWithoutResult: string
    epochBreak: string
    loading: string
  }
}

function approvalPill(approval: AgentProcessApprovalState): { tone: StatusPillTone; labelKey: string } {
  if (approval.kind === 'waiting') {
    return { tone: APPROVAL_TONE.waiting, labelKey: 'processFlow.approval.waiting' }
  }
  if (approval.decision === 'allow') {
    return { tone: APPROVAL_TONE.allow, labelKey: 'processFlow.approval.approved' }
  }
  if (approval.decidedBy === 'timeout') {
    // 超时不等于读者拒绝：闭集里 `timeout` 就是为这一格加的，不许并进 deny。
    return { tone: APPROVAL_TONE.timeout, labelKey: 'processFlow.approval.timedOut' }
  }
  return { tone: APPROVAL_TONE.deny, labelKey: 'processFlow.approval.denied' }
}

/**
 * 过程流左侧索引：一步一行（步号 + 做了什么 + 状态），外加三种标记行：
 * 「运行时重启过」的分段线、「有 N 步不认识」、「已折起 · N 步」。
 *
 * 整行是一个 `<button>`（行里只有一个结果，整行可点），选中用 `aria-current` 告诉读屏；
 * 状态词用 `StatusPill`，不自绘色块（色块只有颜色一个通道）。
 */
export default function AgentProcessIndex({
  items,
  selectedSeq,
  onSelect,
  resolveText,
  label,
  countLabel,
  folds,
  expandedFolds,
  onToggleFold,
  text
}: AgentProcessIndexProps): React.ReactElement {
  return (
    <aside className="agent-process__index">
      <header className="agent-process__index-header">
        <strong className="agent-process__index-title">{label}</strong>
        <small>{countLabel}</small>
      </header>
      <div className="agent-process__rows">
        {items.map((item, index) => {
          if (item.type === 'epoch-break') {
            return (
              <div key={`epoch-break-${index}`} className="agent-process__marker">
                {text.epochBreak}
              </div>
            )
          }
          if (item.type === 'unknown-summary') {
            return (
              <div key={`unknown-${index}`} className="agent-process__marker">
                {text.unknownSummary(item.count, item.chunkTypes.join(' · '))}
              </div>
            )
          }
          if (item.type === 'folded') {
            const key = `${item.runtimeEpoch}:${item.fromSeq}-${item.toSeq}`
            const fold = folds[key]
            const expanded = expandedFolds.has(key)
            return (
              <div key={`fold-${key}`} className="agent-process__folded">
                {/* 头一行：这一行自己占一行；展开的原文是它的兄弟节点，排在下面整宽。 */}
                <div className="agent-process__folded-head">
                  <span>{text.folded(item.count)}</span>
                  <button
                    type="button"
                    className="agent-process__expand"
                    // 文字只说「展开/收起」这一半；读屏还要知道**当前**是哪种状态。
                    // `aria-controls` 不写：收起时目标不在 DOM 里，指向一个不存在的 id 是坏引用。
                    aria-expanded={expanded}
                    onClick={() => onToggleFold(key, item.fromSeq, item.toSeq)}>
                    {expanded ? text.collapse : text.expand}
                  </button>
                  {/* 折起展开是同一片区域的三种状态，同一时刻只有一种成立；每种都把自己那一半画出来，
                      没有哪一种是把已有内容藏掉。下面三条逐条留痕。 */}
                  {/* state-ternary: reviewed — 加载态本身就是要说的事实，原文还没来，没有内容被它藏起来 */}
                  {expanded && fold?.status === 'loading' ? (
                    <LoadingState label={text.loading} layout="inline" size="sm" />
                  ) : null}
                  {/* state-ternary: reviewed — 读失败在这一行就地说明「这一段读不到」，不是把原文换成空白 */}
                  {expanded && fold?.status === 'failed' ? (
                    <span className="agent-process__row-warning">{text.expandFailed}</span>
                  ) : null}
                </div>
                {/* 展开后原文必须真的出现：只把按钮换成「收起」而列表不动，就是假展开。 */}
                {/* state-ternary: reviewed — ready 才画原文，另外两态各自已画了加载与失败，不存在第三种静默 */}
                {expanded && fold?.status === 'ready' ? (
                  <div className="agent-process__folded-rows">
                    {fold.rows.map((expandedRow) => (
                      <button
                        key={`${key}-${expandedRow.seq}`}
                        type="button"
                        className="agent-process__row"
                        aria-current={expandedRow.seq === selectedSeq ? 'true' : undefined}
                        onClick={() => onSelect(expandedRow.seq)}>
                        <span className="agent-process__seq">#{expandedRow.seq}</span>
                        <span className="agent-process__row-text">
                          <strong>{resolveText(expandedRow.titleKey)}</strong>
                          {rowSubject(expandedRow, resolveText) === null ? null : (
                            <small>{rowSubject(expandedRow, resolveText)}</small>
                          )}
                        </span>
                        {expandedRow.status === null ? null : (
                          <StatusPill
                            tone={expandedRow.status.tone}
                            labelKey={expandedRow.status.labelKey}
                            resolveText={resolveText}
                          />
                        )}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )
          }
          const row = item.row
          const pill = item.approval === null ? null : approvalPill(item.approval)
          const subject = rowSubject(row, resolveText)
          return (
            <button
              key={`${row.runtimeEpoch}-${row.seq}`}
              type="button"
              className="agent-process__row"
              aria-current={row.seq === selectedSeq ? 'true' : undefined}
              onClick={() => onSelect(row.seq)}>
              <span className="agent-process__seq">#{row.seq}</span>
              <span className="agent-process__row-text">
                <strong>{resolveText(row.titleKey)}</strong>
                {subject === null ? null : <small>{subject}</small>}
                {item.callWithoutResult ? (
                  <small className="agent-process__row-warning">{text.callWithoutResult}</small>
                ) : null}
              </span>
              {pill !== null ? (
                <StatusPill tone={pill.tone} labelKey={pill.labelKey} resolveText={resolveText} />
              ) : row.status === null ? null : (
                <StatusPill tone={row.status.tone} labelKey={row.status.labelKey} resolveText={resolveText} />
              )}
            </button>
          )
        })}
      </div>
    </aside>
  )
}

/**
 * 标题后面那一行：有文案键就解析成句子（「读者发起」），有数据值就原样显示（工具名）；
 * 都没有就不画这一行——不写「未知」。
 */
function rowSubject(row: AgentProcessRow, resolveText: (key: string) => string): string | null {
  if (row.subjectKey !== null) {
    const resolved = resolveText(row.subjectKey)
    return resolved === '' ? null : resolved
  }
  return row.subject
}
