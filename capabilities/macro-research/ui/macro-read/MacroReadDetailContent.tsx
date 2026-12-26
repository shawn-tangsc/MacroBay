import type { ReactElement } from 'react'

import { macroReadSectionsOf } from './macroReadSections'
import './macroReadDetail.css'

/**
 * 宏观解读的完整详情正文（用户 2026-12-25）：
 * 工作台卡片点击、殿里点这次宏观解读任务，打开的都是这一份内容。
 * 卡片只显示前几块，这里展示全部五块（结论 / 为什么 / 已定价多少 / 什么情况推翻 / 接下来怎么做）。
 */
export function MacroReadDetailContent({ paragraphs, dataGaps }: Readonly<{
  paragraphs: readonly string[]
  dataGaps?: readonly string[]
}>): ReactElement {
  const sections = macroReadSectionsOf(paragraphs)
  if (sections === undefined) {
    return (
      <div className="macro-read-detail">
        {paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        {dataGaps === undefined || dataGaps.length === 0 ? null : (
          <div className="macro-read-detail__section" data-macro-read-gaps>
            <span className="macro-read-detail__label">数据缺口</span>
            <div className="macro-read-detail__body">
              {dataGaps.map((gap, index) => <p key={index}>{gap}</p>)}
            </div>
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="macro-read-detail">
      {sections.map((section) => (
        <div
          key={section.key}
          className={`macro-read-detail__section${section.lead === true ? ' macro-read-detail__section--lead' : ''}`}
        >
          <span className="macro-read-detail__label">{section.label}</span>
          <div className="macro-read-detail__body">
            {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
          </div>
        </div>
      ))}
      {dataGaps === undefined || dataGaps.length === 0 ? null : (
        <div className="macro-read-detail__section" data-macro-read-gaps>
          <span className="macro-read-detail__label">数据缺口</span>
          <div className="macro-read-detail__body">
            {dataGaps.map((gap, index) => <p key={index}>{gap}</p>)}
          </div>
        </div>
      )}
    </div>
  )
}
