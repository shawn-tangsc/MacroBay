import { useState } from 'react'
import type { ReactElement } from 'react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'

import type { NewsAnalysisDetailData, NewsAnalysisDetailText } from './NewsAnalysisDetailContent'

const KEY = 'pages.intelligence.portal.dashboard.workLog.hall'

/**
 * 「评分组成」折叠（从详情页抽出来的聚焦模块，文件超 500 行时按规矩抽离）。
 * 每组问答：人话名 + 模型原文；点开看原文与代码解析值，不一致挂「解析值不同」；下接三档判定。
 */
export function NewsAnalysisScoringBlock(props: Readonly<{
  scoring: NewsAnalysisDetailData['scoring']
  text: NewsAnalysisDetailText
  open: boolean
  onToggle: () => void
  resolveText: (key: string) => string
}>): ReactElement | null {
  const [openQuestion, setOpenQuestion] = useState<string | null>(null)
  const scoring = props.scoring
  const text = props.text
  if (scoring === undefined || scoring.questions.length === 0) return null

  return (
    <CollapsibleGroup
      metaKey={`${KEY}.naScoringCount`}
      metaParams={{ count: String(scoring.questions.length + scoring.gates.length) }}
      onOpenChange={(next) => { if (next !== props.open) props.onToggle() }}
      open={props.open}
      resolveText={props.resolveText}
      titleKey={`${KEY}.naScoringTitle`}
    >
      <div className="zodiac-hall__na-qa">
        {scoring.questions.map((question, index) => {
          const open = openQuestion === question.id
          return (
            <div className="zodiac-hall__na-qa-item" data-open={open} key={question.id}>
              <button
                aria-expanded={open}
                className="zodiac-hall__na-qa-head"
                onClick={() => setOpenQuestion(open ? null : question.id)}
                type="button"
              >
                <span className="zodiac-hall__na-qa-n">{index + 1}</span>
                <span className="zodiac-hall__na-qa-q">
                  {question.name}
                  {question.mismatch === true ? <span className="zodiac-hall__na-warn">{text.mismatchLabel}</span> : null}
                </span>
                <span className="zodiac-hall__na-chev" aria-hidden="true">›</span>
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
    </CollapsibleGroup>
  )
}
