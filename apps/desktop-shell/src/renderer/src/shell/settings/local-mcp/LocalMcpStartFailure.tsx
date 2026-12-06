import { StateView } from '@platform/ui/components/state'

import { portFromLastError, type LocalMcpText } from './localMcpText'

/**
 * 「没能开始监听」这一块。两种原因两种句子：
 *
 * - 端口被占用（`port-in-use: 8790`）：**给重试**——腾出端口之后重试真的能成，所以句子里把
 *   「腾出端口」这个前提写明；没有前提的重试就是一颗必然失败的按钮；
 * - 其它：也给重试，但句子只说「再试一次，仍不行就重启观潮」。
 *
 * 错误原文只进主进程日志，不上屏：`lastError` 可能是任何异常消息，里面可能带本机路径。
 * 这也是它不放进 `details` 的原因——折叠区一展开，路径就在读者窗口里了。
 */
export function LocalMcpStartFailure(props: {
  text: LocalMcpText
  lastError: string
  onRetry: () => void
}): React.ReactElement {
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
          resolve: (key, params) =>
            key === 'mcp.reason.portInUse' ? props.text.reasonPortInUse(params?.port ?? '') : ''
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