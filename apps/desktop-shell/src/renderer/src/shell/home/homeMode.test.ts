import { describe, expect, it } from 'vitest'

import { homeModeFromEnv } from './homeMode'

describe('首页两态开关（构建/开发标记，默认关）', () => {
  it('默认真实模式（live）；只有显式 VITE_HOME_DEMO 才进示例模式', () => {
    expect(homeModeFromEnv({})).toBe('live')
    expect(homeModeFromEnv({ VITE_HOME_DEMO: undefined })).toBe('live')
    expect(homeModeFromEnv({ VITE_HOME_DEMO: '0' })).toBe('live')
    expect(homeModeFromEnv({ VITE_HOME_DEMO: '1' })).toBe('example')
    expect(homeModeFromEnv({ VITE_HOME_DEMO: 'true' })).toBe('example')
    expect(homeModeFromEnv({ VITE_HOME_DEMO: true })).toBe('example')
  })
})
