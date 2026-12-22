import type { NewsSentimentAutoAnalysisView } from '../../news-sentiment/newsSentimentAutoAnalysis'
import type { NewsSentimentTextResolver } from './runtime'

/**
 * 资讯行尾那句「这条新闻的自动分析到哪一步」。
 *
 * 四种情形分开说（用户 2026-12-08 截图：库里明明有记录、行尾却写「原因没记录」）：
 * - `not-triggered`：未触发 + 原因（码不上屏；查不到句子才落 `reasonUnknown`，兜底不该是常态）；
 * - `pending`：已排上队 / 正在分析（按运行状态说，不解释「为什么没跑」——它正在跑）；
 * - `published`：一个字都不说，跑过了本来就不需要解释；
 * - `no-record`：账本里确实没有记录（读口查通了、没有这一行）；读不到时整张表是空的，仍然不说话。
 */
const BASE = 'pages.intelligence.portal.newsSentiment.autoAnalysis'

export function newsSentimentAutoAnalysisSentence(
  text: NewsSentimentTextResolver,
  view: NewsSentimentAutoAnalysisView | undefined
): string | undefined {
  if (view === undefined) return undefined
  if (view.state === 'no-record') return text(`${BASE}.noRecord`)
  if (view.state === 'published') return undefined
  if (view.state === 'pending') return view.runStatus === 'running' ? text(`${BASE}.running`) : text(`${BASE}.queued`)
  const reason = view.reasonCode === undefined ? undefined : text(`${BASE}.reasons.${view.reasonCode}`) || undefined
  return `${text(`${BASE}.label`)}${text(`${BASE}.separator`)}${reason ?? text(`${BASE}.reasonUnknown`)}`
}
