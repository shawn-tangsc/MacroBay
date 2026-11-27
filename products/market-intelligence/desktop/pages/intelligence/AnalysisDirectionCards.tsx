import { useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { localizeAnalysisMagnitudeUnits } from '../../../contracts/marketAnalysisReadableText'

import { analysisConclusionDirectionPolicy, analysisDirectionKey, localizedDirectionTerm } from './analysisConclusionDirectionPolicy'
import type { AnalysisDirectionsText } from './AnalysisDirectionsBlock'

/**
 * 三档方向卡片：一张一行三张并排，点哪张下面换哪张的理由。
 *
 * 为什么不是平台 `Tabs`：它的项只接受一个文案键（`ChoiceItem.labelKey`），装不下
 * 「彩色方向标签 + 灰色置信度」两段内容；卡面正是靠那枚标签读的（用户 2026-11-27：
 * 方向词复用列表里那套色板）。这里是**登记过的例外**（「组件表达不了」）：
 * 换回平台 Tabs 的代价是卡面只剩时间窗一行、方向与置信度只能塞进面板首行，三卡就不再是
 * 「一眼看到三档方向」；要两全，需要组件线给 Tabs 加一个接受节点/带 card 槽的变体。
 * 这一份因此自己维护 ARIA 与键盘：`tablist` / `tab` / `aria-selected` / `aria-controls`，
 * ←→ 即时切换、Home/End 到首尾，与平台 Tabs 的键盘口径一致。
 *
 * 默认选短期，且**每次打开都回到短期**：选择是视图状态，不是读者设置，不落 storage。
 */
const HORIZON_ORDER = ['short', 'medium', 'long'] as const

type DirectionRow = Readonly<{ horizon: string; direction: string; rationale: string; confidence: string }>

export function AnalysisDirectionCards({ directions, text }: Readonly<{
  directions: readonly DirectionRow[]
  text: AnalysisDirectionsText
}>): React.ReactElement | null {
  const language = useShellLanguage()
  const ordered = orderDirections(directions)
  const first = ordered[0]?.horizon ?? ''
  const [selected, setSelected] = useState(first)
  const baseId = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const current = ordered.find(row => row.horizon === selected) ?? ordered[0]
  if (!current) return null

  const tabId = (horizon: string): string => `${baseId}-tab-${horizon}`
  const panelId = `${baseId}-panel`
  const focus = (horizon: string): void => {
    listRef.current?.querySelector<HTMLButtonElement>(`#${CSS.escape(tabId(horizon))}`)?.focus()
  }
  const move = (from: number, delta: 1 | -1): void => {
    const next = ordered[(from + delta + ordered.length) % ordered.length]
    if (!next) return
    setSelected(next.horizon)
    focus(next.horizon)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number): void => {
    const last = ordered.length - 1
    if (event.key === 'ArrowRight') { event.preventDefault(); move(index, 1); return }
    if (event.key === 'ArrowLeft') { event.preventDefault(); move(index, -1); return }
    if (event.key === 'Home') { event.preventDefault(); setSelected(ordered[0]!.horizon); focus(ordered[0]!.horizon); return }
    if (event.key === 'End') { event.preventDefault(); setSelected(ordered[last]!.horizon); focus(ordered[last]!.horizon) }
  }

  return <section className="mi-analysis-direction-cards" aria-label={text.title}>
    <div className="mi-analysis-direction-cards__list" role="tablist" aria-label={text.title} ref={listRef}>
      {ordered.map((row, index) => {
        const key = analysisDirectionKey(row.direction)
        const active = row.horizon === current.horizon
        return <button
          aria-controls={panelId}
          aria-selected={active}
          className="mi-analysis-direction-cards__card"
          data-horizon={row.horizon}
          data-selected={active ? 'true' : 'false'}
          id={tabId(row.horizon)}
          key={row.horizon}
          onClick={() => setSelected(row.horizon)}
          onKeyDown={event => onKeyDown(event, index)}
          role="tab"
          style={key ? { '--mi-conclusion-direction': `var(${analysisConclusionDirectionPolicy.colorTokens[key]})` } as React.CSSProperties : undefined}
          tabIndex={active ? 0 : -1}
          type="button">
          <span className="mi-analysis-direction-cards__horizon">{text.horizons[row.horizon] ?? text.unknownHorizon}</span>
          <span className="mi-analysis-direction-cards__line">
            {/* 方向词复用列表里那套彩色标签：同一套色板，不另造颜色。 */}
            <span className="mi-analysis-conclusion__direction" data-direction={key ?? 'none'}>{localizedDirectionTerm(row.direction, language)}</span>
            <span className="mi-analysis-direction-cards__confidence">{text.confidence[row.confidence] ?? row.confidence}</span>
          </span>
        </button>
      })}
    </div>
    <div aria-labelledby={tabId(current.horizon)} className="mi-analysis-direction-cards__reason" id={panelId} role="tabpanel" tabIndex={0}>
      {localizeAnalysisMagnitudeUnits(current.rationale, language)}
    </div>
  </section>
}

/** 固定短期、中期、长期；认不出的周期排在后面，保持数据里的原顺序。 */
function orderDirections(directions: readonly DirectionRow[]): readonly DirectionRow[] {
  const rank = (horizon: string): number => {
    const index = (HORIZON_ORDER as readonly string[]).indexOf(horizon)
    return index < 0 ? HORIZON_ORDER.length : index
  }
  return [...directions].sort((left, right) => rank(left.horizon) - rank(right.horizon))
}