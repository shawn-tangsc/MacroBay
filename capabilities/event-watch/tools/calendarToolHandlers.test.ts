import { afterEach, describe, expect, it, vi } from 'vitest'

import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'
import type { MacroCalendarWriteDeps, MacroCalendarWriteOps } from './calendarWriteHandlers'
import {
  handleGetCalendarStateTool,
  handleOperateMacroCalendarTool,
  setCalendarToolDeps
} from './calendarToolHandlers'

/**
 * 日历三个工具的平台签名入口：输入校验/动作字段白名单与原产品 guard 同码，
 * 未绑定依赖 fail-closed 不静默；写动作只在确认字段齐了以后才落到动作端口。
 */
const refreshBlsEmployment = vi.fn(async () => ({ state: 'refreshed' }))
const writeDeps: MacroCalendarWriteDeps = {
  macroCalendarOps: {
    refreshBlsEmployment,
    readConfiguration: async () => ({ providers: {}, releaseTimes: {} }),
    readProviderState: async () => null,
    readReleaseTime: async () => null
  } as unknown as MacroCalendarWriteOps,
  runAuditedWrite: async (call) => ({ ...(await call.execute()), revisionBefore: 'a', revisionAfter: 'b', changed: {} }),
  readProviderSnapshot: async () => ({ revision: 'a', value: {} }),
  readReleaseTimeSnapshot: async () => ({ revision: 'a', value: {} }),
  readRevisionSnapshot: async () => ({ revision: 'a', value: {} })
}

afterEach(() => {
  setCalendarToolDeps(undefined)
  refreshBlsEmployment.mockClear()
})

describe('日历工具平台入口', () => {
  it('未绑定依赖时 fail-closed 报具名错误，不静默返回空状态', async () => {
    const read = await handleGetCalendarStateTool({}).catch((error: unknown) => error)
    expect(read).toBeInstanceOf(ProductToolGuardError)
    expect((read as ProductToolGuardError).code).toBe('handler-error')
    const write = await handleOperateMacroCalendarTool({ action: 'run-provider-now' }, {} as never)
      .catch((error: unknown) => error)
    expect(write).toBeInstanceOf(ProductToolGuardError)
    expect((write as ProductToolGuardError).message).toBe('calendar-write-tool-unconfigured')
  })

  it('错填动作字段时在动作端口前被拒：缺 acknowledgeOverwrite 是 missing-property，多传 confirmed 是 unexpected-property', async () => {
    setCalendarToolDeps({ write: writeDeps })
    const missing = await handleOperateMacroCalendarTool(
      { action: 'refresh-bls-employment', eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09' },
      {} as never
    ).catch((error: unknown) => error)
    expect(missing).toBeInstanceOf(ProductToolGuardError)
    expect((missing as ProductToolGuardError).code).toBe('missing-property')
    const extra = await handleOperateMacroCalendarTool(
      {
        action: 'refresh-bls-employment',
        eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09',
        acknowledgeOverwrite: true,
        confirmed: true
      },
      {} as never
    ).catch((error: unknown) => error)
    expect(extra).toBeInstanceOf(ProductToolGuardError)
    expect((extra as ProductToolGuardError).code).toBe('unexpected-property')
    expect(refreshBlsEmployment).not.toHaveBeenCalled()
  })

  it('字段齐了就透传并注入 confirmed: true', async () => {
    setCalendarToolDeps({ write: writeDeps })
    const result = await handleOperateMacroCalendarTool(
      {
        action: 'refresh-bls-employment',
        eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09',
        acknowledgeOverwrite: true
      },
      {} as never
    )
    expect(refreshBlsEmployment).toHaveBeenCalledWith({
      eventKey: 'US.NONFARM_PAYROLLS.RELEASE.2026-M09',
      confirmed: true
    })
    expect(result).toMatchObject({ revisionBefore: 'a', revisionAfter: 'b' })
  })
})
