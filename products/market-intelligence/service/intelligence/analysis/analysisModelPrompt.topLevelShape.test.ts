import { describe, expect, it } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { buildAnalysisMessages } from './analysisModelPrompt'
import { repairMessage, TOP_LEVEL_SIBLING_RULE } from '@platform/ai/analysis-run/prompt/analysisModelRepair'

/**
 * 顶层分区与 `conclusion` 平级（2026-11-28 那次整份失败的根因）。
 *
 * 模型把十个分区塞进 `conclusion` 内部，顶层只剩两个键 → 整份被拒；修复轮一次说对了、下一次又
 * 塞回去，一次运行三次调用全作废。示例本来就是平级的、形状句也点了顶层键，缺的是一句**明说
 * 「不许放进 conclusion」**。所以这里的判据是「这句话在系统提示词里」+「每一次修复消息都重申」，
 * 而不是「示例看起来像平级」。
 */
const asOf = '2026-11-28T19:03:32.000Z'

function systemPrompt(): string {
  const snapshot = {
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf, snapshotHash: 'h1',
    profileId: 'market-analysis-v1', facts: [], missingDomains: [], caveats: [], evidenceRefs: [],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  } as unknown as EvidenceSnapshot
  return buildAnalysisMessages(snapshot).find(message => message.role === 'system')!.content
}

describe('顶层分区与 conclusion 平级', () => {
  it('states the rule in the system prompt', () => {
    expect(systemPrompt()).toContain(TOP_LEVEL_SIBLING_RULE)
  })

  it('says how a person writes, while keeping the provenance rule beside it', () => {
    const prompt = systemPrompt()
    for (const phrase of ['句子长短不齐', '综上所述', '抽象词', '指名道姓的不确定', '自指']) {
      expect(prompt, phrase).toContain(phrase)
    }
    // 两句必须同时在场：只写「写给人看」就是放宽事实要求，只写「必须有出处」就又回去照抄数字。
    expect(prompt).toContain('每个数都必须有出处')
  })

  it('states that weighing sentiment means citing that fact handle', () => {
    // 判据要的是「引用到具体那条」，不是「提过舆情」这一段综述。提示词必须把形状说死。
    const prompt = systemPrompt()
    expect(prompt).toContain('权衡的形状是引用')
    expect(prompt).toContain('factRef／evidenceRef')
  })

  it('asks the body not to open with a direction word', () => {
    // 方向牌在句首，正文再写「偏空。」就成了「偏空 偏空。」——修在提示词，不在渲染层裁字。
    expect(systemPrompt()).toContain('不要以方向词开头')
  })

  it('names the five sentence shapes that must never appear, instead of asking for human feel', () => {
    // 用户点名原话：「不是跌得狠，是没人接。」——软要求拦不住铸句，所以逐类点名。
    const prompt = systemPrompt()
    for (const shape of ['对仗定义句', '金句压轴', '镜像对称', '三段同构排比', '总结腔']) {
      expect(prompt, shape).toContain(shape)
    }
    expect(prompt).toContain('不要铸句')
  })

  it('states how a human writes numbers, and that provenance is still required', () => {
    // 用户 2026-11-29「活人不会把数字写那么细」：正文最多一位小数、金额两位有效数字，
    // 但出处底线仍在——这两个半句必须同时出现，只写一半就是「放宽」或「抄表」。
    const prompt = systemPrompt()
    expect(prompt).toContain('最多一位小数')
    expect(prompt).toContain('每个数都必须有出处')
  })

  it('restates it in every repair message, even when the defect is not the top-level shape', () => {
    const messages = repairMessage({ errorCode: 'analysis-invalid-output-schema', rule: 'shape:conclusion:extra' })
    const content = messages.at(-1)!.content
    expect(content).toContain(TOP_LEVEL_SIBLING_RULE)
    // 顺带钉住顺序：形状句在前，缺陷句在后——先让它看结构，再看具体哪条错了。
    expect(content.indexOf(TOP_LEVEL_SIBLING_RULE)).toBeLessThan(content.indexOf('上一次'))
  })

  it('restates it for a top-level defect too', () => {
    const messages = repairMessage({ errorCode: 'analysis-invalid-output-schema', rule: 'shape:top-level:missing-knownFacts' })
    expect(messages.at(-1)!.content).toContain(TOP_LEVEL_SIBLING_RULE)
  })
})
