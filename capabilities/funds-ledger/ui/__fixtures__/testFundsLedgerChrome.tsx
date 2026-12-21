import { createElement, type ReactNode } from 'react'

import { FundsLedgerUiChromeProvider, type FundsLedgerUiChrome } from '../FundsLedgerUiContext'

/**
 * 能力 UI 测试用的产品槽位替身：卡头徽记/卡名留空、信号详情留空、读失败只留标记。
 * 真正的产品槽位渲染（身份徽记、SignalDetail、读失败文案）在产品 `useProductFundsLedgerChrome`
 * 的集成用例里验，这里只给能力组件一个可渲染的上下文。
 */
export const testFundsLedgerChrome: FundsLedgerUiChrome = Object.freeze({
  renderZodiacMark: () => null,
  renderZodiacName: () => null,
  signalAnalysisSentence: view => view?.analysisState === 'published'
    ? '分析已出，可以在时间轴里看到'
    : view?.analysisState === 'queued' ? '分析在排队' : undefined,
  renderSignalDetail: () => null,
  renderSignalReadIssue: () =>
    createElement('span', { className: 'signal-read-issue', 'aria-label': '信号读取有问题' })
})

export function TestFundsLedgerUiProvider({ children }: Readonly<{ children: ReactNode }>): ReactNode {
  return createElement(FundsLedgerUiChromeProvider, { chrome: testFundsLedgerChrome, children })
}
