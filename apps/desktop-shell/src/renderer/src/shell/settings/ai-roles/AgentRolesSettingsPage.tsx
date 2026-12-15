import { Button } from 'antd'
import { useCallback, useEffect, useState } from 'react'

import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { useConfirm } from '@platform/ui/components/confirm'
import { LoadingState } from '@platform/ui/components/loading'
import { InlineNotice } from '@platform/ui/components/inline-notice'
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
 * 2026-12-13 用户下令删掉重置：这一屏不再有任何清会话的动作，也不再有逐行按钮。
 *
 * 它现在只做两件事：**显示每个角色与它的历史大小**、**把清单变更应用下去**（建缺失、停用多余的）。
 * 清空上下文唯一的路是应用启动时换段，界面上不提供入口。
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
  const [applying, setApplying] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const [rebuildFailed, setRebuildFailed] = useState(false)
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
    // 应用不再重建任何会话（重置已删）；有退役项时它真的会删，确认框必须说「删除」而不是「停用」。
    void count
    const retires = pendingDetail !== null && pendingDetail.some((item) => item.changes.includes('retire'))
    confirm({
      title: text.applyTitle,
      description: retires ? text.applyBodyWithRetire : text.applyBody,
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
    </li>
  )
  const renderRows = (rows: readonly AgentRoleRow[]): React.ReactElement | null =>
    rows.length === 0 ? null : <ul className="agent-roles-list">{rows.map(renderRow)}</ul>

  return (
    <section className="settings-detail-pane agent-roles-pane" data-agent-roles>
      <div className="section-heading">
        <span>{text.title}</span>
      </div>

      {state.status === 'loading' ? <LoadingState label={text.loading} /> : null}
      {state.status === 'not-wired' ? <StateView state="disabled" reasonCode="capability-not-wired" /> : null}
      {state.status === 'unavailable' ? (
        <div className="agent-roles-unavailable" data-agent-roles-unavailable={state.reason}>
          {/* 两句话必须是两种状态：文件坏了 vs 还没建立。共用一句就再也分不清。 */}
          {rebuilding ? (
            <StateView state="loading" />
          ) : (
            <StateView
              state="error"
              reasonCode="unreadable"
              productReason={{
                key: 'airoles.unavailable',
                resolve: () => (state.reason === 'missing' ? text.unavailableMissing : text.unavailableUnreadable)
              }}
              // 这个状态下唯一的出路是重写配置文件；「重试」只是再读同一个坏文件。
              action={{ labelKey: 'ui.state.action.rebuild-roster', onSelect: rebuildConfiguration }}
            />
          )}
          {rebuildFailed ? (
            <div className="agent-role-failure">
              <InlineNotice tone="danger">{text.rebuildFailed}</InlineNotice>
            </div>
          ) : null}
        </div>
      ) : null}
      {/* state-ternary: reviewed — 错误位只画一个 StateView，正文内容在 ready 分支单独渲染，读失败不会连内容一起藏掉。 */}
      {state.status === 'error' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: 'ui.state.action.retry', onSelect: () => { void load() } }}
        />
      ) : null}
      {/* state-ternary: reviewed — ready 是唯一有数据的态，空表仍按 rows 长度为 0 交给 StateView 空态，不由状态位藏内容。 */}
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
            // 这是**等待态**，不是说明句：走平台唯一的等待件（自带 role="status" / aria-busy）。
            <LoadingState layout="inline" size="sm" className="agent-roles-reconciling" label={text.reconciling} />
          ) : null}
          {notice !== null ? <p className="agent-roles-notice" role="status">{notice}</p> : null}
          {state.rows.length === 0 ? (
            <StateView
              state="empty"
              reasonCode="nothing-in-window"
              productReason={{ key: 'airoles.empty', resolve: () => text.empty }}
            />
          ) : null}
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
