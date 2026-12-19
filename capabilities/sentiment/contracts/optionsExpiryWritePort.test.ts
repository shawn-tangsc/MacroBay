import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  OPTIONS_EXPIRY_WRITE_PORT_UNREGISTERED_CODE,
  optionsExpiryWritePort,
  registerOptionsExpiryWritePort,
  resetOptionsExpiryWritePortForTests,
  type OptionsExpiryWritePort
} from './optionsExpiryWritePort'

const fakePort = (): OptionsExpiryWritePort => ({
  write: () => 0,
  writeMonths: () => 0,
  purge: () => 0
})

afterEach(() => {
  resetOptionsExpiryWritePortForTests()
})

describe('options-expiry 写端口', () => {
  it('未绑时装配期抛具名错误，不静默跳过', () => {
    expect(() => optionsExpiryWritePort({})).toThrow(OPTIONS_EXPIRY_WRITE_PORT_UNREGISTERED_CODE)
  })

  it('绑定后按装配数据库构造端口', () => {
    const factory = vi.fn(() => fakePort())
    registerOptionsExpiryWritePort(factory)
    const database = { db: true }
    const port = optionsExpiryWritePort(database)
    expect(factory).toHaveBeenCalledWith(database)
    expect(port.write([])).toBe(0)
    expect(port.purge('2026-12-19')).toBe(0)
  })

  it('重置后恢复未绑状态（测试隔离）', () => {
    registerOptionsExpiryWritePort(() => fakePort())
    expect(() => optionsExpiryWritePort({})).not.toThrow()
    resetOptionsExpiryWritePortForTests()
    expect(() => optionsExpiryWritePort({})).toThrow(OPTIONS_EXPIRY_WRITE_PORT_UNREGISTERED_CODE)
  })
})
