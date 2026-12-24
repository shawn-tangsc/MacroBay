/**
 * 首页（总览）页面正文。**位置**：壳层内置页，不 import 任何产品代码、源码零产品词。
 *
 * 结构照设计稿：页头（标题/标记/两个动作）｜舞台（canvas 网络 + 节点 + 浮层 + 任务包 + HUD + 图例）｜
 * 底部（左：角色卡 + 值班条 + 今日用量 + 工作记录；右：终端）。
 *
 * 静态版口径（用户 2026-12-17）：动作按钮照图保留但语义不可用；数据只来自传入的静态快照。
 */
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { HomeHeaderStatusProvider } from '@platform/home/headerStatusSlot'
import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'
import { useEffect, useMemo, useRef, useState } from 'react'

import { platformText } from '../../i18n/platformText'
import type { ResolvedHomeRole, ResolvedHomeScreen, ResolvedHomeTask } from './homeScreenText'
import { mountHomeScene, type HomeSceneHandle } from './homeScene'
import { useElementInViewport } from '../agent-hall/useElementInViewport'
import { createHomeSceneText, fillTemplate } from './homeText'
import type { HomeReturnFocusRequest } from './useHomeReturnFocus'
import './home.css'

export type HomePageProps = Readonly<{
  language: AppLanguage
  /** 读者的设置时区（终端时刻与「今天」都跟它走）；缺省用系统时区。 */
  timeZone?: string
  /** 首页数据（已按语言投影）；没有数据不是这一页的事——那由容器给空态/错误态。 */
  screen: ResolvedHomeScreen
  /** 记录翻更早。 */
  onLoadEarlier?: () => void
  hasMoreTasks?: boolean
  loadingEarlier?: boolean
  /** 整行可点打开详情抽屉。 */
  onOpenTask?: (workKey: string) => void
  /** 当前打开详情的 workKey（选中态）。 */
  selectedTaskId?: string | null
  /** 页头动作槽（由容器挂产品组件；壳不认识业务，也不给组件传 props）。 */
  headerActions?: React.ReactNode
  /** 当前按哪个角色筛选任务与 zsh 流水；null/缺省＝全部。 */
  selectedRoleId?: string | null
  /** 点角色卡切换筛选（同角色再点一次取消）。 */
  onToggleRole?: (roleId: string) => void
  /** 按角色筛选的数据还在读：任务区走统一加载态，不先画空态。 */
  tasksLoading?: boolean
  tasksError?: string
  onRetryTasks?: () => void
  /** zsh 落盘日志：是否还有更早一页、是否正在取更早、取更早、重试读口。 */
  hasMoreLogs?: boolean
  loadingEarlierLogs?: boolean
  onLoadEarlierLogs?: () => void
  onRetryTerminal?: () => void
  /** zsh 读口状态：加载中 / 读失败（与确实为空分开）。 */
  terminalLoading?: boolean
  terminalError?: string
  /** 该能力是否有可打开的落点（隐藏页或 surface 抽屉；由壳按生成注册表给出；无落点返回 false）。 */
  canOpenCapability?: (capabilityId: string) => boolean
  /** 打开该能力的落点（隐藏页或 surface 抽屉）；trigger 为被点击的节点，供抽屉关闭后回焦。 */
  onOpenCapability?: (capabilityId: string, trigger?: HTMLElement | null) => void
  /** 从能力隐藏页返回首页的一次性 focus handoff 请求；缺失或普通导航时不抢焦点。 */
  returnFocus?: HomeReturnFocusRequest
  /** 本次请求已处理（壳清掉请求，避免之后的普通导航/重渲染再次聚焦）。 */
  onReturnFocusHandled?: () => void
}>

function HomeRoleCard({ role, statusLabel, selected, onToggle, label }: Readonly<{
  role: ResolvedHomeRole
  statusLabel: string
  selected?: boolean
  onToggle?: () => void
  label?: string
}>): React.ReactElement {
  const body = (
    <>
      <div className="mbh-cn">{role.name}</div>
      <div className="mbh-meta">{role.roleTitle}</div>
      <span className="mbh-st" data-status={role.status}>
        {statusLabel}
      </span>
      {/* 进度条是纯装饰：无标签、无读数，读屏不播（用户 2026-12-17 采纳界面设计口径）。 */}
      {role.usagePercent === undefined ? null : (
        <div className="mbh-bar" aria-hidden="true">
          <i style={{ width: `${Math.max(0, Math.min(100, role.usagePercent))}%` }} />
        </div>
      )}
    </>
  )
  const style = { ['--accent' as string]: role.accent }
  if (onToggle === undefined) return <div className="mbh-card" style={style}>{body}</div>
  return (
    <button
      type="button"
      className={`mbh-card mbh-card--button${selected === true ? ' is-selected' : ''}`}
      style={style}
      aria-pressed={selected === true}
      aria-label={label}
      onClick={onToggle}
    >
      {body}
    </button>
  )
}

