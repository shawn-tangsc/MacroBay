import { Button } from 'antd'
import { useCallback, useEffect, useState } from 'react'

import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { useConfirm } from '@platform/ui/components/confirm'
import { LoadingSpinner, LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'

import {
  agentRoleFailureText,
  agentRolesText
} from './agentRolesText'
import {
  readAgentRolesBridge,
  type AgentRoleRow,
  type AgentRolesBridge,
  type AgentRolesViewState
} from './agentRolesBridge'
import './agentRolesSettings.css'

/**
 * 设置 › AI 角色（用户 2026-12-10）。
 *
 * 这一屏只做一件事：**让读者能把某个角色「重置」成一只空的，同时不丢旧对话**。
 * 重置的语义（改名带走历史 + 原名新建）归主进程，界面只负责问一句、显示结果、说清旧对话在哪。
 *
 * 三条写进结构：
 * - **不做批量**：每行一个动作，只按 roleId 发一条；没有全选。
 * - **确认框写清楚新名字**：那个名字由主进程按同一处规则算出来（与真正写进去的逐字相同），
 *   界面不自己拼时间串。
 * - **失败落在那一行**：某个角色失败不影响其它行，也不把整屏变空白。
 */
export function AgentRolesSettingsPage(props: {
  language: AppLanguage
  /** 只在用例里传；`null` = 明确按「桥不在」渲染。 */
  client?: AgentRolesBridge | null
}): React.ReactElement {
  const text = agentRolesText[props.language]
  const confirm = useConfirm()
  const bridge = props.client === undefined ? readAgentRolesBridge() : props.client
  const [state, setState] = useState<AgentRolesViewState>({ status: 'loading' })
  /** 待应用：数组念明细（谁、变了什么），数字只用于兼容旧主进程。 */
  const pending = state.status === 'ready' ? state.pending : 0
  const pendingDetail = typeof pending === 'number' ? null : pending
  const pendingCount = typeof pending === 'number' ? pending : pending.length
  const readyRows = state.status === 'ready' ? state.rows : []
  const rosterRows = readyRows.filter((row) => row.group !== 'platform')
  const platformRows = readyRows.filter((row) => row.group === 'platform')
  const [busyRoleId, setBusyRoleId] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const [rebuildFailed, setRebuildFailed] = useState(false)
  const [rowFailures, setRowFailures] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    if (bridge === null) {
      setState({ status: 'not-wired' })
      return
    }
    try {
      const snapshot = await bridge.list()
      if (snapshot.failure !== undefined) {
        // 整份配置不可用：整屏一条状态，不画角色行（读不出来时我们不知道有哪几行）。
        const kind = snapshot.failure.kind
        if (kind === 'roster-unavailable' || kind === 'roster-missing') {
          setState({ status: 'unavailable', reason: kind === 'roster-missing' ? 'missing' : (snapshot.failure.reason ?? 'unreadable') })
          return
        }
        setState({ status: 'error' })
        return
      }
      setState({
        status: 'ready',
        rows: snapshot.rows,
        pending: snapshot.pending,
        // 恢复后、第一次对账完成前仍要禁用重置；不许「这次读成功」就放开。
        reconciling: snapshot.reconciling === true
      })
    } catch {
      setState({ status: 'error' })
    }
  }, [bridge])

  useEffect(() => {
    let alive = true
    void (async () => {
      if (!alive) return
      await load()
    })()
    return () => { alive = false }
  }, [load])

  const resetRole = (roleId: string): void => {
    if (bridge === null) return
    void (async () => {
      let preview: { name: string; messageCount?: number } | null = null
      try {
        const value = await bridge.previewReset(roleId)
        if (!('failure' in value)) preview = value
      } catch {
        preview = null
      }
      if (preview === null) {
        setRowFailures((current) => ({ ...current, [roleId]: text.failurePrefix }))
        return
      }
      confirm({
        title: text.resetTitle,
        // 删除类确认框要给代价，不给「会改名」那种已经不成立的话。
        description: text.confirmBody
          .replace('{name}', preview.name)
          .replace('{count}', preview.messageCount === undefined
            ? text.unknownMessageCount
            : text.messageCount(preview.messageCount)),
        confirmLabel: text.reset,
        cancelLabel: text.cancel,
        tone: 'default',
        onConfirm: async () => {
          setBusyRoleId(roleId)
          setRowFailures((current) => {
            const next = { ...current }
            delete next[roleId]
            return next
          })
          try {
            const outcome = await bridge.reset(roleId)
            if (outcome.failure !== undefined || outcome.failed !== undefined) {
              const kind = outcome.failure?.kind ?? outcome.failed?.stage
              setRowFailures((current) => ({ ...current, [roleId]: agentRoleFailureText(text, kind) }))
              return
            }
            setNotice(text.resetDone)
            await load()
          } catch {
            setRowFailures((current) => ({ ...current, [roleId]: text.failurePrefix }))
          } finally {
            setBusyRoleId(null)
          }
        }
      })
    })()
  }

  const rebuildConfiguration = (): void => {
    if (bridge === null || rebuilding) return
    setRebuilding(true)
    setRebuildFailed(false)
    void (async () => {
      try {
        const outcome = await bridge.rebuildConfig()
        if (outcome.ok) {
          await load()
        } else {
          setRebuildFailed(true)
        }
      } catch {
        setRebuildFailed(true)
      } finally {
        setRebuilding(false)
      }
    })()
  }

  const applyRoster = (count: number): void => {
    if (bridge === null) return
    const rebuild = pendingDetail === null
      ? null
      : pendingDetail.filter((item) => item.changes.some((change) => change !== 'instructions')).length
    confirm({
      title: text.applyTitle,
      // 只改人设的批不写「不可恢复」；只要有一只涉及重建就必须写。
      description: rebuild === null
        ? text.applyBody
        : rebuild > 0
          ? text.applyScopeWithRebuild(count, rebuild)
          : text.applyScopeOnlyCopy(count),
      confirmLabel: text.apply,
      cancelLabel: text.cancel,
      tone: 'danger',
      onConfirm: async () => {
        setApplying(true)
        try {
          const outcome = await bridge.apply()
          if (outcome.failure !== undefined) {
            setNotice(agentRoleFailureText(text, outcome.failure.kind))
          } else {
            setNotice(text.applyDone(outcome.created, outcome.retired))
          }
          await load()
        } catch {
          setNotice(text.failurePrefix)
        } finally {
          setApplying(false)
          void pending
        }
      }
    })
  }

  const renderRow = (row: AgentRoleRow): React.ReactElement => (
    <li key={row.roleId} className="agent-role-row" data-agent-role={row.roleId}>
      <span className="agent-role-name">{row.name}</span>
      <span className="agent-role-size">
        {row.sessionBytes === undefined ? text.unknownSessionSize : text.sessionSize(row.sessionBytes)}
      </span>
      {row.rebuiltReason !== undefined ? (
        <span className="agent-role-rebuilt" data-row-rebuilt={row.roleId}>{text.rebuiltNotice}</span>
      ) : null}
      {rowFailures[row.roleId] !== undefined ? (
        <span className="agent-role-failure" role="alert">{rowFailures[row.roleId]}</span>
      ) : null}
      <Button
        type="link"
        size="small"
        disabled={busyRoleId !== null || (state.status === 'ready' && state.reconciling)}
        {...(state.status === 'ready' && state.reconciling
          ? { 'aria-describedby': 'agent-roles-reconciling' }
          : {})}
        onClick={() => resetRole(row.roleId)}>
        {busyRoleId === row.roleId ? text.resetting : text.reset}
      </Button>
    </li>
  )
  const renderRows = (rows: readonly AgentRoleRow[]): React.ReactElement | null =>
    rows.length === 0 ? null : <ul className="agent-roles-list">{rows.map(renderRow)}</ul>

  return (
    <section className="settings-detail-pane agent-roles-pane" data-agent-roles>
      <div className="section-heading">
        <span>{text.title}</span>
      </div>

      {state.status === 'loading' ? <LoadingState label={text.reload} /> : null}
      {state.status === 'not-wired' ? <StateView state="disabled" reasonCode="capability-not-wired" /> : null}
      {state.status === 'unavailable' ? (
        <div className="agent-roles-unavailable" data-agent-roles-unavailable={state.reason}>
          {/* 两句话必须是两种状态：文件坏了 vs 还没建立。共用一句就再也分不清。 */}
          <StateView
            state="error"
            reasonCode="unreadable"
            productReason={{
              key: 'airoles.unavailable',
              resolve: () => (state.reason === 'missing' ? text.unavailableMissing : text.unavailableUnreadable)
            }}
            action={{ labelKey: 'ui.state.action.retry', onSelect: () => { void load() } }}
          />
          {/*
            「重建角色配置」是这一状态唯一的出路。StateView 的动作名是闭集、没有这个键，
            所以按规矩登记「组件表达不了」：动作槽给 retry（再读一次，真动作），出路按钮放在它下面，
            名字逐字与手机那句一致。要在动作槽里放它，得先给 StateView 加一个动作键（契约变更）。
          */}
          <div className="agent-roles-rebuild-row">
            <Button
              disabled={rebuilding}
              onClick={rebuildConfiguration}
              data-agent-roles-rebuild>
              {rebuilding
                ? <><LoadingSpinner size="sm" /> {text.rebuilding}</>
                : text.rebuildConfig}
            </Button>
            {rebuildFailed ? <span className="agent-role-failure" role="alert">{text.rebuildFailed}</span> : null}
          </div>
        </div>
      ) : null}
      {state.status === 'error' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: 'ui.state.action.retry', onSelect: () => { void load() } }}
        />
      ) : null}
      {state.status === 'ready' ? (
        <>
          <p className="agent-roles-intro">{text.intro}</p>
          {pendingCount > 0 ? (
            <div className="agent-roles-pending" data-agent-roles-pending>
              <ul className="agent-roles-pending-list">
                {pendingDetail === null
                  // 主进程还没给明细：只念个数，不假装知道是谁。
                  ? <li>{text.pending(pendingCount)}</li>
                  : pendingDetail.map((item) => {
                    const inList = state.rows.some((row) => row.roleId === item.roleId)
                    return (
                      <li key={item.roleId} data-pending-role={item.roleId}>
                        <span>
                          {item.changes.length === 0
                            ? item.name
                            : text.pendingItem(item.name, item.changes.map((change) => text.pendingChange[change]))}
                        </span>
                        {inList ? null : (
                          <span className="agent-roles-pending-note">{text.notInList}</span>
                        )}
                      </li>
                    )
                  })}
              </ul>
              <Button type="link" size="small" disabled={applying} onClick={() => applyRoster(pendingCount)}>
                {applying ? text.applying : text.apply}
              </Button>
            </div>
          ) : null}
          {state.reconciling ? (
            <p className="agent-roles-notice" role="status" id="agent-roles-reconciling">
              {text.reconcilingNote}
            </p>
          ) : null}
          {notice !== null ? <p className="agent-roles-notice" role="status">{notice}</p> : null}
          {state.rows.length === 0 ? <StateView state="empty" reasonCode="nothing-in-window" /> : null}
          {renderRows(rosterRows)}
          {platformRows.length > 0 ? (
            <>
              {/* 祖师爷 / 小道童不在 12 生肖那组里：单独标一组，否则读者以为它们不存在。 */}
              <h3 className="agent-roles-group-title">{text.platformGroup}</h3>
              {renderRows(platformRows)}
            </>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
