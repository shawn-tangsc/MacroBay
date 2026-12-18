// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { ClockCardSlot } from './ClockCardSlot'
import { clockCardGeometry } from '@capabilities/event-watch/ui'
import { macroIndicatorDrawerText } from './macroIndicatorDrawerText'
import { productText } from '../../shared/i18n/productText'

/**
 * 近期仓位变化期上环（用户 2026-11 / 2026-12-01 改形态）：**两个跳都要钉住**，少任何一跳真机上都是空的。
 *
 * 1. 装配跳：`index.tsx` 把页面那份月读传给看板，看板再传给卡——漏了它，卡里的读口是
 *    `undefined`，环上永远没有标记（2026-11-30 真机：库里有 12-18，环上一个点都没有）。
 * 2. 组件跳：拿到读口之后，跨月的结构日（今天 11-30、那天 12-18）要被读出来，并且按
 *    **箭头 + 名字卡**画出来（原来是 3×3 小方块，用户认不出来，已换）。
 *
 * 只断其中一跳都会漏：只断组件，装配忘了传照样空；只断装配，跨月读错了也没有标记。
 */
let root: Root | null = null
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.replaceChildren() })

const policyText = productText['zh-CN'].pages.intelligence.portal.dashboard.policyPath

/** 今天 11-30：18 天后的 12-18 在**下一个月**，正好考「跨月读」。 */
async function renderSlot(readCalendarMonth?: (month: string, asOf: string) => Promise<never>): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(<ShellTimeZoneProvider timeZone="Asia/Shanghai">
    <ClockCardSlot
      locale="zh-CN"
      text={{ policyPath: policyText } as never}
      today="2026-11-30"
      nowIso="2026-11-30T12:00:00.000Z"
      events={[]}
      facts={[]}
      policyUnavailable={false}
      reloadPolicy={() => undefined}
      probability={{ state: 'ready' } as never}
      fed={{ state: 'ready' } as never}
      onConfigureSources={() => undefined}
      onManageSource={() => undefined}
      onOpenDrawer={() => undefined}
      resolveKey={(key) => key}
      {...(readCalendarMonth === undefined ? {} : { readCalendarMonth: readCalendarMonth as never })} />
  </ShellTimeZoneProvider>))
  // 月读是异步的：让 Promise.then 跑完再断 DOM。
  await act(async () => { await Promise.resolve() })
  return host
}

const monthReadWith = (day: string) => async (month: string): Promise<never> => (month === '2026-12'
  ? { events: [{ scheduledAt: `${day}T00:00:00.000Z`, eventNameKey: 'evt.quad-witching', title: '四巫日' }], sources: [] }
  : { events: [], sources: [] }) as never

it('draws the cross-month structure day as an arrow with a name card', async () => {
  const host = await renderSlot(monthReadWith('2026-12-18'))
  const arrows = [...host.querySelectorAll<SVGPathElement>('path.mi-clock__arrow.is-structure')]
  expect(arrows, '12-18 是 18 天后：必须从 12 月那一次读里取到并画出来').toHaveLength(1)
  // 旧的 3×3 小方块彻底不在。
  expect(host.querySelectorAll('rect.mi-clock__structure-dot')).toHaveLength(0)
  // 箭头路径第一个点就是箭尖（r72）：反算角度 = 8°/天 × 18 天 = 144°。
  const [tipX, tipY] = (arrows[0]!.getAttribute('d') ?? '').slice(1).split(' ').map(Number)
  const angle = Math.atan2((tipX ?? 0) - clockCardGeometry.cardWidth / 2,
    clockCardGeometry.cardHeight / 2 - (tipY ?? 0)) * 180 / Math.PI
  expect((angle + 360) % 360).toBeCloseTo(144, 0)
  // 名字卡在（不是裸标记），而且它是真按钮：移上去/聚焦能打开浮层看当天全部结构日。
  const name = host.querySelector<HTMLButtonElement>('button.mi-clock__structure-name')
  expect(name?.textContent).toBe('四巫日')
  expect(name?.getAttribute('aria-expanded')).toBe('false')
  // ⓘ 里同一批（点开那颗 ⓘ 才渲染）：标题 + 那一条「日期 · 名称 · N 天后」。
  const info = host.querySelector<HTMLButtonElement>('.mi-clock__info button')!
  await act(async () => info.click())
  expect(document.body.textContent ?? '').toContain('近期仓位变化期')
  expect(document.body.textContent ?? '').toContain('12–18 · 四巫日 · 18 天后')
})

it('shows nothing when the page never hands the month reader in', async () => {
  const host = await renderSlot()
  expect(host.querySelectorAll('path.mi-clock__arrow.is-structure')).toHaveLength(0)
})

/** 装配跳：页面入口必须把月读交给看板（漏了它，上面那条组件用例照样绿，真机照样空）。 */
it('hands the page month reader into the dashboard', () => {
  const source = readFileSync('products/market-intelligence/desktop/pages/intelligence/index.tsx', 'utf8')
  const mount = source.slice(source.indexOf('<CryptoIntelligenceDashboard'), source.indexOf('text={text.dashboard}'))
  expect(mount, 'index.tsx 的看板装配里必须有 readCalendarMonth={readMarketMonth}').toContain('readCalendarMonth={readMarketMonth}')
})
