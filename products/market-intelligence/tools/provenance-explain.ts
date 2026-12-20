/**
 * 兼容薄壳：`explain_figure` 的工具声明与 handler 已迁入
 * `capabilities/intelligence/tools/explainFigure.ts`，本文件不含声明与逻辑。
 *
 * 这里只保留旧字段名（`id` / `readOnly` / `requiresTemporalBoundary` / `handlerId`）的派生视图，
 * 供产品侧旧注册路径沿用；到期 = Agent 框架线把旧目录切到 A 通道后删。
 */
import { explainFigureTool } from '@capabilities/intelligence'

export const provenanceExplainTool = Object.freeze({
  id: 'explain_figure',
  readOnly: explainFigureTool.readOnly,
  requiresTemporalBoundary: explainFigureTool.requiresTemporalBoundary,
  handlerId: `market-intelligence.${explainFigureTool.handlerKey ?? 'explain_figure'}`
})
