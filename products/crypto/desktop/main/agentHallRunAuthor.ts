/**
 * 产品侧分析运行的实际作者解析（#95）：新闻运行取 `assigned_author_agent_id`，
 * 旧无绑定/旧 zodiac-monkey 走 #71 兼容申猴；新行 null/未知返回 null（显示未知角色，不回落申猴）。
 */
import type { AnalysisRunFacts } from '@platform/ai/analysis-run/store/workLogRunFacts'
import { titleKeyOf, type WorkLogAnalysisRunAuthor } from '@platform/agent-hall'
import { isNewsAnalysisRun, newsAnalysisSigningAuthor } from '@capabilities/intelligence'
import { ensureIntelligenceDeputyActorDeclarations } from '@capabilities/intelligence/browser'

export function analysisRunAuthorOfFacts(facts: AnalysisRunFacts): WorkLogAnalysisRunAuthor | null | undefined {
  const run = {
    ...(facts.analysisKind === null ? {} : { analysisKind: facts.analysisKind }),
    ...(facts.moduleId === null ? {} : { moduleId: facts.moduleId }),
    triggerKey: facts.triggerKey,
    ...(facts.assignedAuthorAgentId === undefined ? {} : { assignedAuthorAgentId: facts.assignedAuthorAgentId })
  }
  if (!isNewsAnalysisRun(run)) return undefined
  ensureIntelligenceDeputyActorDeclarations()
  const author = newsAnalysisSigningAuthor(run)
  if (author === undefined) return null
  const titleKey = titleKeyOf(author.agentId, '.aiAction')
  return titleKey === undefined ? null : Object.freeze({ actorKey: author.agentId, titleKey })
}
