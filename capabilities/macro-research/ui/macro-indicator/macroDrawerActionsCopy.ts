import type { AppLanguage } from '@platform/settings/schema/appSettings'

/**
 * 宏观抽屉右上角两个动作的文案（中英各一套，零字面量进组件）。
 *
 * 失败句**一码一句**：同一个原因码不许对应两个不同的补救动作，也不许合并成「请稍后重试」——
 * 重试不会好的错误说成稍后重试会让读者反复点。
 */
export type MacroDrawerActionsText = Readonly<{
  ask: string
  push: string
  running: string
  retry: string
  pushBusy: string
  pushEmpty: string
  pushSent: string
  failures: Readonly<Record<string, string>>
  failureFallback: string
}>

const zh: MacroDrawerActionsText = Object.freeze({
  ask: '叫辰龙解读',
  push: '发到已启用通道',
  running: '辰龙正在读…',
  retry: '重试',
  pushBusy: '解读还在生成，暂时没有可推送的结论',
  pushEmpty: '还没有可推送的结论',
  pushSent: '已推送到 {count} 个通道',
  failures: Object.freeze({
    'macro-input-unavailable': '利率与政策路径两路读数都没读到，这次没法解读',
    'analysis-not-enabled': 'AI 分析已关闭，先在设置里打开',
    'analysis-provider-not-ready': '还没有可用的模型，先在设置里选一个',
    'analysis-already-available': '这一组已经有一份可用的解读，等它跑完',
    'analysis-invalid-request': '这次请求没被接受（参数不合法）',
    'analysis-event-group-not-found': '这次运行的锚点组没找到，重新打开抽屉再点一次',
    'analysis-event-group-invalid': '这次运行的锚点组没能建起来，重新打开抽屉再点一次'
  }),
  failureFallback: '请求没有完成，原因已记进日志'
})

const en: MacroDrawerActionsText = Object.freeze({
  ask: 'Ask Chenlong',
  push: 'Send to channels',
  running: 'Chenlong is reading…',
  retry: 'Retry',
  pushBusy: 'The reading is still being generated, so there is nothing to send yet',
  pushEmpty: 'There is no conclusion to send yet',
  pushSent: 'Sent to {count} channels',
  failures: Object.freeze({
    'macro-input-unavailable': 'Neither the rate readings nor the policy path could be read, so this reading cannot run',
    'analysis-not-enabled': 'AI analysis is turned off; enable it in settings',
    'analysis-provider-not-ready': 'No model is available; choose one in settings',
    'analysis-already-available': 'This group already has a reading; wait for it to finish',
    'analysis-invalid-request': 'The request was not accepted (invalid parameters)',
    'analysis-event-group-not-found': 'The anchor group for this reading was not found; reopen the drawer and try again',
    'analysis-event-group-invalid': 'The anchor group for this reading could not be created; reopen the drawer and try again'
  }),
  failureFallback: 'The request did not complete; the reason was written to the log'
})

export function macroDrawerActionsText(language: AppLanguage): MacroDrawerActionsText {
  return language === 'en-US' ? en : zh
}
