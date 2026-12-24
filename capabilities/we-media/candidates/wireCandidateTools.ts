import { setPostCandidateToolPorts } from '@platform/desktop/main/mcp/tools/postCandidateTools'

import {
  handleDecidePostCandidate,
  handleGetPostCandidate,
  handleReadPostCandidate,
  handleRetryPostCandidate,
  handleScorePostCandidates,
  handleReviewPostCandidateTimeliness,
  handleSubmitPostCandidate,
  handleListPostCandidateContext
} from './toolHandlers'
import { handleChannelOrder } from './channelOrder'

/**
 * 平台候选工具外壳（`postCandidateTools.ts`）与 we-media handler 的唯一接线点。
 * 平台只定 schema 并原样转发入参；形状/幂等/状态机/会话校验/媒体读取全在 handler 与 store。
 */
export function wireCandidateToolPorts(): void {
  setPostCandidateToolPorts({
    submit: handleSubmitPostCandidate,
    get: handleGetPostCandidate,
    read: handleReadPostCandidate,
    decide: handleDecidePostCandidate,
    retry: handleRetryPostCandidate,
    score: handleScorePostCandidates,
    review: handleReviewPostCandidateTimeliness,
    channelOrder: handleChannelOrder,
    context: handleListPostCandidateContext
  })
}
