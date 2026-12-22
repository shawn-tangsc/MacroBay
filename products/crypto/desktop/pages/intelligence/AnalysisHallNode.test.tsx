import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { HallOutletProvider } from '@platform/agent-hall/desktop/HallOutlet'
import { AnalysisHallNode } from './AnalysisHallNode'

const SUBJECT_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.subject'

/**
 * 2026-12-18 真机：殿卡片第二行印出字面 `「{object}」`。
 * 根因是 `resolveHallText` 只收 `(key)`、把参数丢了——这里钉住参数必须透传到产品解析口。
 */
describe('AnalysisHallNode resolveText adapter', () => {
  it('forwards params so the subject template is filled', () => {
    const html = renderToStaticMarkup(
      <HallOutletProvider
        hall={({ resolveText }) => <span>{resolveText(SUBJECT_KEY, { object: '稳定币 1 日净流' })}</span>}
      >
        <AnalysisHallNode
          resolveText={(key, params) => (key === SUBJECT_KEY && params?.object !== undefined ? `「${String(params.object)}」` : key)}
        />
      </HallOutletProvider>
    )
    expect(html).toContain('「稳定币 1 日净流」')
    expect(html).not.toContain('{object}')
    // 旧时间轴抽屉与抽屉头动作已删；殿本体只剩 HallOutlet。
    expect(html).not.toContain('mi-analysis-drawer__section-head')
  })
})
