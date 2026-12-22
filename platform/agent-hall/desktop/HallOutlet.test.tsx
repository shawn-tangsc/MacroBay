/**
 * B1 渲染层两件：头像 URL 表（按 agentId 取、缺就 undefined 不编图）与 HallOutlet
 * （无 provider 渲染 null 不报错不占位；有 provider 注入的组件被画出来）。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'

import { agentAvatarUrlOf, registerAgentAvatarUrls, resetAgentAvatarUrlsForTests } from './avatarUrls'
import { HallOutlet, HallOutletProvider } from './HallOutlet'

beforeEach(() => resetAgentAvatarUrlsForTests())

describe('avatarUrls', () => {
  it('产品渲染层注册自己的静态资源，壳按 agentId 取；缺的不编图', () => {
    registerAgentAvatarUrls({ 'lead-a': '/asset/a.png', '': '/x.png' })
    expect(agentAvatarUrlOf('lead-a')).toBe('/asset/a.png')
    expect(agentAvatarUrlOf('unknown-agent')).toBeUndefined()
    // 空 id 不登记
    expect(agentAvatarUrlOf('')).toBeUndefined()
  })
})

describe('HallOutlet', () => {
  it('无 provider：渲染空（不报错、不留占位字）', () => {
    const html = renderToStaticMarkup(<HallOutlet resolveText={(key) => key} />)
    expect(html).toBe('')
  })

  it('有 provider：注入的殿组件被画出来', () => {
    const Hall = ({ resolveText }: { resolveText: (key: string) => string }) => <div data-agent-hall="probe">{resolveText('hall.title')}</div>
    const html = renderToStaticMarkup(
      <HallOutletProvider hall={Hall}>
        <HallOutlet resolveText={(key) => `t:${key}`} />
      </HallOutletProvider>
    )
    expect(html).toContain('data-agent-hall="probe"')
    expect(html).toContain('t:hall.title')
  })
})
