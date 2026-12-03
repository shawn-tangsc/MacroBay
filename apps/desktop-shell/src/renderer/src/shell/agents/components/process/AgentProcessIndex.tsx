import { StatusPill } from '@platform/ui/components/status-pill'

import type { AgentProcessRow } from './agentProcessViewModel'

type AgentProcessIndexProps = {
  rows: readonly AgentProcessRow[]
  selectedSeq: number | null
  onSelect: (seq: number) => void
  resolveText: (key: string) => string
  /** 索引栏标题与计数（数据值，不是句子）。 */
  label: string
  countLabel: string
}

/**
 * 过程流左侧索引：一步一行（步号 + 做了什么 + 状态）。
 *
 * 两条写法照任务中心列表：整行是一个 `<button>`（行里只有一个结果，所以整行可点），
 * 选中用 `aria-current` 告诉读屏，不只靠底色；状态词用 `StatusPill`，不用自绘色块——
 * 色块只有颜色一个通道，灰度与红绿色盲下分不开。
 */
export default function AgentProcessIndex({
  rows,
  selectedSeq,
  onSelect,
  resolveText,
  label,
  countLabel
}: AgentProcessIndexProps): React.ReactElement {
  return (
    <aside className="agent-process__index">
      <header className="agent-process__index-header">
        <strong>{label}</strong>
        <small>{countLabel}</small>
      </header>
      <div className="agent-process__rows">
        {rows.map((row) => {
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
              </span>
              {row.status === null ? null : (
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
