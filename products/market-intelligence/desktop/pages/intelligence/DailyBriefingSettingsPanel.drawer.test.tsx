// @vitest-environment happy-dom
import { act, useState, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DailyBriefingSettingsPanel, type BriefingScreenState } from '@capabilities/briefing/ui'
import { ConfirmProvider, useConfirm } from '@platform/ui/components/confirm'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { ConfigSettingsDrawer } from '../../settings/config-drawer/ConfigSettingsDrawer'

/**
 * 旧设置抽屉挂能力包的日报设置屏（S8 原地换来源）：关闭守卫仍按屏上报的脏拦一次，
 * 「继续编辑」保留屏与值，「丢掉改动」才关。屏自己的判据在能力包 `settings/DailyBriefingSettingsPanel.test.tsx`。
 */
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const aiView = {
  settings: { editorialEnabled: true, webSearchEnabled: false },
  language: {
    settings: { primary: 'follow-ui', additional: [] },
    plan: { locales: ['zh-CN'], primary: { requested: 'zh-CN', used: 'zh-CN' }, writeCount: 1 }
  },
  webSearchSupported: true
}

function stubBridge(): void {
  const periods = [{ id: 'default', generationTime: '07:00', windowHours: 24, language: 'zh-CN' }]
  const invoke = vi.fn(async (_product: string, method: string) => {
    if (method === 'intelligence.dailyBriefing.getSettings') return aiView
    if (method === 'intelligence.dailyBriefing.saveSettings') return aiView
    if (method === 'intelligence.dailyBriefing.listPeriods') return periods
    return undefined
  })
  vi.stubGlobal('platform', {
    products: { invoke },
    jobs: {
      listSchedules: vi.fn(async () => periods.map((period) => ({
        id: `market-intelligence.dailyBriefing.${period.id}`,
        productId: 'market-intelligence',
        registered: true,
        trigger: { kind: 'cron' as const, expression: '0 7 * * *', timezone: null },
        title: 't',
        owner: 'product' as const,
        nextRunAt: null
      })))
    }
  })
}

const switches = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('.ant-switch')]

describe('the drawer guard keeps the draft when the reader keeps editing', () => {
  function Probe({ onClose }: Readonly<{ onClose: () => void }>): ReactElement {
    const confirm = useConfirm()
    const [screen, setScreen] = useState<BriefingScreenState>({ dirty: false, saving: false, save: () => undefined })
    return <ConfigSettingsDrawer
      briefingPanel={<DailyBriefingSettingsPanel onState={setScreen} />}
      confirmDiscard={(input) => confirm({
        title: input.title,
        description: input.body,
        confirmLabel: input.confirmLabel,
        cancelLabel: input.cancelLabel,
        tone: 'danger',
        onConfirm: input.onDiscard
      })}
      initialMenu="briefing"
      isScreenDirty={() => screen.dirty}
      onClose={onClose}
      onScreenSave={screen.save}
      open
      screenDirty={screen.dirty}
      screenSaving={screen.saving}
      {...(screen.failure === undefined ? {} : { screenSaveFailure: screen.failure })} />
  }

  const confirmButton = (label: string): HTMLButtonElement | undefined =>
    [...document.body.querySelectorAll<HTMLButtonElement>('.ant-modal-confirm-btns button')]
      .find((button) => (button.textContent ?? '').replace(/\s+/gu, '') === label)

  it('keeps the screen and the value on 继续编辑, and closes only on 丢掉改动', async () => {
    stubBridge()
    const onClose = vi.fn()
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => root!.render(
      <ShellLanguageProvider language="zh-CN"><ConfirmProvider><Probe onClose={onClose} /></ConfirmProvider></ShellLanguageProvider>
    ))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    const body = document.body
    const toggle = switches(body)[0]
    expect(toggle).not.toBeUndefined()
    await act(async () => toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    const close = body.querySelector<HTMLElement>('.drawer__header-actions button')
    expect(close).not.toBeNull()
    await act(async () => close!.click())
    await act(async () => { await Promise.resolve() })
    expect(confirmButton('继续编辑')).not.toBeUndefined()
    await act(async () => confirmButton('继续编辑')!.click())
    await act(async () => { await Promise.resolve() })
    expect(onClose).not.toHaveBeenCalled()
    expect(body.querySelector('[data-briefing-settings-panel="true"]')).not.toBeNull()
    expect(switches(body)[0]?.getAttribute('aria-checked')).toBe('false')

    await act(async () => close!.click())
    await act(async () => { await Promise.resolve() })
    await act(async () => confirmButton('丢掉改动')!.click())
    await act(async () => { await Promise.resolve() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
