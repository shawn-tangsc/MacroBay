import { registerHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'

import { NewsAnalysisDetailSlot, newsAnalysisDetailDataOf } from './NewsAnalysisDetailSlot'

type Resolve = (key: string, params?: Record<string, string | number>) => string

/**
 * 申猴 · 新闻分析殿详情注册（用户 2026-12-12 定稿）：
 * 有 `newsAnalysisDetail` 投影就画内容页；没有就回落到壳的默认块（结论 + 对象 + 可见字段），
 * 不画半页空标题。从产品 `zodiacHallDetailDefaults` 迁入能力包。
 */
export function registerNewsAnalysisHallDetail(): void {
  registerHallDetailContent('zodiac-monkey', (detail: WorkLogDetail, resolveText: Resolve) =>
    newsAnalysisDetailDataOf(detail as never) === undefined
      ? (resolveHallDetailDefault('zodiac-monkey')?.(detail, resolveText) ?? null)
      : <NewsAnalysisDetailSlot detail={detail as never} resolveText={resolveText} />
  )
}
