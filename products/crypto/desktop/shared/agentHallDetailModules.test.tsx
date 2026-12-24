import { beforeAll, describe, expect, it } from 'vitest'

import {
  hallDetailLayerOf,
  registerHallDetailDefault,
  resetHallDetailContentsForTest,
  resolveHallDetailContent
} from '@platform/agent-hall/desktop/detailRegistry'

/**
 * 产品 boot 入口（B3）：manifest `rendererBootModules` 加载的 `agentHallDetailModules`
 * 一次性挂上七类业务详情 overrides——子鼠市场状态、申猴新闻分析、巳蛇发帖、寅虎恐贪、辰龙宏观解读、戌狗分析记录、丑牛日历任务，
 * 且相对壳的通用默认永远优先（与注册顺序无关）。
 */
const KINDS = ['zodiac-rat', 'zodiac-monkey', 'zodiac-snake', 'zodiac-tiger', 'zodiac-dragon', 'zodiac-dog', 'zodiac-ox'] as const

beforeAll(async () => {
  resetHallDetailContentsForTest()
  // 业务 UI 入口图较大（含六类详情组件），放在收集阶段导入：用例本身只断言注册结果。
  await import('./agentHallDetailModules')
}, 30_000)

describe('产品业务详情注册入口', () => {
  it('页面模块加载后七类业务 overrides 全部就位，并盖过壳默认', async () => {
    const shellDefault = () => null
    for (const kind of KINDS) registerHallDetailDefault(kind, shellDefault)
    for (const kind of KINDS) {
      expect(hallDetailLayerOf(kind), `${kind} 应为业务 override`).toBe('override')
      expect(resolveHallDetailContent(kind), `${kind} 应解析到业务内容`).not.toBe(shellDefault)
      expect(resolveHallDetailContent(kind), `${kind} 不应为空`).toBeDefined()
    }
  })
})
