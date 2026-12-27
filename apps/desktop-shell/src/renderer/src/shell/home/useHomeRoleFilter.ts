import { useCallback, useRef, useState } from 'react'

import type { WorkLogListItem } from '@platform/agent-hall/read/workLogShapes'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { mergeWorkLogItems } from '../agent-hall/agentHallFeed'
import { homeCopyRequestsOf } from './homeLiveScreen'

/** 按角色筛选时的独立分页视图：不碰未筛选的主列表与游标，取消即恢复。 */
export type RoleViewState = Readonly<{
  actorId: string
  status: 'loading' | 'ready' | 'error'
  items: readonly WorkLogListItem[]
  copyTexts: readonly (string | null)[]
  hasMore: boolean
  loadingOlder: boolean
  olderCursor: number | null
  reason?: string
}>

export function useHomeRoleFilter(input: Readonly<{
  ports: AgentHallLivePorts
  language: AppLanguage
  limit: number
  /** 角色卡对应的读口 actorKeys：该 lead + 名下小弟（与 zsh 用同一套 leadOf）。 */
  actorKeysForRole: (actorId: string) => readonly string[]
}>): Readonly<{
  selectedRoleId: string | null
  roleView: RoleViewState | null
  toggleRole: (actorId: string) => void
  retryRole: () => void
  /** 取筛选后的更早一页；返回 true 表示筛选生效，已接住这次翻页（不回落主列表）。 */
  loadOlderRole: () => boolean
}> {
  const { ports, language, limit, actorKeysForRole } = input
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null)
  const [roleView, setRoleView] = useState<RoleViewState | null>(null)
  const roleViewRef = useRef<RoleViewState | null>(null)

  const commitRoleView = useCallback((next: RoleViewState | null): void => {
    roleViewRef.current = next
    setRoleView(next)
  }, [])

  const loadRoleFirstPage = useCallback((actorId: string): void => {
    const pending: RoleViewState = {
      actorId, status: 'loading', items: [], copyTexts: [], hasMore: false,
      loadingOlder: false, olderCursor: null
    }
    commitRoleView(pending)
    void (async () => {
      try {
        const page = await ports.list({ limit, reportableOnly: true, actorKeys: actorKeysForRole(actorId) })
        if (roleViewRef.current?.actorId !== actorId) return
        const copyTexts = await ports.copy({ language, requests: homeCopyRequestsOf(page.items) })
        if (roleViewRef.current?.actorId !== actorId) return
        commitRoleView({
          actorId, status: 'ready', items: page.items, copyTexts,
          hasMore: page.hasMore, loadingOlder: false, olderCursor: page.nextBeforeSeq
        })
      } catch (error) {
        if (roleViewRef.current?.actorId !== actorId) return
        const current = roleViewRef.current
        commitRoleView({
          ...(current ?? pending),
          status: 'error',
          loadingOlder: false,
          reason: error instanceof Error ? error.message : 'load failed'
        })
      }
    })()
  }, [commitRoleView, language, limit, ports, actorKeysForRole])

  const toggleRole = useCallback((actorId: string): void => {
    if (roleViewRef.current?.actorId === actorId) {
      commitRoleView(null)
      setSelectedRoleId(null)
      return
    }
    setSelectedRoleId(actorId)
    loadRoleFirstPage(actorId)
  }, [commitRoleView, loadRoleFirstPage])

  /** 重试筛选：首屏或加载更早失败后统一重拉该角色第一页（失败态不渲染「加载更早」）。 */
  const retryRole = useCallback((): void => {
    const actorId = roleViewRef.current?.actorId
    if (actorId !== undefined) loadRoleFirstPage(actorId)
  }, [loadRoleFirstPage])

  const loadOlderRole = useCallback((): boolean => {
    const activeRole = roleViewRef.current
    if (activeRole === null) return false
    if (activeRole.status !== 'ready' || activeRole.loadingOlder || !activeRole.hasMore) return true
    const oldest = activeRole.olderCursor
    if (oldest === null) return true
    const actorId = activeRole.actorId
    commitRoleView({ ...activeRole, loadingOlder: true })
    void (async () => {
      try {
        const page = await ports.list({
          beforeSeq: oldest, limit, reportableOnly: true, actorKeys: actorKeysForRole(actorId)
        })
        const latest = roleViewRef.current
        if (latest === null || latest.actorId !== actorId) return
        const merged = mergeWorkLogItems(latest.items, page.items)
        const copyTexts = await ports.copy({ language, requests: homeCopyRequestsOf(merged) })
        if (roleViewRef.current?.actorId !== actorId) return
        commitRoleView({
          ...latest, status: 'ready', items: merged, copyTexts,
          hasMore: page.hasMore, loadingOlder: false, olderCursor: page.nextBeforeSeq
        })
      } catch (error) {
        const latest = roleViewRef.current
        if (latest?.actorId !== actorId) return
        commitRoleView({
          ...latest, status: 'error', loadingOlder: false,
          reason: error instanceof Error ? error.message : 'load failed'
        })
      }
    })()
    return true
  }, [commitRoleView, language, limit, ports, actorKeysForRole])

  return { selectedRoleId, roleView, toggleRole, retryRole, loadOlderRole }
}
