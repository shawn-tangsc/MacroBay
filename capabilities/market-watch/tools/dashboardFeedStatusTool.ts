import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import type { DashboardFeedSourceStatus } from '../contracts/dashboardFeedStatusContracts'

const emptyInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {}
} as const

const dashboardFeedStatusOutputSchema = {
  type: 'object',
  required: ['state', 'feeds'],
  properties: {
    state: { type: 'string', enum: ['available', 'empty', 'unavailable'] },
    feeds: {
      type: 'array',
      items: {
        type: 'object',
        required: ['sourceId', 'enabled', 'hasCredential'],
        properties: {
          sourceId: { type: 'string' },
          enabled: { type: 'boolean' },
          hasCredential: { type: 'boolean' },
          lastSuccessAtMs: { type: 'integer' },
          failureCode: { type: 'string' }
        }
      }
    }
  }
} as const

export const dashboardFeedStatusTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取看板来源状态条所需的逐源事实：是否启用、是否已保存凭据、最近成功时间与最近的终态失败码。限制：只返回布尔值与枚举码，不返回 provider 原文、请求 URL 或密钥；某源从未成功时 lastSuccessAtMs 缺席，不带默认时间。',
  title: { 'zh-CN': '看板来源状态', 'en-US': 'Dashboard feed status' },
  inputSchema: emptyInputSchema,
  outputSchema: dashboardFeedStatusOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-dashboard-feed-status',
  discoveryDomain: 'operations'
})

let boundReader: (() => Promise<readonly DashboardFeedSourceStatus[]>) | undefined

/** 能力统一运行时的晚绑定读口：`configureMarketWatchRuntime` 建好 dashboardFeedStatus 后绑定。 */
export function setDashboardFeedStatusToolReader(
  reader: (() => Promise<readonly DashboardFeedSourceStatus[]>) | undefined
): void {
  boundReader = reader
}

export async function handleGetDashboardFeedStatus(): Promise<unknown> {
  if (boundReader === undefined) return { state: 'unavailable', feeds: [] }
  const feeds = await boundReader()
  return { state: feeds.length > 0 ? 'available' : 'empty', feeds }
}
