import { useId, useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { localizeAnalysisMagnitudeUnits } from '../../../contracts/marketAnalysisReadableText'

import { analysisConclusionDirectionPolicy, analysisDirectionKey, localizedDirectionTerm } from './analysisConclusionDirectionPolicy'
import type { AnalysisDirectionsText } from './AnalysisDirectionsBlock'

/**
 * 三档方向卡片：一张一行三张并排，点哪张下面换哪张的理由。
 *
 * **它不是页签，是「按状态渲染」**（界面设计 / Chief 2026-11-30）：
 *
 * - 平台 `Tabs` 装不下这三张卡：它的项只接受一个文案键（`ChoiceItem.labelKey`）+ 图标，而卡面正是
 *   「彩色方向标签 + 灰色置信度」两段内容，颜色来自 `data-direction` 那套色板（用户 2026-11-27 定）。
 *   塞进面板首行，三卡就不再是「一眼看到三档方向」——那是用户要的东西，不能为合规丢掉。
 * - 登记「组件表达不了」这条路已经关了（`role="tab"` 门禁只收平台目录与存量白名单，这一处不许进白名单）。
 *   所以上一版手写的 `tablist` / `tab` / roving tabindex / ←→ 全部撤掉：**页签角色是自绘的债，不是这屏的语义**。
 * - `Segmented` 也不对：那是一件「同一个值换取值」的控件，这里换的是**一整块理由文本**，而且同样装不下卡面。
 *
 * 现在的形态是标准的**展开按钮**：三张卡各是一个 `<button>`，`aria-expanded` 说「我这张是不是展开着」、
 * `aria-controls` 指向下面那块理由。三个都在 Tab 序列里（不再有 roving tabindex），Enter / Space 展开——
 * 读者听到的是「短期 偏空 高，已展开」，与所见一致；没有一条 ARIA 是自己编的。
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
  const [selected, setSelected] = useState(ordered[0]?.horizon ?? '')
  const reasonId = useId()
  const current = ordered.find(row => row.horizon === selected) ?? ordered[0]
  if (!current) return null

  return <section className="mi-analysis-direction-cards" aria-label={text.title}>
    <div className="mi-analysis-direction-cards__list">
      {ordered.map((row) => {
        const key = analysisDirectionKey(row.direction)
        const active = row.horizon === current.horizon
        return <button
          aria-controls={reasonId}
          aria-expanded={active}
          className="mi-analysis-direction-cards__card"
          data-horizon={row.horizon}
          data-selected={active ? 'true' : 'false'}
          key={row.horizon}
          onClick={() => setSelected(row.horizon)}
          style={key ? { '--mi-conclusion-direction': `var(${analysisConclusionDirectionPolicy.colorTokens[key]})` } as React.CSSProperties : undefined}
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
    <div className="mi-analysis-direction-cards__reason" id={reasonId}>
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
