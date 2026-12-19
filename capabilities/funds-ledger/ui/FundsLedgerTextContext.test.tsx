// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { FundsLedgerTextProvider, useFundsLedgerText } from './FundsLedgerUiContext'

/**
 * T1：资金卡文案随包后，缺 provider 时 `useFundsLedgerText` 用包内表（按读者语言），
 * 不再抛 `funds-ledger-text-provider-missing`；产品/测试仍可用 Provider 注入覆盖解析器。
 */
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function Probe(): ReactElement {
  const resolveText = useFundsLedgerText()
  return createElement('div', { 'data-probe': 'true' },
    resolveText('pages.intelligence.portal.dashboard.capitalConditions.title'))
}

async function render(element: ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => { root!.render(element) })
  return host
}

describe('FundsLedgerText 上下文', () => {
  it('缺 provider 不抛错：按壳层语言读包内表', async () => {
    const zh = await render(createElement(ShellLanguageProvider, { language: 'zh-CN', children: createElement(Probe) }))
    expect(zh.querySelector('[data-probe]')?.textContent).toBe('资金面')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    const en = await render(createElement(ShellLanguageProvider, { language: 'en-US', children: createElement(Probe) }))
    expect(en.querySelector('[data-probe]')?.textContent).toBe('Capital conditions')
  })

  it('provider 仍是覆盖：传入的解析器优先于包内表', async () => {
    const host = await render(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(FundsLedgerTextProvider, {
        resolveText: () => 'override',
        children: createElement(Probe)
      })
    }))
    expect(host.querySelector('[data-probe]')?.textContent).toBe('override')
  })
})
