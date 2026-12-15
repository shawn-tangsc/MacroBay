import { describe, expect, it } from 'vitest'

import {
  LOOPBACK_NO_PROXY,
  PROXY_ENV_NAMES,
  applyProxyEnvironment,
  mergeNoProxy,
  proxyEnvironment
} from './bypassEmbedProxy.ts'

/**
 * 三档代理的判据（2026-12-04 真机：web_search 通、web_fetch 全挂——它在裸连）。
 *
 * 语义照它自己的策略包 `@deepseek-ai/dsh-http-proxy`：
 *  - 大小写两套一起写/一起清；
 *  - NO_PROXY 必含回环（旁路页面自己就连着 127.0.0.1，接走就整页打不开）；
 *  - 「不走代理」= **清掉**，不是「不设置」（父进程可能残留）。
 */
describe('代理变量：该写什么', () => {
  it('custom / system 档解析出代理 → 大小写两套都写，值逐字相同', () => {
    const env = proxyEnvironment({ decision: { kind: 'proxy', url: 'http://127.0.0.1:7888' }, bypassRules: 'localhost' })
    expect(env.HTTP_PROXY).toBe('http://127.0.0.1:7888')
    expect(env.http_proxy).toBe('http://127.0.0.1:7888')
    expect(env.HTTPS_PROXY).toBe('http://127.0.0.1:7888')
    expect(env.https_proxy).toBe('http://127.0.0.1:7888')
    expect(env.ALL_PROXY).toBe('http://127.0.0.1:7888')
    expect(env.all_proxy).toBe('http://127.0.0.1:7888')
  })

  it('NO_PROXY 必含回环（四条）且并入用户的绕过规则', () => {
    const env = proxyEnvironment({ decision: { kind: 'proxy', url: 'http://p:1' }, bypassRules: '*.internal, 10.0.0.0/8' })
    const noProxy = (env.NO_PROXY ?? '').split(',')
    for (const loopback of LOOPBACK_NO_PROXY) expect(noProxy).toContain(loopback)
    expect(noProxy).toContain('*.internal')
    expect(noProxy).toContain('10.0.0.0/8')
    expect(env.no_proxy).toBe(env.NO_PROXY)
  })

  it('direct 档（「不走代理」）→ 一个变量都不写，且把父环境里的残留清干净', () => {
    const parent: Record<string, string | undefined> = {
      http_proxy: 'http://stale:1', HTTP_PROXY: 'http://stale:1',
      https_proxy: 'http://stale:1', HTTPS_PROXY: 'http://stale:1',
      all_proxy: 'http://stale:1', ALL_PROXY: 'http://stale:1',
      no_proxy: 'stale', NO_PROXY: 'stale',
      PATH: '/usr/bin'
    }
    applyProxyEnvironment(parent, { decision: { kind: 'direct' }, bypassRules: '' })
    for (const name of PROXY_ENV_NAMES) expect(parent[name]).toBeUndefined()
    expect(parent.PATH).toBe('/usr/bin')
  })

  it('python 那类只要 FALSE 的系统级开关，不应被我们写成任何非空值（保持未设置）', () => {
    // 只断言「没有顺手补 *_PROXY 之外的东西」——避免下一个人在这里加 NO_PROXY 之外的私货。
    const env = proxyEnvironment({ decision: { kind: 'proxy', url: 'http://p:1' }, bypassRules: '' })
    expect(Object.keys(env).sort()).toEqual([...PROXY_ENV_NAMES].sort())
  })
})

describe('NO_PROXY 合并', () => {
  it('去重、去空、保序（回环在前）', () => {
    expect(mergeNoProxy(' localhost , 10.0.0.0/8 ,,')).toBe('localhost,127.0.0.1,::1,[::1],10.0.0.0/8')
  })

  it('大小写重复只留第一份', () => {
    expect(mergeNoProxy('LOCALHOST')).toBe('localhost,127.0.0.1,::1,[::1]')
  })
})