function HomeTaskItem({
  task,
  avatarUrl,
  onOpen,
  selected,
  openLabel
}: Readonly<{
  task: ResolvedHomeTask
  avatarUrl: string | undefined
  onOpen?: () => void
  selected?: boolean
  openLabel?: string
}>): React.ReactElement {
  const failed = task.tone === 'fail'
  const body = (
    <>
      {avatarUrl === undefined ? null : <img className="mbh-tav" src={avatarUrl} alt="" draggable={false} />}
      <span className="mbh-tbody">
        <span className="mbh-who">
          <span className="mbh-whoname">{task.actorName}</span>
          <span className="mbh-time">{task.time}</span>
        </span>
        <span className="mbh-jobrow">
          <span className="mbh-job">{task.job}</span>
          {task.tokenLabel === undefined ? null : <span className="mbh-tok">{task.tokenLabel}</span>}
          <span className={failed ? 'mbh-badge is-fail' : task.tone === 'token' ? 'mbh-badge is-token' : 'mbh-badge'}>
            {task.badge}
          </span>
        </span>
        <span className="mbh-title">{task.title === undefined ? '' : `「${task.title}」`}</span>
        <span className="mbh-note">{task.note ?? ''}</span>
      </span>
    </>
  )
  if (onOpen === undefined) return <div className="mbh-task">{body}</div>
  return (
    <button
      type="button"
      className={`mbh-task mbh-task--clickable${selected === true ? ' is-selected' : ''}`}
      aria-label={openLabel}
      aria-haspopup="dialog"
      {...(selected === true ? { 'aria-current': 'true' as const } : {})}
      onClick={onOpen}
    >
      {body}
    </button>
  )
}

