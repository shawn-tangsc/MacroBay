import type { AppLanguage } from '../../settings/schema/appSettings'
import type { DispatchFailureReason } from '../../ai/agent-platform/channels/ChannelInboundExecutionCoordinator'

/**
 * 频道那条链路上「这一轮为什么没答上来」的**唯一文案表**（从 `channelsAndJobs` 抽出来：
 * 那个文件贴着 500 行上限，而这张表只会越加越长）。
 *
 * 三条口径：
 * - **真实原因说到手机上**：读者不该只看到「处理失败」这种套话；
 * - **每一种原因一句自己的话**：同一条兜底句吃掉两种病因，读者就不知道下一步该做什么
 *   （「没配对」要去开配对，「没允许执行」要去开开关，两件事）；
 * - **查不到就如实说「原因没有记录下来」**：兜底句只承认兜底，不冒充解释。
 */
const INTERRUPTED: Record<AppLanguage, string> = {
  'zh-CN': '上一条消息处理被中断，请重新发送。',
  'en-US': 'The previous request was interrupted. Please send it again.'
}

const NOT_RECORDED: Record<AppLanguage, string> = {
  'zh-CN': '处理失败：具体原因没有记录下来，请稍后重试。',
  'en-US': 'The request failed and the reason was not recorded. Please try again later.'
}

const REASONS: Record<DispatchFailureReason, Record<AppLanguage, string>> = {
  'dispatch-session-agent-mismatch': {
    'zh-CN': '这个对话绑的会话还属上一个助手，下一条消息会自动换过来。',
    'en-US': 'this conversation still uses the session of the previous assistant; the next message switches it.'
  },
  'dispatch-session-missing': {
    'zh-CN': '这个对话的会话不在了，下一条消息会重新建一个。',
    'en-US': 'the session for this conversation is gone; the next message creates a new one.'
  },
  'dispatch-model-missing': {
    'zh-CN': '这个助手还没配置可用的模型，先在设置里配好再发。',
    'en-US': 'this assistant has no usable model yet; set one up first.'
  },
  'dispatch-quota-exhausted': {
    'zh-CN': '模型额度用尽了，今天暂时发不出去。',
    'en-US': 'the model quota is used up, so it cannot answer today.'
  },
  'dispatch-network-unavailable': {
    'zh-CN': '模型服务连不上，稍后再试一次。',
    'en-US': 'the model service cannot be reached; try again shortly.'
  },
  'dispatch-payload-invalid': {
    'zh-CN': '这条消息没能解开，重新发一次试试。',
    'en-US': 'this message could not be decoded; send it again.'
  },
  'dispatch-conversation-unbound': {
    'zh-CN': '这个对话还没绑定好，重新发一次试试。',
    'en-US': 'this conversation is not bound yet; send again.'
  },
  // 外接应答源（旁路）的几种失败：各说各的，别把「没起」「授权失效」「超时」混成一句。
  'dispatch-dsbot-child-not-running': {
    'zh-CN': '回答服务还没准备好，稍后再发一次。',
    'en-US': 'the answering service is not ready yet; send again shortly.'
  },
  'dispatch-dsbot-auth-rejected': {
    'zh-CN': '回答服务的授权失效了，需要在设置里重新连一次。',
    'en-US': 'the answering service lost its authorization; reconnect it in settings.'
  },
  'dispatch-dsbot-bot-missing': {
    'zh-CN': '这个频道要用的助手不在了，需要在设置里重新选一次。',
    'en-US': 'the assistant this channel uses is gone; choose it again in settings.'
  },
  'dispatch-dsbot-timeout': {
    'zh-CN': '这次等太久没等到回答，可以再发一次。',
    'en-US': 'no answer arrived in time; you can send it again.'
  },
  'dispatch-dsbot-send-failed': {
    'zh-CN': '这条消息没能交给回答服务，再发一次试试。',
    'en-US': 'this message could not reach the answering service; send it again.'
  },
  // 安全闸的两条：下一步动作完全不同（去配对 / 去开允许执行）。
  'dispatch-dsbot-not-allowed': {
    'zh-CN': '这个聊天还没和观潮配对，先在观潮里开一次配对，再从这边发一条。',
    'en-US': 'this chat is not paired with MacroBay yet; start pairing in MacroBay, then send one message here.'
  },
  'dispatch-dsbot-tools-unrestricted': {
    'zh-CN': '这个频道没有允许执行，回答不会动你的电脑；要用就单独打开这个频道的允许执行。',
    'en-US': 'this channel may not run commands, so the answer cannot touch your computer; enable it for this channel if you want that.'
  },
  'dispatch-failed-unknown': {
    'zh-CN': NOT_RECORDED['zh-CN'],
    'en-US': NOT_RECORDED['en-US']
  }
}

export function channelFailureText(input: {
  kind: 'run-failed' | 'run-interrupted'
  reason?: DispatchFailureReason
  language: AppLanguage
}): string {
  if (input.kind === 'run-interrupted') return INTERRUPTED[input.language]
  if (input.reason !== undefined && REASONS[input.reason] !== undefined) {
    return REASONS[input.reason][input.language]
  }
  return NOT_RECORDED[input.language]
}
