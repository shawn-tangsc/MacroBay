/**
 * 产品文案端口（§11.1.2 ⑦）：未注册全 null、重复注册抛、批量解析保留顺序、
 * 解不出（空串/等于键）回 null、非法请求 rejected、端口抛错向上透出。
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  AGENT_HALL_COPY_MAX_REQUESTS,
  currentAgentHallCopyPort,
  parseAgentHallCopyInput,
  registerAgentHallCopyPort,
  resetAgentHallCopyPortForTests,
  resolveAgentHallCopy
} from './copy'

afterEach(() => {
  resetAgentHallCopyPortForTests()
})

describe('产品文案端口（agentHall.copy）', () => {
  it('未注册端口：批量解析全部 null（首页不印键名）；空请求返回空数组', () => {
    expect(currentAgentHallCopyPort()).toBeUndefined()
    expect(resolveAgentHallCopy('zh-CN', [{ key: 'title.key' }, { key: 'chip.key' }])).toEqual([null, null])
    expect(resolveAgentHallCopy('zh-CN', [])).toEqual([])
  })

  it('注册一次：按顺序解析并填参数；解不出（空串 / 等于键）回 null', () => {
    registerAgentHallCopyPort({
      resolve: (language, key, params) => {
        if (key === 'title.key') return language === 'en-US' ? 'Rat · Market watch' : '子鼠 · 行情观察台'
        if (key === 'with.param') return `对象 ${String(params?.object ?? '')}`
        if (key === 'missing') return ''
        if (key === 'echo.key') return 'echo.key'
        return null
      }
    })
    expect(() => registerAgentHallCopyPort({ resolve: () => null })).toThrow(/already registered/u)
    const texts = resolveAgentHallCopy('zh-CN', [
      { key: 'title.key' },
      { key: 'with.param', params: { object: 'BTC' } },
      { key: 'missing' },
      { key: 'echo.key' },
      { key: 'unknown' }
    ])
    expect(texts).toEqual(['子鼠 · 行情观察台', '对象 BTC', null, null, null])
    expect(resolveAgentHallCopy('en-US', [{ key: 'title.key' }])).toEqual(['Rat · Market watch'])
  })

  it('端口抛错向上透出（调用方据此区分「读不到」，不当成没有）', () => {
    registerAgentHallCopyPort({
      resolve: () => {
        throw new Error('boom')
      }
    })
    expect(() => resolveAgentHallCopy('zh-CN', [{ key: 'k' }])).toThrow('boom')
  })

  it('请求校验：语言闭集、数组、key 非空、params 标量字典、上限', () => {
    expect(parseAgentHallCopyInput(null)).toBeUndefined()
    expect(parseAgentHallCopyInput({ language: 'fr', requests: [] })).toBeUndefined()
    expect(parseAgentHallCopyInput({ language: 'zh-CN', requests: 'no' })).toBeUndefined()
    expect(parseAgentHallCopyInput({ language: 'zh-CN', requests: [{ key: ' ' }] })).toBeUndefined()
    expect(parseAgentHallCopyInput({ language: 'zh-CN', requests: [{ key: 'k', params: { x: {} } }] })).toBeUndefined()
    expect(
      parseAgentHallCopyInput({
        language: 'zh-CN',
        requests: Array.from({ length: AGENT_HALL_COPY_MAX_REQUESTS + 1 }, () => ({ key: 'k' }))
      })
    ).toBeUndefined()
    expect(parseAgentHallCopyInput({ language: 'zh-CN', requests: [{ key: 'k', params: { object: 'BTC' } }] })).toEqual({
      language: 'zh-CN',
      requests: [{ key: 'k', params: { object: 'BTC' } }]
    })
  })
})
