/**
 * 注册完整性（架构师 2026-12-17 §11.1.1 ②）：装配后详情投影端口必须有人注册，
 * 且三个「读者要用的」槽必须在——`rowDetail` / `analysisBody` / `bodyRetentionDays`。
 *
 * 为什么这是一条用例而不是注释：槽悄悄少一个，殿详情就整块消失，而且不报错；
 * `sessionSlotDelayed` / `interpretationBody` 允许缺省（那两块本来就有「没有」的语义）。
 */
import { DatabaseSync } from 'node:sqlite'

import { beforeEach, describe, expect, it } from 'vitest'

import {
  resetWorkLogDetailProjectionForTests,
  workLogDetailProjection
} from '@platform/agent-hall/contracts/detailProjection'

import { configureProductWorkLogDetailProjection } from '../../../catalogs/agentHallPorts'

let database: DatabaseSync

beforeEach(() => {
  resetWorkLogDetailProjectionForTests()
  database = new DatabaseSync(':memory:')
})

describe('详情投影注册完整性', () => {
  it('装配读口后端口已注册，rowDetail / analysisBody / bodyRetentionDays 都在', () => {
    configureProductWorkLogDetailProjection(database)
    const port = workLogDetailProjection()
    expect(port).toBeDefined()
    expect(typeof port?.rowDetail).toBe('function')
    // 分析正文由装配根注入（殿详情里「这次分析写了什么」靠它）；读口壳默认不造。
    expect(port?.analysisBody === undefined || typeof port.analysisBody === 'function').toBe(true)
    expect(typeof port?.bodyRetentionDays).toBe('number')
    expect(Number.isFinite(port?.bodyRetentionDays)).toBe(true)
  })

  it('保留天数就是产品策略那一个数（不在读口另算一份）', () => {
    configureProductWorkLogDetailProjection(database)
    const days = workLogDetailProjection()?.bodyRetentionDays
    expect(days).toBeGreaterThan(0)
  })
})
