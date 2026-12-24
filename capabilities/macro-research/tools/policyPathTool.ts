import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import { expectationBp, type PolicyPathDistribution } from '../contracts/policyPath'
import type { PolicyPathProbability, PolicyPathReading } from '../policy-path/policyPathQueryService'
import { macroResearchReadPorts } from '../public-query/macroResearchReadPorts'

/**
 * Fed 利率路径，作为只读能力工具（§4.1.4.1）。
 *
 * 读的是面板同一份读数，读口由产品装配晚绑定注入。盘口概率是市场定价、SEP 属于
 * 最近一次发布预测的会议：两条都写进 caveats，模型才不会过度解读。
 */
const policyPathInputSchema = {
  type: 'object',
  required: ['asOf'],
  additionalProperties: false,
  properties: { asOf: { type: 'string', format: 'date-time' } }
} as const

const policyPathOutputSchema = {
  type: 'object',
  required: ['state'],
  additionalProperties: true,
  properties: {
    state: { enum: ['available', 'unavailable'] },
    asOf: { type: 'string' },
    meetingDate: { type: 'string' },
    failureCode: { type: 'string' },
    reading: { type: 'object' },
    caveats: { type: 'array', items: { type: 'string' } }
  }
} as const

export const policyPathTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取下一次 FOMC 会议的政策读数：目标区间、会议日期与剩余天数、预测市场对「最可能那一档」的定价（当前值、五档完整分布、24h/7d 对照、24h 变化、近 30 日区间、买卖价）与期望水平 expectationBp（把五档分布按各自 bp 桶加权求和得到的现值，单位 bp；开区间桶取其上/下限口径见契约）；下一场会议也有盘口时同样给一份；最新一份 SEP 的中位数路径与本年区间、上次决议的票型与反对票。限制：概率是预测市场的**成交价格**，不是模型预测，也不代表结果；24h 变化需要至少一天的观测，序列不足时该字段缺席而不是 0；期望水平只在该场五档分布可得时给出，缺席表示拿不到完整分布而不是 0；SEP 属于**最近一次发布预测的会议**（可能早于下一次会议数月），必须带 asOf 引用；目标区间在声明尚未解析时回落 FRED 已发布的 DFEDTARU/L；staleness 为 live/delayed/stale/unavailable，表示报价新鲜度而非数据完整性。只读，不触发分析。',
  title: { 'zh-CN': 'Fed 利率路径', 'en-US': 'Fed policy path' },
  inputSchema: policyPathInputSchema,
  outputSchema: policyPathOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 5_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-policy-path'
})

/** 把一份盘口压成模型可读的事实：去掉画图用的逐点序列，补期望水平（bp）。 */
function compactPolicyProbability(probability: PolicyPathProbability | undefined): Readonly<Record<string, unknown>> | undefined {
  if (probability === undefined) return undefined
  const { series: _series, seriesTruncated: _seriesTruncated, ...rest } = probability
  const distribution: PolicyPathDistribution | undefined = probability.distribution ?? probability.series?.at(-1)?.values
  const expected = distribution === undefined ? undefined : expectationBp(distribution)
  return Object.freeze({
    ...rest,
    ...(expected === undefined || !Number.isFinite(expected) ? {} : { expectationBp: Math.round(expected * 10) / 10 })
  })
}

let boundReader: ((input: { asOf: string }) => PolicyPathReading | undefined) | undefined

/** 产品装配处的晚绑定读口：利率路径查询服务在模块组装之后才建好。 */
export function setPolicyPathToolReader(
  reader: ((input: { asOf: string }) => PolicyPathReading | undefined) | undefined
): void {
  boundReader = reader
}

export async function handleGetPolicyPath(input: unknown): Promise<unknown> {
  const { asOf } = (input ?? {}) as { asOf?: unknown }
  if (typeof asOf !== 'string' || Number.isNaN(Date.parse(asOf))) {
    return { state: 'unavailable', failureCode: 'as-of-invalid', caveats: [] }
  }
  let reading: PolicyPathReading | undefined
  try {
    if (boundReader !== undefined) {
      reading = boundReader({ asOf })
    } else {
      const result = await macroResearchReadPorts.queryPolicyPath({ asOf })
      reading = result.state === 'available' ? result.reading : undefined
    }
  } catch {
    reading = undefined
  }
  if (!reading) return { state: 'unavailable', failureCode: 'meeting-not-found', caveats: [] }
  const caveats = ['odds-are-market-pricing']
  if (reading.sep) caveats.push('projections-from-latest-sep-meeting')
  if (reading.probability && reading.probability.changeInPp24h === undefined) {
    caveats.push('twenty-four-hour-change-not-yet-available')
  }
  // The panel's shape and its transient conclusions are excluded from the analysis snapshot by
  // design: the same sentence would mean something else a day later, so the model gets the facts
  // (the meeting, the range, the odds) and none of the clock-derived panel state.
  const { phase: _phase, markers: _markers, settlement: _settlement, probability: rawProbability, followingMeeting: rawFollowing, ...facts } = reading
  // The drawn series is a rendering input, not a fact: sixteen hundred points in the answer would
  // cost the model its context and buy it nothing it cannot read off the numbers below.
  const probability = compactPolicyProbability(rawProbability)
  const followingMeeting = rawFollowing === undefined
    ? undefined
    : {
      meetingDate: rawFollowing.meetingDate,
      ...(rawFollowing.meetingAt === undefined ? {} : { meetingAt: rawFollowing.meetingAt }),
      probability: compactPolicyProbability(rawFollowing.probability)
    }
  return {
    state: 'available',
    asOf,
    meetingDate: reading.meetingDate,
    reading: {
      ...facts,
      ...(probability === undefined ? {} : { probability }),
      ...(followingMeeting === undefined ? {} : { followingMeeting })
    },
    caveats
  }
}
