/**
 * 首页（总览）页面正文。**位置**：壳层内置页，不 import 任何产品代码、源码零产品词。
 *
 * 结构照设计稿：页头（标题/标记/两个动作）｜舞台（canvas 网络 + 节点 + 浮层 + 任务包 + HUD + 图例）｜
 * 底部（左：角色卡 + 值班条 + 今日用量 + 工作记录；右：终端）。
 *
 * 静态版口径（用户 2026-12-17）：动作按钮照图保留但语义不可用；数据只来自传入的静态快照。
 */
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { useEffect, useMemo, useRef } from 'react'

import { platformText } from '../../i18n/platformText'
import type { ResolvedHomeRole, ResolvedHomeScreen, ResolvedHomeTask } from './homeScreenText'
import { mountHomeScene } from './homeScene'
import { createHomeSceneText, fillTemplate } from './homeText'
import './home.css'

export type HomePageProps = Readonly<{
  language: AppLanguage
  /** 读者的设置时区（终端时刻与「今天」都跟它走）；缺省用系统时区。 */
  timeZone?: string
  /** 产品侧静态快照（已按语言投影）；没有快照不是这一页的事——那由容器给空态/错误态。 */
  screen: ResolvedHomeScreen
}>

function HomeRoleCard({ role, statusLabel }: Readonly<{ role: ResolvedHomeRole; statusLabel: string }>): React.ReactElement {
  return (
    <div className="mbh-card" style={{ ['--accent' as string]: role.accent }}>
      <div className="mbh-cn">{role.name}</div>
      <div className="mbh-meta">{role.roleTitle}</div>
      <span className="mbh-st" data-status={role.status}>
        {statusLabel}
      </span>
      {role.usagePercent === undefined ? null : (
        <div className="mbh-bar">
          <i style={{ width: `${Math.max(0, Math.min(100, role.usagePercent))}%` }} />
        </div>
      )}
    </div>
  )
}

function HomeTaskItem({
  task,
  avatarUrl
}: Readonly<{ task: ResolvedHomeTask; avatarUrl: string | undefined }>): React.ReactElement {
  const failed = task.tone === 'fail'
  return (
    <div className="mbh-task">
      {avatarUrl === undefined ? null : <img className="mbh-tav" src={avatarUrl} alt="" draggable={false} />}
      <div className="mbh-tbody">
        <div className="mbh-who">
          <span className="mbh-whoname">{task.actorName}</span>
          <span className="mbh-time">{task.time}</span>
        </div>
        <div className="mbh-jobrow">
          <span className="mbh-job">{task.job}</span>
          {task.tokenLabel === undefined ? null : <span className="mbh-tok">{task.tokenLabel}</span>}
          <span className={failed ? 'mbh-badge is-fail' : task.tone === 'token' ? 'mbh-badge is-token' : 'mbh-badge'}>
            {task.badge}
          </span>
        </div>
        <div className="mbh-title">{task.title === undefined ? '' : `「${task.title}」`}</div>
        <div className="mbh-note">{task.note ?? ''}</div>
      </div>
    </div>
  )
}

export function HomePage({ language, timeZone, screen }: HomePageProps): React.ReactElement {
  const copy = platformText[language].home
  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const nodesRef = useRef<HTMLDivElement | null>(null)
  const floatsRef = useRef<HTMLDivElement | null>(null)
  const packetsRef = useRef<HTMLDivElement | null>(null)
  const terminalRef = useRef<HTMLDivElement | null>(null)
  const subtitleRef = useRef<HTMLDivElement | null>(null)
  const hudScanRef = useRef<HTMLDivElement | null>(null)
  const hudCamRef = useRef<HTMLDivElement | null>(null)
  const hudClockRef = useRef<HTMLDivElement | null>(null)
  const hudLoopRef = useRef<HTMLSpanElement | null>(null)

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
    const subtitle = subtitleRef.current
    const hudScan = hudScanRef.current
    const hudCam = hudCamRef.current
    const hudClock = hudClockRef.current
    const hudLoop = hudLoopRef.current
    if (
      root === null ||
      stage === null ||
      canvas === null ||
      nodes === null ||
      floats === null ||
      packets === null ||
      terminal === null ||
      subtitle === null ||
      hudScan === null ||
      hudCam === null ||
      hudClock === null ||
      hudLoop === null
    ) {
      return undefined
    }
    const scene = mountHomeScene(
      { root, stage, canvas, nodes, floats, packets, terminal, subtitle, hudScan, hudCam, hudClock, hudLoop },
      screen,
      createHomeSceneText(language, screen, timeZone)
    )
    return () => scene.destroy()
  }, [language, screen, timeZone])

  return (
    <div className="mbh-root" ref={rootRef}>
      <div className="mbh-app">
        <header className="mbh-header">
          <div className="mbh-brand">
            <h1>
              {screen.title}
              {screen.titleAccent === undefined ? null : <em>{screen.titleAccent}</em>}
            </h1>
            <div className="mbh-sub" ref={subtitleRef}>
              {screen.subtitle ?? ''}
            </div>
          </div>
          <div className="mbh-actions">
            <div className="mbh-pill is-demo">{copy.pills.demo}</div>
            <div className="mbh-pill is-live">{copy.pills.live}</div>
            {/* 照图保留；静态版没有动作，语义上不可用（读屏读「不可用」），不做假点击。 */}
            <button type="button" className="mbh-btn" disabled>
              {copy.actions.analyze}
            </button>
            <button type="button" className="mbh-btn" disabled>
              {copy.actions.generate}
            </button>
          </div>
        </header>

        <div className="mbh-stage" ref={stageRef}>
          <div className="mbh-hud is-tl">
            <div>{screen.hud.busLine}</div>
            <div ref={hudScanRef} />
            <div>{screen.hud.tagline}</div>
          </div>
          <div className="mbh-hud is-tr">
            <div ref={hudCamRef} />
            <div ref={hudClockRef} />
            <div>
              {copy.hud.loop} <span className="mbh-a" ref={hudLoopRef} />
            </div>
          </div>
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
              {copy.panels.roles} {fillTemplate(copy.panels.rolesCount, { count: screen.roles.length })}
            </h3>
            <div className="mbh-cards">
              {screen.roles.map((role) => (
                <HomeRoleCard key={role.id} role={role} statusLabel={copy.status[role.status]} />
              ))}
            </div>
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
              {taskGroups.map((group) => (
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
                        avatarUrl={task.actorId === undefined ? undefined : avatarById.get(task.actorId)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
          <div className="mbh-panel mbh-panel-right">
            <h3>{screen.terminalTitle}</h3>
            <div className="mbh-term" ref={terminalRef} />
          </div>
        </footer>
      </div>
    </div>
  )
}
