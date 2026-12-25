/**
 * Owner: platform/desktop/main/composition。
 *
 * 旁路**工具服务**的装配（2026-12-10 从 `dshComposition.ts` 抽出来）：一台 MCP 服务，
 * 清单 = 产品只读工具 + 平台只读能力（投递记录）+ 平台动作工具（`ask_bot`）。
 *
 * 为什么抽：`dshComposition.ts` 已到 500 行门禁；这里是「起一台服务、给一份清单」的纯装配，
 * 与子进程状态机无关。抽的是职责，不是行数。
 *
 * 为什么 `ask_bot` 在这份清单里：用户 2026-12-10 拍板并入同一台——能力项那条路在祖师爷身上
 * 一直不生效（ds-bot 只在「原本零能力」时才 reconcile），代价是所有 bot 都能看见它，用户接受。
 */

import type { PlatformMcpEndpoint } from '../mcp/platformMcpServer'
import type { McpHttpServerEvent, McpServerTool } from '../../../mcp/server'
import { createDshMcpProvider, type DshMcpProvider } from '../mcp/dshMcpEndpoint'
import { resolveDshTools } from '../mcp/dshToolCatalog'
import { createAskBotPlatformTool } from '../mcp/tools/askBotPlatformTool'
import { createGeneratePostTool } from '../mcp/tools/generatePostTool'
import { createPostGenerationProgressTool } from '../mcp/tools/postGenerationProgressTool'
import { createGetPostRecordTool } from '../mcp/tools/getPostRecordTool'
import { createRevisePostTool } from '../mcp/tools/revisePostTool'
import { createSubmitDeliveryTool } from '../mcp/tools/submitDeliveryTool'
import { createAddGroupMembersTool } from '../mcp/tools/addGroupMembersTool'
import { createReportFinishedTool } from '../mcp/tools/reportFinishedTool'
import { createPublishChannelPostTool } from '../mcp/tools/publishChannelPostTool'
import { createPublishRevisionTool } from '../mcp/tools/publishRevisionTool'
import { createUpdateWorkStatusTool } from '../mcp/tools/updateWorkStatusTool'
import { createReadChannelAttachmentTool } from '../mcp/tools/readChannelAttachmentTool'
import { createPostCandidateTools } from '../mcp/tools/postCandidateTools'
import { wrapToolWithAnalysisBudget } from '@platform/ai/agent/capabilities/runtime'
import { wrapToolWithPostPackReadGate } from '../mcp/postPackReadGate'

export function createDshMcpToolsProvider(input: {
  log: (event: string, fields?: Record<string, unknown>) => void
  /** 旁路那条日志通道（每行一个字符串）。 */
  line: (line: string) => void
  startServer: (server: { tools: () => readonly McpServerTool[]; onEvent: (event: McpHttpServerEvent) => void }) => Promise<PlatformMcpEndpoint>
  stopServer: () => Promise<void>
}): DshMcpProvider {
  /** `ask_bot` 只建一次：它要 DSH 端口与频道投递，第一次列工具时才建。 */
  let askBotToolCache: McpServerTool | null = null
  /** 巳蛇自己发帖：同一台服务；权限在工具里按单次凭据判。 */
  let publishToolCache: McpServerTool | null = null
  /** 候选池（S3）五把工具：handler 由 we-media 通过 setPostCandidateToolPorts 注册，平台只挂外壳。 */
  const candidateTools = createPostCandidateTools({ log: input.log })
  const publishTool = (): McpServerTool => (publishToolCache ??= createPublishChannelPostTool())
  const askBotTool = (): McpServerTool => {
    if (askBotToolCache === null) askBotToolCache = createAskBotPlatformTool({ log: input.log })
    return askBotToolCache
  }
  return createDshMcpProvider({
    // `ask_bot` 就是这份清单里的一把工具：同一台服务、一次握手、一份配置。
    // 每把工具都包上分析预算账：只有 `beginAnalysisToolLedger` 期间才计数/拒绝，平时原样透传。
    resolveTools: () => resolveDshTools({}, [...candidateTools, askBotTool(), publishTool(), createUpdateWorkStatusTool({ log: input.log }), createGeneratePostTool({ log: input.log }), createPostGenerationProgressTool({ log: input.log }), createGetPostRecordTool({ log: (event, fields) => input.log(event, fields) }), createRevisePostTool({ log: (event, fields) => input.log(event, fields) }), createPublishRevisionTool({ log: (event, fields) => input.log(event, fields) }), createSubmitDeliveryTool({ log: input.log }), createAddGroupMembersTool({ log: input.log }), createReportFinishedTool({ log: input.log }), createReadChannelAttachmentTool({ log: (event, fields) => input.log(event, fields) })])
      .map((tool) => wrapToolWithPostPackReadGate(
        wrapToolWithAnalysisBudget(tool, { log: (event, fields) => input.log(event, fields) }),
        { log: (event, fields) => input.log(event, fields) }
      )),
    startServer: ({ tools, onEvent }) => input.startServer({ tools, onEvent }),
    stopServer: () => input.stopServer(),
    log: input.line
  })
}