export function HomePage({
  language,
  timeZone,
  screen,
  onLoadEarlier,
  hasMoreTasks,
  loadingEarlier,
  onOpenTask,
  selectedTaskId,
  headerActions,
  selectedRoleId,
  onToggleRole,
  tasksLoading,
  tasksError,
  onRetryTasks,
  hasMoreLogs,
  loadingEarlierLogs,
  onLoadEarlierLogs,
  onRetryTerminal,
  terminalLoading,
  terminalError,
  canOpenCapability,
  onOpenCapability,
  returnFocus,
  onReturnFocusHandled
}: HomePageProps): React.ReactElement {
  const copy = platformText[language].home
  const active = usePageActive()
  // 角色与岗位只列各能力的岗位（member）；固定角色（中枢/对外频道）只在舞台里出现，不在这一栏占卡。
  const roleCards = screen.roles.filter((role) => role.kind === 'member')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const nodesRef = useRef<HTMLDivElement | null>(null)
  const floatsRef = useRef<HTMLDivElement | null>(null)
  const packetsRef = useRef<HTMLDivElement | null>(null)
  const terminalRef = useRef<HTMLDivElement | null>(null)
  const sceneRef = useRef<HomeSceneHandle | null>(null)
  const [statusSlot, setStatusSlot] = useState<HTMLDivElement | null>(null)
  /** 任务列表底部的零高度哨兵：滚进视口就取更早一页（与殿容器同一套 useElementInViewport）。 */
  const tasksSentinelRef = useRef<HTMLDivElement | null>(null)
  const tasksSentinelInView = useElementInViewport(tasksSentinelRef, '200px', 250, false)
  const screenRef = useRef(screen)
  screenRef.current = screen
  // 场景是命令式 DOM：节点回调读 ref，避免重渲染后旧闭包；可点性变化进 sceneStructure 触发重建。
  const canOpenCapabilityRef = useRef(canOpenCapability)
  canOpenCapabilityRef.current = canOpenCapability
  const onOpenCapabilityRef = useRef(onOpenCapability)
  onOpenCapabilityRef.current = onOpenCapability
  const openableRoles = useMemo(
    () => screen.roles.map((role) => (
      role.capabilityId !== undefined
        && onOpenCapability !== undefined
        && canOpenCapability?.(role.capabilityId) === true
        ? `${role.id}:${role.capabilityId}`
        : ''
    )).join('|'),
    [screen.roles, canOpenCapability, onOpenCapability]
  )

  /**
   * 场景结构（座位）指纹：结构不变时数据更新走 `scene.update`，不重建场景——
   * 否则每来一条记录/流水都会销毁重建：96s 慢转走不完、旋转瞬移、粒子清空、终端重播、悬停丢失。
   */
  const sceneStructure = useMemo(
    () =>
      JSON.stringify(
        screen.roles.map((role) => [
          role.id,
          role.kind,
          role.name,
          role.roleTitle,
          role.accent,
          role.avatarUrl ?? null,
          role.ordinal ?? null,
          role.channels ?? null,
          role.capabilityId ?? null
        ])
      ) + `::${openableRoles}`,
    [screen.roles, openableRoles]
  )

  const avatarById = useMemo(() => {
    const map = new Map<string, string>()
    for (const role of screen.roles) {
      if (role.avatarUrl !== undefined) map.set(role.id, role.avatarUrl)
    }
    return map
  }, [screen.roles])

  const taskGroups = useMemo(() => {
    const groups: { day: string; items: ResolvedHomeTask[] }[] = []
    for (const task of screen.tasks) {
      const existing = groups.find((group) => group.day === task.day)
      if (existing === undefined) groups.push({ day: task.day, items: [task] })
      else existing.items.push(task)
    }
    return groups
  }, [screen.tasks])

  useEffect(() => {
    const root = rootRef.current
    const stage = stageRef.current
    const canvas = canvasRef.current
    const nodes = nodesRef.current
    const floats = floatsRef.current
    const packets = packetsRef.current
    const terminal = terminalRef.current
    if (
      root === null ||
      stage === null ||
      canvas === null ||
      nodes === null ||
      floats === null ||
      packets === null ||
      terminal === null
    ) {
      return undefined
    }
    const scene = mountHomeScene(
      { root, stage, canvas, nodes, floats, packets, terminal },
      screenRef.current,
      createHomeSceneText(language, timeZone),
      {
        canOpen: (role) => role.capabilityId !== undefined
          && onOpenCapabilityRef.current !== undefined
          && canOpenCapabilityRef.current?.(role.capabilityId) === true,
        open: (role, trigger) => {
          if (role.capabilityId !== undefined) onOpenCapabilityRef.current?.(role.capabilityId, trigger ?? null)
        },
        label: (name) => fillTemplate(copy.panels.openCapability, { name })
      }
    )
    sceneRef.current = scene
    return () => {
      sceneRef.current = null
      scene.destroy()
    }
  }, [language, sceneStructure, timeZone])

  useEffect(() => {
    sceneRef.current?.update(screen)
  }, [screen])

  /**
   * 滚到底自动加载更早记录：哨兵进视口触发一次；加载中、已到底、首屏加载/错误态都不触发，
   * 错误态只由 StateView 的重试按钮显式重试（不自动重试）。
   */
  useEffect(() => {
    if (!tasksSentinelInView) return
    if (hasMoreTasks !== true || loadingEarlier === true || tasksError !== undefined || tasksLoading === true) return
    onLoadEarlier?.()
  }, [tasksSentinelInView, hasMoreTasks, loadingEarlier, tasksError, tasksLoading, onLoadEarlier])

  useEffect(() => {
    if (!active) return
    sceneRef.current?.relayout()
  }, [active])

  // 从能力隐藏页返回首页：只处理这一次请求；节点已由上面的场景 effect 挂好。
  const handledReturnFocusRef = useRef<HomeReturnFocusRequest | undefined>(undefined)
  useEffect(() => {
    if (returnFocus === undefined) {
      handledReturnFocusRef.current = undefined
      return
    }
    if (!active || handledReturnFocusRef.current === returnFocus) return
    handledReturnFocusRef.current = returnFocus
    const root = rootRef.current
    if (root !== null) {
      const role = screen.roles.find((entry) => entry.capabilityId === returnFocus.capabilityId)
      if (role !== undefined) {
        const target = [...root.querySelectorAll<HTMLElement>('[data-home-role]')]
          .find((node) => node.dataset.homeRole === role.id)
        if (target !== undefined && target.tagName === 'BUTTON' && !target.hasAttribute('disabled')) {
          target.focus({ preventScroll: true })
        }
      }
    }
    onReturnFocusHandled?.()
  }, [active, returnFocus, screen.roles, onReturnFocusHandled])

  /** zsh 滚到顶（最早边界）自动取更早一页；加载中/已到最早不重复触发。 */
  useEffect(() => {
    const terminal = terminalRef.current
    if (terminal === null) return undefined
    const onScroll = (): void => {
      if (terminal.scrollTop > 8) return
      if (hasMoreLogs !== true || loadingEarlierLogs === true || onLoadEarlierLogs === undefined) return
      onLoadEarlierLogs()
    }
    terminal.addEventListener('scroll', onScroll)
    return () => terminal.removeEventListener('scroll', onScroll)
  }, [hasMoreLogs, loadingEarlierLogs, onLoadEarlierLogs])

  return (
    <div className="mbh-root" ref={rootRef}>
      <HomeHeaderStatusProvider target={statusSlot}>
      <div className="mbh-app">
        <header className="mbh-header">
          <div className="mbh-brand">
            <h1>{screen.title}</h1>
          </div>
          <div className="mbh-actions">
            <div className="mbh-pill is-live">{copy.pills.live}</div>
            {headerActions}
          </div>
        </header>
        <div className="mbh-header-status" ref={setStatusSlot} />

        <div className="mbh-stage" ref={stageRef}>
          <canvas className="mbh-canvas" ref={canvasRef} />
          <div ref={floatsRef} />
          <div ref={nodesRef} />
          <div ref={packetsRef} />
          <div className="mbh-legend">
            <span>
              <i className="mbh-c" />
              {copy.legend.skill}
            </span>
            <span>
              <i className="mbh-v" />
              {copy.legend.file}
            </span>
            <span>
              <i className="mbh-g" />
              {copy.legend.eval}
            </span>
            <span>
              <i className="mbh-m" />
              {copy.legend.packet}
            </span>
          </div>
        </div>

        <footer className="mbh-footer">
          <div className="mbh-panel mbh-panel-left">
            <h3>
              {copy.panels.roles} {fillTemplate(copy.panels.rolesCount, { count: roleCards.length })}
            </h3>
            {roleCards.length === 0 ? (
              <StateView state="empty" reasonCode="not-yet" />
            ) : (
              <div className="mbh-cards">
                {roleCards.map((role) => (
                  <HomeRoleCard
                    key={role.id}
                    role={role}
                    statusLabel={copy.status[role.status]}
                    selected={selectedRoleId === role.id}
                    {...(onToggleRole === undefined ? {} : {
                      onToggle: () => onToggleRole(role.id),
                      label: fillTemplate(copy.panels.filterRole, { name: role.name })
                    })}
                  />
                ))}
              </div>
            )}
            <div className="mbh-duty-strip">
              {screen.duty.actorId === undefined ? null : (
                <img className="mbh-duty-av" src={avatarById.get(screen.duty.actorId) ?? ''} alt="" draggable={false} />
              )}
              <span className="mbh-k">{screen.duty.label}</span>
              {screen.duty.facts.map((fact) => (
                <span className="mbh-m" key={fact}>
                  {fact}
                </span>
              ))}
            </div>
            <div className="mbh-task-head">
              <div className="mbh-task-title">{screen.usage.title}</div>
              <div className="mbh-task-meta">{screen.usage.meta}</div>
            </div>
            <div className="mbh-tasks">
              {tasksError !== undefined ? (
                <StateView
                  state="error"
                  reasonCode="operation-failed"
                  details={{ bodyText: tasksError }}
                  action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: onRetryTasks ?? (() => undefined) }}
                />
              ) : tasksLoading === true ? (
                <StateView state="loading" />
              ) : taskGroups.length === 0 ? (
                screen.tasksHiddenFixedRoles === true
                  ? <p className="mbh-tasks-fixed-role-note">{copy.panels.tasksFixedRoleOnly}</p>
                  : <StateView state="empty" reasonCode="not-yet" />
              ) : taskGroups.map((group) => (
                <section className="mbh-day-group" key={group.day}>
                  <div className="mbh-day-title">
                    <span>{group.day}</span>
                    <span className="mbh-day-count">{fillTemplate(copy.panels.taskCount, { count: group.items.length })}</span>
                  </div>
                  <div className="mbh-day-grid">
                    {group.items.map((task) => (
                      <HomeTaskItem
                        key={task.id}
                        task={task}
                        avatarUrl={task.actorId === undefined ? undefined : avatarById.get(task.actorId) ?? agentAvatarUrlOf(task.actorId)}
                        {...(onOpenTask === undefined ? {} : { onOpen: () => onOpenTask(task.id), openLabel: fillTemplate(copy.panels.openTask, { name: task.actorName, job: task.job, badge: task.badge }) })}
                        selected={selectedTaskId === task.id}
                      />
                    ))}
                  </div>
                </section>
              ))}
              <div ref={tasksSentinelRef} className="mbh-tasks__sentinel" aria-hidden="true" />
            </div>
          </div>
          <div className="mbh-panel mbh-panel-right">
            <h3>{screen.terminalTitle}</h3>
            {terminalError !== undefined ? (
              <StateView
                state="error"
                reasonCode="operation-failed"
                details={{ bodyText: terminalError }}
                action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: onRetryTerminal ?? (() => undefined) }}
              />
            ) : terminalLoading === true ? (
              <StateView state="loading" />
            ) : screen.terminalIntro.length === 0 ? (
              <p className="mbh-term-empty">{copy.terminal.empty}</p>
            ) : null}
            <div
              className="mbh-term"
              ref={terminalRef}
              role="region"
              tabIndex={0}
              aria-label={screen.terminalTitle}
            />
          </div>
        </footer>
      </div>
      </HomeHeaderStatusProvider>
    </div>
  )
}
