import { describe, expect, it } from 'vitest'

import { analysisAuthorFor } from '@platform/ai/analysis-run/run/authors'
import { assignNewsAnalysisAuthorForRun } from './analysisRoleBindings'
import {
  registerMonkeyJuniorTask,
  resetMonkeyJuniorTasksForTests,
  setNewsAnalysisMainDutyBusyProbe
} from '@capabilities/intelligence'

const newsRun = {
  analysisKind: 'news',
  moduleId: 'news-sentiment',
  triggerKey: 'signal.news-sentiment.strong-story'
}
type Run = Readonly<{ assignedAuthorAgentId?: string | null; status: string; queuedAt?: string }>

describe('新闻分析作者池 → 平台绑定钩子（briefing 装配）', () => {
  it('新闻 run：按负载从作者池选（空池先白尾，白尾在跑轮到朱尾），不选申猴', () => {
    expect(assignNewsAnalysisAuthorForRun({ ...newsRun, runs: [] })).toBe('zodiac-monkey-news-a')
    const busy: readonly Run[] = [{ assignedAuthorAgentId: 'zodiac-monkey-news-a', status: 'running', queuedAt: '2026-12-25T11:00:00.000Z' }]
    expect(assignNewsAnalysisAuthorForRun({ ...newsRun, runs: busy })).toBe('zodiac-monkey-news-b')
  })

  it('非新闻 run 不归作者池 → undefined（走旧映射，不误绑新闻小弟）', () => {
    expect(assignNewsAnalysisAuthorForRun({
      analysisKind: 'market', moduleId: 'market-state', triggerKey: 'signal.market-state.sharp-move-btc', runs: []
    })).toBeUndefined()
    expect(assignNewsAnalysisAuthorForRun({
      analysisKind: 'market', moduleId: null, triggerKey: 'schedule.asia.open', runs: []
    })).toBeUndefined()
  })

  it('青尾/墨尾仅主职责空闲时参与：主职责 job 忙或探针未接只派专职；active 任务占用时不派', () => {
    const dedicatedBothBusy: readonly Run[] = [
      { assignedAuthorAgentId: 'zodiac-monkey-news-a', status: 'running' },
      { assignedAuthorAgentId: 'zodiac-monkey-news-b', status: 'running' }
    ]
    try {
      // 探针未接（fail-closed）：兼职不参与 → 白尾/朱尾同为 1 条时按固定顺序白尾
      expect(assignNewsAnalysisAuthorForRun({ ...newsRun, runs: dedicatedBothBusy })).toBe('zodiac-monkey-news-a')
      // 青尾主职责空闲 → load 0 优先青尾
      setNewsAnalysisMainDutyBusyProbe(() => false)
      expect(assignNewsAnalysisAuthorForRun({ ...newsRun, runs: dedicatedBothBusy })).toBe('zodiac-monkey-fetch')
      // 青尾主职责有 active 任务 → 不选青尾；墨尾空闲 → 墨尾
      const release = registerMonkeyJuniorTask({ agentId: 'zodiac-monkey-fetch', kind: 'hot-topics', label: 'classify' })
      expect(assignNewsAnalysisAuthorForRun({ ...newsRun, runs: dedicatedBothBusy })).toBe('zodiac-monkey-digest')
      release()
      // 主职责 job 在跑（探针说忙）：只派专职
      setNewsAnalysisMainDutyBusyProbe(() => true)
      expect(assignNewsAnalysisAuthorForRun({ ...newsRun, runs: dedicatedBothBusy })).toBe('zodiac-monkey-news-a')
    } finally {
      resetMonkeyJuniorTasksForTests()
      setNewsAnalysisMainDutyBusyProbe(undefined)
    }
  })

  it('解析：绑定到作者池成员 → 返回该作者；绑定 null → fail-closed；旧行缺席 → 仍走旧映射（申猴）', () => {
    const assigned = analysisAuthorFor({ ...newsRun, assignedAuthorAgentId: 'zodiac-monkey-news-a' })
    expect(assigned).toBeDefined()
    // 升级迁移回填的旧新闻行绑定 zodiac-monkey → 解析回旧映射那份申猴作者，旧排队新闻继续跑完
    expect(analysisAuthorFor({ ...newsRun, assignedAuthorAgentId: 'zodiac-monkey' })).toBe(analysisAuthorFor({ ...newsRun }))
    // 绑定了未登记的 agentId → fail-closed，不回退申猴
    expect(analysisAuthorFor({ ...newsRun, assignedAuthorAgentId: 'zodiac-monkey-news-z' })).toBeUndefined()
    // 新行未绑定（作者池没选到作者）→ fail-closed，不回落申猴
    expect(analysisAuthorFor({ ...newsRun, assignedAuthorAgentId: null })).toBeUndefined()
    // 字段缺席的旧行 → 旧映射还能解析到申猴（不破坏旧排队行的兼容）
    expect(analysisAuthorFor({ ...newsRun })).toBeDefined()
  })
})
