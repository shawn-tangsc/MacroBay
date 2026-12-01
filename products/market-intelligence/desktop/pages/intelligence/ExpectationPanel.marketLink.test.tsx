// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { ExpectationPanel } from './ExpectationPanel'
import { productText } from '../../shared/i18n/productText'
import type { PolicyPathReading } from '../../../service/intelligence/policy-path/policyPathQueryService'

/**
 * 「利率数学期望」标题右侧那颗小箭头（用户 2026-11-27）：点开当期盘口所在的场馆页面。
 *
 * 两条判据：**有地址才有箭头**（地址为空就不渲染，绝不拼一个 URL），**href 就是读数里那一条**
 * （不是拼出来的搜索页、不是猜的场馆首页）。整卡不可点——图上有悬停读数，会误触。
 */
const policyText = productText['zh-CN'].pages.intelligence.portal.dashboard.policyPath

const reading = (marketUrl?: string): PolicyPathReading => ({
  meetingDate: '2026-12-09', daysUntilMeeting: 12, hasProjectionMaterials: true,
  phase: { kind: 'normal' },
  probability: {
    venue: 'polymarket', asOf: '2026-11-27T00:00:00.000Z', outcome: 'hike-25', value: 0.938,
    ...(marketUrl === undefined ? {} : { marketUrl })
  },
  staleness: 'live'
})

let root: Root | undefined
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren() })

async function render(input: PolicyPathReading): Promise<void> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone="Asia/Shanghai">
    <ExpectationPanel locale="zh-CN" policyText={policyText} policyReading={input} onRetry={() => undefined} />
  </ShellTimeZoneProvider></ShellLanguageProvider>))
}

it('links the title to the venue page recorded in the reading', async () => {
  const url = 'https://polymarket.com/event/fed-decision-in-december?tid=1'
  await render(reading(url))
  const link = document.querySelector<HTMLAnchorElement>('[data-market-link]')
  expect(link).not.toBeNull()
  expect(link!.getAttribute('href')).toBe(url)
  // 外链走法：开新窗口请求交给宿主 openExternal，不在本窗口跳转。
  expect(link!.getAttribute('target')).toBe('_blank')
  expect(link!.getAttribute('rel')).toBe('noreferrer')
  // 图标不进无障碍树，读屏靠 aria-label。
  expect(link!.getAttribute('aria-label')).toBe('在 Polymarket 打开这一期的盘口')
  expect(link!.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
})

it('renders no arrow at all when the reading has no venue address', async () => {
  await render(reading())
  expect(document.querySelector('[data-market-link]')).toBeNull()
  // 也不许退回到「整块可点」或任何别的链接。
  expect(document.querySelector('.mk-dash-expectation__head a')).toBeNull()
})
