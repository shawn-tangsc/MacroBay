import type { WorkLogDetail } from '@platform/agent-hall'

export type PostGenDetailRead =
  | Readonly<{ state: 'available'; detail: WorkLogDetail }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type PostGenDetailCopyRead =
  | Readonly<{ state: 'available'; texts: readonly (string | null)[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type PostGenDetailClient = Readonly<{
  readDetail: (workKey: string) => Promise<PostGenDetailRead>
  resolveCopy: (language: 'zh-CN' | 'en-US', keys: readonly string[]) => Promise<PostGenDetailCopyRead>
}>

type HallHost = Readonly<{
  detail?: (workKey: string) => Promise<unknown>
  copy?: (input: unknown) => Promise<unknown>
}>

function hallOf(): HallHost | undefined {
  const scope = globalThis as { window?: { platform?: { agentHall?: unknown } } }
  const hall = scope.window?.platform?.agentHall
  if (hall === null || typeof hall !== 'object') return undefined
  return hall as HallHost
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/**
 * 帖子详情抽屉读口：`agentHall.detail(workKey)` 取该单完整生成记录；`agentHall.copy` 批量解析
 * PostGenerationDetailContent 需要的产品文案（按界面语言）。桥缺失/读不到返回 unavailable，不猜。
 */
export function createPostGenDetailClient(): PostGenDetailClient {
  return Object.freeze({
    async readDetail(workKey: string): Promise<PostGenDetailRead> {
      const hall = hallOf()
      if (hall?.detail === undefined) return Object.freeze({ state: 'unavailable', reasonCode: 'agent-hall-bridge-missing' })
      try {
        const raw = recordOf(await hall.detail(workKey))
        if (raw?.state === 'available' && recordOf(raw.detail) !== undefined) {
          return Object.freeze({ state: 'available', detail: raw.detail as WorkLogDetail })
        }
        return Object.freeze({ state: 'unavailable', reasonCode: String(raw?.reasonCode ?? 'agent-hall-detail-unavailable') })
      } catch {
        return Object.freeze({ state: 'unavailable', reasonCode: 'agent-hall-detail-unreadable' })
      }
    },
    async resolveCopy(language, keys): Promise<PostGenDetailCopyRead> {
      const hall = hallOf()
      if (hall?.copy === undefined) return Object.freeze({ state: 'unavailable', reasonCode: 'agent-hall-copy-missing' })
      try {
        const raw = recordOf(await hall.copy({ language, requests: keys.map((key) => ({ key })) }))
        if (raw?.state === 'available' && Array.isArray(raw.texts)) {
          return Object.freeze({
            state: 'available',
            texts: Object.freeze(raw.texts.map((text) => typeof text === 'string' && text.trim() !== '' ? text : null))
          })
        }
        return Object.freeze({ state: 'unavailable', reasonCode: String(raw?.reasonCode ?? 'agent-hall-copy-unavailable') })
      } catch {
        return Object.freeze({ state: 'unavailable', reasonCode: 'agent-hall-copy-unreadable' })
      }
    }
  })
}
