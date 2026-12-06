import type { AppLanguage } from '@platform/settings/schema/appSettings'

/**
 * 设置 → 本机 MCP 这一屏自己的文案表。
 *
 * 规矩与通知那屏一致：**屏幕上一个字面量都不许有**；解释句只进 ⓘ（键名以 `Hint` 结尾，
 * 正文门禁按名字守这一条），行内只留「字段名 / 当前值 / 控件 / 状态」四类文本。
 *
 * 这一屏说的是「别的程序能读我的数据」，所以每句都只讲读者能看见的事实：
 * 能读什么、听得见谁、关着的时候是什么样子。不写「已就绪」「安全」这类自证。
 */
export type LocalMcpText = {
  title: string
  endpointGroup: string
  switchRow: string
  /** ⓘ：只读、只听本机、默认关闭。 */
  switchHint: string
  switchHintLabel: string
  addressRow: string
  addressHint: string
  addressHintLabel: string
  /** 关着时地址那一格的话：不是「未知」，是「还没开始监听」。 */
  addressWhenOff: string
  copyAddress: string
  copyAddressDone: string
  tokenRow: string
  tokenHint: string
  tokenHintLabel: string
  tokenShow: string
  tokenHide: string
  copyToken: string
  copyTokenDone: string
  tokenWhenOff: string
  /** 掩码只用它一处，别在页面里再写一遍。 */
  mask: string
  toolsRow: string
  toolsHint: string
  toolsHintLabel: string
  toolsValue: (count: number) => string
  resetRow: string
  resetAction: string
  resetHint: string
  resetHintLabel: string
  resetConfirmTitle: string
  resetConfirmBody: string
  resetConfirmOk: string
  resetConfirmCancel: string
  resetDone: string
  resetFailed: string
  /** 开关没存上：不点亮、不假装成功、不显示内部码。 */
  writeFailed: string
  loading: string
  statusRunning: string
  statusStopped: string
  /** 端口被占用：确定性失败也要能重试——腾出端口之后重试才有意义，所以句子必须写明前提。 */
  reasonPortInUse: (port: string) => string
  reasonStartFailed: string
}

const zh: LocalMcpText = {
  title: '本机 MCP',
  endpointGroup: '本机端点',
  switchRow: '允许本机其它程序通过 MCP 读取观潮数据',
  switchHint:
    '只读：能读数据，不能改设置、不能触发采集。只监听本机地址，同一个网络里的其它设备连不上。默认关闭，打开之后才开始监听。',
  switchHintLabel: '本机 MCP 开关说明',
  addressRow: '地址',
  addressHint: '填进对方的 MCP 配置里。端口固定，重启观潮之后地址不变。',
  addressHintLabel: '地址说明',
  addressWhenOff: '打开开关后这里显示地址',
  copyAddress: '复制地址',
  copyAddressDone: '地址已复制',
  tokenRow: '访问令牌',
  tokenHint: '默认遮住，展开后可以看、可以复制。它只存在这台机器上，不写日志。',
  tokenHintLabel: '访问令牌说明',
  tokenShow: '显示令牌',
  tokenHide: '隐藏令牌',
  copyToken: '复制令牌',
  copyTokenDone: '令牌已复制',
  tokenWhenOff: '打开开关后这里显示令牌',
  mask: '••••••••',
  toolsRow: '可用工具',
  toolsHint: '只读：读数据的工具都在，写类操作（改配置、触发采集）不开放。',
  toolsHintLabel: '可用工具说明',
  toolsValue: (count) => `${count} 个只读工具`,
  resetRow: '重置令牌',
  resetAction: '重置令牌',
  resetHint: '重置后旧令牌立即失效，已经填进对方配置里的令牌要重新填一次。',
  resetHintLabel: '重置令牌说明',
  resetConfirmTitle: '重置令牌？',
  resetConfirmBody: '旧令牌立即失效，已经填进其它程序配置里的令牌要重新填一次。',
  resetConfirmOk: '重置令牌',
  resetConfirmCancel: '取消',
  resetDone: '令牌已重置，旧令牌立即失效。',
  resetFailed: '没能重置令牌，这次没有改动。',
  writeFailed: '这次没有保存上，开关仍在原来的位置。',
  loading: '正在读取本机 MCP 状态…',
  statusRunning: '正在监听',
  statusStopped: '未监听',
  reasonPortInUse: (port) => `端口 ${port} 被占用，没能开始监听。腾出这个端口或退出占用它的程序，再试一次。`,
  reasonStartFailed: '没能开始监听。请再试一次；仍然不行就重启观潮。'
}

