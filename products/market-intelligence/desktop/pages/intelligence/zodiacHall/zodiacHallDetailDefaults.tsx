/**
 * 产品自己的**业务详情内容**注册（B2b-2b，§9.8 / §11.1.2）：
 * 通用默认格子（结论 / 对象 / 声明里可见的字段）已进壳 `shell/agent-hall/detailDefaults`，
 * 这里只留业务内容——子鼠（市场状态）与申猴（新闻分析）；发稿线（巳蛇）的两个详情页
 * 2026-12-18 已搬进能力包，注册在 `@capabilities/we-media/ui`（`ui/postRunDetail/registerSnakeHallDetail.tsx`）。
 *
 * 注册走平台详情注册表的 overrides 表：相对通用默认 **永远优先**，与谁先注册无关。
 */
import { registerHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'

import { NewsAnalysisDetailSlot, newsAnalysisDetailDataOf } from './newsAnalysisDetail/NewsAnalysisDetailSlot'
import { marketStateDetailContent } from './zodiacHallDetailMarketState'

type Resolve = (key: string, params?: Record<string, string | number>) => string

export function registerMarketStateHallDetail(): void {
  registerHallDetailContent('zodiac-rat', (detail, resolveText) => {
    const content = marketStateDetailContent(detail as never, resolveText)
    // 整单数据缺席时专用块返回 null：退回壳的通用默认块，不留空槽。
    return content ?? (resolveHallDetailDefault('zodiac-rat')?.(detail, resolveText) ?? null)
  })
}

/**
 * 申猴 · 新闻分析（用户 2026-12-12 定稿）：有 `newsAnalysisDetail` 投影就画内容页；
 * 没有就回落到壳的默认块（结论 + 对象 + 可见字段）——不画半页空标题。
 */
export function registerNewsAnalysisHallDetail(): void {
  registerHallDetailContent('zodiac-monkey', (detail: WorkLogDetail, resolveText: Resolve) =>
    newsAnalysisDetailDataOf(detail as never) === undefined
      ? (resolveHallDetailDefault('zodiac-monkey')?.(detail, resolveText) ?? null)
      : <NewsAnalysisDetailSlot detail={detail as never} resolveText={resolveText} />
  )
}

registerMarketStateHallDetail()
registerNewsAnalysisHallDetail()
