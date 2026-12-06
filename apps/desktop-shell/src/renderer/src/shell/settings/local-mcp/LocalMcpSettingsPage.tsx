import { useState } from 'react'
import { Button, Switch } from 'antd'
import { Check, Copy, Eye, EyeOff } from 'lucide-react'

import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { useConfirm } from '@platform/ui/components/confirm'
import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { SettingsRow } from '@platform/ui/components/settings-row'
import { StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'

import { copyTextToClipboard } from '../../clipboard'
import { SettingInfoPopover } from '../SettingInfoPopover'
import type { LocalMcpBridge } from './localMcpBridge'
import {
  LOCAL_MCP_ADDRESS_HINT,
  LOCAL_MCP_ADDRESS_HINT_LABEL,
  LOCAL_MCP_COPY_ADDRESS,
  LOCAL_MCP_COPY_TOKEN,
  LOCAL_MCP_RESET_HINT,
  LOCAL_MCP_RESET_HINT_LABEL,
  LOCAL_MCP_STATUS_RUNNING,
  LOCAL_MCP_STATUS_STOPPED,
  LOCAL_MCP_SWITCH_HINT,
  LOCAL_MCP_SWITCH_HINT_LABEL,
  LOCAL_MCP_TOKEN_HIDE,
  LOCAL_MCP_TOKEN_HINT,
  LOCAL_MCP_TOKEN_HINT_LABEL,
  LOCAL_MCP_TOKEN_SHOW,
  LOCAL_MCP_TOOLS_HINT,
  LOCAL_MCP_TOOLS_HINT_LABEL,
  localMcpKeyText,
  localMcpText,
  portFromLastError,
  type LocalMcpText
} from './localMcpText'
import { useLocalMcpSettings } from './useLocalMcpSettings'
import './localMcpSettings.css'

/**
 * 设置 → 本机 MCP（用户 2026-12-07：让本机的其它程序通过 MCP 读观潮的数据）。
 *
 * 这一屏只有一件事要做：**让读者把两个值抄到别处**（地址、令牌），并且随时能关掉它。
 * 所以四行固定是「开关 / 地址 / 令牌 / 可用工具」，第五行是重置令牌。
 *
 * 三条写进结构、不靠评审：
 * - **关着时不是空白**：地址与令牌那两格说「打开开关后这里显示地址」，这是事实，不是「未知」；
 *   它们也不显示上一次的残留值——那会让人以为端点还活着；
 * - **令牌默认掩码**，展开后可看、可复制；掩码态点复制复制的是真值，不是 `••••`；
 * - **重试只在可能成功时给**：端口被占用给重试（腾出端口后重试真的能成），
 *   「这三条 IPC 没接」不给动作（重试永远同一个结果）。
 */
export function LocalMcpSettingsPage(props: {
  language: AppLanguage
  title?: string
  /** 只在测试里传；`null` = 明确按「没接线」渲染。 */
  client?: LocalMcpBridge | null
}): React.ReactElement {
  const text = localMcpText[props.language]
  const settings = useLocalMcpSettings(props.client)
  const confirm = useConfirm()
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState<'address' | 'token' | null>(null)

  const resolveText = (key: string): string => localMcpKeyText(key, text)
  const data = settings.state.status === 'ready' ? settings.state.data : null
  /**
   * 地址与令牌是「能抄走的值」，只在开关打开时才成立：
   * 关着的时候令牌还在盘上（那是给下次打开用的），但把上一次的令牌摆在界面上会让人以为端点还活着。
   */
  const showEndpoint = data !== null && data.enabled

  async function copy(kind: 'address' | 'token', value: string): Promise<void> {
    if (value.length === 0) return
    await copyTextToClipboard(value)
    setCopied(kind)
  }

  function askReset(): void {
    confirm({
      title: text.resetConfirmTitle,
      description: text.resetConfirmBody,
      confirmLabel: text.resetConfirmOk,
      cancelLabel: text.resetConfirmCancel,
      tone: 'danger',
      onConfirm: async () => {
        await settings.resetToken()
      }
    })
  }

  return (
    <section className="settings-detail-pane local-mcp-pane">
      <div className="section-heading">
        <span>{props.title ?? text.title}</span>
      </div>

      {settings.state.status === 'loading' ? <LoadingState label={text.loading} /> : null}

      {/* 桥不存在：不给动作。重试读到的还是「没接」。 */}
      {settings.state.status === 'not-wired' ? (
        <StateView state="disabled" reasonCode="capability-not-wired" />
      ) : null}

      {settings.state.status === 'error' ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: 'ui.state.action.retry', onSelect: () => void settings.reload() }}
        />
      ) : null}

      {/*
        state-ternary: reviewed — 这一枝画的是「读到了」之后的正文；三个终态各自都有可见输出
        （加载中、没接、读不出），读失败不会把正文藏成一个空白页。
      */}
      {data !== null ? (
        <div className="local-mcp-card">
          <div className="local-mcp-group">
            <h3 className="local-mcp-group-title">{text.endpointGroup}</h3>

            {settings.writeFailed ? <InlineNotice tone="danger">{text.writeFailed}</InlineNotice> : null}

            <div className="local-mcp-rows">
              <SettingsRow
                rowClassName="local-mcp-row"
                copyClassName="local-mcp-copy"
                controlWrapperClassName="local-mcp-control"
                rowAttributes={{ 'data-row': 'switch' }}
                label={
                  <span className="local-mcp-head">
                    <strong>{text.switchRow}</strong>
                    <SettingInfoPopover
                      hintKey={LOCAL_MCP_SWITCH_HINT}
                      infoLabelKey={LOCAL_MCP_SWITCH_HINT_LABEL}
                      resolveText={resolveText}
                    />
                  </span>
                }
              >
                <StatusPill
                  tone={data.running ? 'ok' : 'muted'}
                  labelKey={data.running ? LOCAL_MCP_STATUS_RUNNING : LOCAL_MCP_STATUS_STOPPED}
                  resolveText={resolveText}
                />
                <Switch
                  checked={data.enabled}
                  aria-label={text.switchRow}
                  disabled={settings.busy}
                  onChange={(next) => void settings.setEnabled(next)}
                  data-row-switch="local-mcp"
                />
              </SettingsRow>

              <SettingsRow
                rowClassName="local-mcp-row"
                copyClassName="local-mcp-copy"
                controlWrapperClassName="local-mcp-control"
                rowAttributes={{ 'data-row': 'address' }}
                label={
                  <span className="local-mcp-head">
                    <span>{text.addressRow}</span>
                    <SettingInfoPopover
                      hintKey={LOCAL_MCP_ADDRESS_HINT}
                      infoLabelKey={LOCAL_MCP_ADDRESS_HINT_LABEL}
                      resolveText={resolveText}
                    />
                  </span>
                }
              >
                {!showEndpoint || data.url === null ? (
                  <span className="local-mcp-muted">{text.addressWhenOff}</span>
                ) : (
                  <>
                    <code className="local-mcp-value" data-local-mcp-address>
                      {data.url}
                    </code>
                    <IconButton
                      ariaLabelKey={LOCAL_MCP_COPY_ADDRESS}
                      icon={copied === 'address' ? Check : Copy}
                      size="sm"
                      variant="plain"
                      resolveText={resolveText}
                      onSelect={() => void copy('address', data.url ?? '')}
                    />
                  </>
                )}
              </SettingsRow>

              <SettingsRow
                rowClassName="local-mcp-row"
                copyClassName="local-mcp-copy"
                controlWrapperClassName="local-mcp-control"
                rowAttributes={{ 'data-row': 'token' }}
                label={
                  <span className="local-mcp-head">
                    <span>{text.tokenRow}</span>
                    <SettingInfoPopover
                      hintKey={LOCAL_MCP_TOKEN_HINT}
                      infoLabelKey={LOCAL_MCP_TOKEN_HINT_LABEL}
                      resolveText={resolveText}
                    />
                  </span>
                }
              >
                {!showEndpoint || data.token.length === 0 ? (
                  <span className="local-mcp-muted">{text.tokenWhenOff}</span>
                ) : (
                  <>
                    <code className="local-mcp-value" data-local-mcp-token data-revealed={revealed ? 'true' : 'false'}>
                      {revealed ? data.token : text.mask}
                    </code>
                    <IconButton
                      ariaLabelKey={revealed ? LOCAL_MCP_TOKEN_HIDE : LOCAL_MCP_TOKEN_SHOW}
                      icon={revealed ? EyeOff : Eye}
                      size="sm"
                      variant="plain"
                      resolveText={resolveText}
                      onSelect={() => setRevealed((current) => !current)}
                    />
                    <IconButton
                      ariaLabelKey={LOCAL_MCP_COPY_TOKEN}
                      icon={copied === 'token' ? Check : Copy}
                      size="sm"
                      variant="plain"
                      resolveText={resolveText}
                      onSelect={() => void copy('token', data.token)}
                    />
                  </>
                )}
              </SettingsRow>

              <SettingsRow
                rowClassName="local-mcp-row"
                copyClassName="local-mcp-copy"
                controlWrapperClassName="local-mcp-control"
                rowAttributes={{ 'data-row': 'tools' }}
                label={
                  <span className="local-mcp-head">
                    <span>{text.toolsRow}</span>
                    <SettingInfoPopover
                      hintKey={LOCAL_MCP_TOOLS_HINT}
                      infoLabelKey={LOCAL_MCP_TOOLS_HINT_LABEL}
                      resolveText={resolveText}
                    />
                  </span>
                }
              >
                <span className="local-mcp-value">{text.toolsValue(data.toolCount)}</span>
              </SettingsRow>

              <SettingsRow
                rowClassName="local-mcp-row"
                copyClassName="local-mcp-copy"
                controlWrapperClassName="local-mcp-control"
                rowAttributes={{ 'data-row': 'reset' }}
                label={
                  <span className="local-mcp-head">
                    <span>{text.resetRow}</span>
                    <SettingInfoPopover
                      hintKey={LOCAL_MCP_RESET_HINT}
                      infoLabelKey={LOCAL_MCP_RESET_HINT_LABEL}
                      resolveText={resolveText}
                    />
                  </span>
                }
              >
                <Button danger disabled={settings.busy || !showEndpoint} onClick={askReset} data-row-action="reset-token">
                  {text.resetAction}
                </Button>
              </SettingsRow>
            </div>

            {settings.resetDone ? <InlineNotice tone="info">{text.resetDone}</InlineNotice> : null}
            {settings.resetFailed ? <InlineNotice tone="danger">{text.resetFailed}</InlineNotice> : null}

            {data.lastError !== null ? <StartFailure text={text} lastError={data.lastError} onRetry={() => void settings.setEnabled(true)} /> : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}

/**
 * 「没能开始监听」这一块。两种原因两种句子：
 *
 * - 端口被占用（`port-in-use: 8790`）：**给重试**——腾出端口之后重试是真的能成，句子把前提写明；
 * - 其它：也给重试，但句子只说「再试一次，仍不行就重启观潮」，不把内部错误原文念给读者。
 *
 * 错误原文只进主进程日志，不上屏：`lastError` 可能是任何异常消息，里面可能有路径。
 */
function StartFailure(props: { text: LocalMcpText; lastError: string; onRetry: () => void }): React.ReactElement {
  const port = portFromLastError(props.lastError)
  if (port !== null) {
    return (
      <StateView
        state="error"
        reasonCode="operation-failed"
        size="sm"
        productReason={{
          key: 'mcp.reason.portInUse',
          params: { port },
          resolve: (key, params) => (key === 'mcp.reason.portInUse' ? props.text.reasonPortInUse(params?.port ?? '') : '')
        }}
        action={{ labelKey: 'ui.state.action.retry', onSelect: props.onRetry }}
      />
    )
  }
  return (
    <StateView
      state="error"
      reasonCode="operation-failed"
      size="sm"
      productReason={{
        key: 'mcp.reason.startFailed',
        resolve: (key) => (key === 'mcp.reason.startFailed' ? props.text.reasonStartFailed : '')
      }}
      action={{ labelKey: 'ui.state.action.retry', onSelect: props.onRetry }}
    />
  )
}