const en: LocalMcpText = {
  title: 'Local MCP',
  endpointGroup: 'This machine',
  switchRow: 'Let other programs on this machine read MacroBay data over MCP',
  switchHint:
    'Read-only: data can be read, but settings cannot be changed and collection cannot be triggered. It only listens on this machine, so other devices on the same network cannot reach it. Off by default; it starts listening only after you turn it on.',
  switchHintLabel: 'What the local MCP switch does',
  addressRow: 'Address',
  addressHint: 'Paste it into the other program’s MCP configuration. The port is fixed, so the address stays the same across restarts.',
  addressHintLabel: 'What the address is for',
  addressWhenOff: 'The address appears here after you turn the switch on',
  copyAddress: 'Copy address',
  copyAddressDone: 'Address copied',
  tokenRow: 'Access token',
  tokenHint: 'Masked by default; you can reveal and copy it. It lives only on this machine and is never logged.',
  tokenHintLabel: 'What the access token is for',
  tokenShow: 'Show token',
  tokenHide: 'Hide token',
  copyToken: 'Copy token',
  copyTokenDone: 'Token copied',
  tokenWhenOff: 'The token appears here after you turn the switch on',
  mask: '••••••••',
  toolsRow: 'Available tools',
  toolsHint: 'Read-only: every tool that reads data is available; write operations (changing settings, triggering collection) are not exposed.',
  toolsHintLabel: 'What the available tools are',
  toolsValue: (count) => `${count} read-only tools`,
  resetRow: 'Reset token',
  resetAction: 'Reset token',
  resetHint: 'Resetting invalidates the old token immediately, so any program already configured with it has to be updated.',
  resetHintLabel: 'What resetting the token does',
  resetConfirmTitle: 'Reset the token?',
  resetConfirmBody: 'The old token stops working immediately, so programs already configured with it must be updated.',
  resetConfirmOk: 'Reset token',
  resetConfirmCancel: 'Cancel',
  resetDone: 'Token reset. The old token no longer works.',
  resetFailed: 'The token was not reset and nothing changed.',
  writeFailed: 'This change was not saved, so the switch stayed where it was.',
  loading: 'Reading local MCP status…',
  statusRunning: 'Listening',
  statusStopped: 'Not listening',
  reasonPortInUse: (port) =>
    `Port ${port} is already in use, so MacroBay could not start listening. Free the port or quit the program using it, then try again.`,
  reasonStartFailed: 'MacroBay could not start listening. Try again; if it still fails, restart MacroBay.'
}

export const localMcpText: Record<AppLanguage, LocalMcpText> = {
  'zh-CN': zh,
  'en-US': en
}

/**
 * 说明句与读屏名的键：**一条一个导出常量**，不塞进对象。
 *
 * 两个原因，都不是风格：
 * - 正文门禁按「`xxx.yyyHint` 这类成员访问出现在哪」判，键挂在对象上就会在页面里留下 `.switchHint`，
 *   于是一句只喂给 ⓘ 的文案被当成正文命中；独立常量只交出键本身（通知那屏的 `HINT_KEY_*` 同形）；
 * - 句子仍然只住在 `.ts` 里、只由 ⓘ 解析，页面拿不到句子，也造不出来。
 */
export const LOCAL_MCP_SWITCH_HINT = 'settings.localMcp.hint.switch'
export const LOCAL_MCP_SWITCH_HINT_LABEL = 'settings.localMcp.hintLabel.switch'
export const LOCAL_MCP_ADDRESS_HINT = 'settings.localMcp.hint.address'
export const LOCAL_MCP_ADDRESS_HINT_LABEL = 'settings.localMcp.hintLabel.address'
export const LOCAL_MCP_TOKEN_HINT = 'settings.localMcp.hint.token'
export const LOCAL_MCP_TOKEN_HINT_LABEL = 'settings.localMcp.hintLabel.token'
export const LOCAL_MCP_TOOLS_HINT = 'settings.localMcp.hint.tools'
export const LOCAL_MCP_TOOLS_HINT_LABEL = 'settings.localMcp.hintLabel.tools'
export const LOCAL_MCP_RESET_HINT = 'settings.localMcp.hint.reset'
export const LOCAL_MCP_RESET_HINT_LABEL = 'settings.localMcp.hintLabel.reset'
export const LOCAL_MCP_COPY_ADDRESS = 'settings.localMcp.action.copyAddress'
export const LOCAL_MCP_TOKEN_SHOW = 'settings.localMcp.action.tokenShow'
export const LOCAL_MCP_TOKEN_HIDE = 'settings.localMcp.action.tokenHide'
export const LOCAL_MCP_COPY_TOKEN = 'settings.localMcp.action.copyToken'
export const LOCAL_MCP_STATUS_RUNNING = 'settings.localMcp.status.running'
export const LOCAL_MCP_STATUS_STOPPED = 'settings.localMcp.status.stopped'

/** ⓘ、图标按钮、状态药丸共用这一个解析器：键与句子只有这一处对应关系。 */
export function localMcpKeyText(key: string, text: LocalMcpText): string {
  switch (key) {
    case LOCAL_MCP_SWITCH_HINT:
      return text.switchHint
    case LOCAL_MCP_SWITCH_HINT_LABEL:
      return text.switchHintLabel
    case LOCAL_MCP_ADDRESS_HINT:
      return text.addressHint
    case LOCAL_MCP_ADDRESS_HINT_LABEL:
      return text.addressHintLabel
    case LOCAL_MCP_TOKEN_HINT:
      return text.tokenHint
    case LOCAL_MCP_TOKEN_HINT_LABEL:
      return text.tokenHintLabel
    case LOCAL_MCP_TOOLS_HINT:
      return text.toolsHint
    case LOCAL_MCP_TOOLS_HINT_LABEL:
      return text.toolsHintLabel
    case LOCAL_MCP_RESET_HINT:
      return text.resetHint
    case LOCAL_MCP_RESET_HINT_LABEL:
      return text.resetHintLabel
    case LOCAL_MCP_COPY_ADDRESS:
      return text.copyAddress
    case LOCAL_MCP_TOKEN_SHOW:
      return text.tokenShow
    case LOCAL_MCP_TOKEN_HIDE:
      return text.tokenHide
    case LOCAL_MCP_COPY_TOKEN:
      return text.copyToken
    case LOCAL_MCP_STATUS_RUNNING:
      return text.statusRunning
    case LOCAL_MCP_STATUS_STOPPED:
      return text.statusStopped
    default:
      return ''
  }
}

/** 端口从 `lastError` 里取：后端只回这一个形状，页面不猜别的写法。 */
export const PORT_IN_USE_PREFIX = 'port-in-use: '

export function portFromLastError(lastError: string): string | null {
  if (!lastError.startsWith(PORT_IN_USE_PREFIX)) return null
  const port = lastError.slice(PORT_IN_USE_PREFIX.length).trim()
  return port.length > 0 ? port : null
}