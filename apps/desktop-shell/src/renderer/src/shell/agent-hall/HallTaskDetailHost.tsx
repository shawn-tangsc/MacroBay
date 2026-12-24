import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import { subscribeHallTaskDetail, type HallTaskDetailOpenRequest } from '@platform/agent-hall/desktop/taskDetailOpener'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { createAgentHallLivePorts } from './agentHallClient'
import { hallDisplayRosterOf, hallNameRosterOf, policyOf } from './roster'
import { hallCopyOf } from './text'
import { registerGenericDetailDefaults, setDetailDefaultsContext } from './detailDefaults'
import { TaskDetailDrawer } from './TaskDetailDrawer'
import { useHomeCopyResolver } from '../home/homeCopyResolver'

const EMPTY_ROSTER: AgentHallProjection['roster'] = Object.freeze([])
const EMPTY_DECLARATIONS: AgentHallProjection['declarations'] = Object.freeze([])

/**
 * 殿详情抽屉的常驻宿主（2026-12-25）：能力包/产品页通过 `openHallTaskDetail(workKey, { returnFocusTo })`
 * 打开任意一条工作记录的殿详情。复用既有 `TaskDetailDrawer` 与详情注册表，不复制抽屉、不重复注册内容。
 *
 * 首页（HomeLiveMount）与殿页（AgentHallContainer）原有的打开路径不动；这里只服务「不在殿/首页里」
 * 的入口（例如戌狗详情页的最近分析结论卡）。收到打开请求才读 projection/detail，空闲时不发 IPC。
 */
export function HallTaskDetailHost({ language }: Readonly<{ language: AppLanguage }>): ReactElement | null {
  const ports = useMemo(() => createAgentHallLivePorts(), [])
  const resolveText = useHomeCopyResolver(language, ports)
  const copy = useMemo(() => hallCopyOf(language), [language])
  const [projection, setProjection] = useState<AgentHallProjection | null>(null)
  const [detail, setDetail] = useState<WorkLogDetail | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const requestRef = useRef(0)
  const aliveRef = useRef(true)

  useEffect(() => {
    aliveRef.current = true
    return () => { aliveRef.current = false }
  }, [])

  useEffect(() => subscribeHallTaskDetail((request: HallTaskDetailOpenRequest) => {
    triggerRef.current = request.returnFocusTo ?? null
    const requestId = requestRef.current + 1
    requestRef.current = requestId
    setDetail(null)
    void Promise.all([
      ports.detail(request.workKey),
      projection === null ? ports.projection().catch(() => null) : Promise.resolve(projection)
    ]).then(([nextDetail, nextProjection]) => {
      if (!aliveRef.current || requestRef.current !== requestId) return
      if (nextProjection !== null && nextProjection !== undefined) setProjection(nextProjection)
      setDetail(nextDetail)
    }).catch(() => {
      if (!aliveRef.current || requestRef.current !== requestId) return
      setDetail(null)
    })
  }), [ports, projection])

  const slotRoster = useMemo(
    () => (projection === null ? EMPTY_ROSTER : hallDisplayRosterOf(projection.roster, projection.fixedRoles)),
    [projection]
  )
  const roster = useMemo(
    () => hallNameRosterOf(slotRoster, projection?.directory),
    [slotRoster, projection]
  )
  const declarations = projection === null ? EMPTY_DECLARATIONS : projection.declarations
  const policy = useMemo(() => policyOf(slotRoster), [slotRoster])

  useEffect(() => {
    if (projection === null) return
    setDetailDefaultsContext({ roster, declarations, language, copy, resolveText })
    registerGenericDetailDefaults(roster.map((entry) => entry.agentId))
  }, [projection, roster, declarations, language, copy, resolveText])

  const onClose = useCallback(() => {
    requestRef.current += 1
    setDetail(null)
    const trigger = triggerRef.current
    triggerRef.current = null
    // 关闭（Esc / 关闭键 / 遮罩）后焦点回到触发点；节点已不在文档里就不抢焦点。
    queueMicrotask(() => {
      if (trigger !== null && trigger.isConnected) trigger.focus()
    })
  }, [])

  if (detail === null) return null
  const leadOf = (actorKey: string): string | undefined => policy.leadOf(actorKey)
  return (
    <ShellLanguageProvider language={language}>
      <TaskDetailDrawer
        detail={detail}
        copy={copy}
        roster={roster}
        declarations={declarations}
        language={language}
        resolveText={resolveText}
        onClose={onClose}
        leadOf={leadOf}
      />
    </ShellLanguageProvider>
  )
}
