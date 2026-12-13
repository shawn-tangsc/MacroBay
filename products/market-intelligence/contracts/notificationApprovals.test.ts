import { describe, expect, it } from 'vitest'

import { surfaceGroupMismatches } from '@platform/notifications/contracts/notificationSurfaceSelection'

import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS as approvals } from './notificationApprovals'
import { marketIntelligenceProductManifest as manifest } from '../product.manifest'

/**
 * 情报模块**自己**签过的批准值（契约 §4.1）。这里断的全是本产品的事：
 * 平台侧不再替产品作证（b3-1：平台测试里不出现产品事件字面量），所以「哪几条、批了哪几档」
 * 从平台那张表搬到这里，事实与期望值逐字不变。
 */
const ids = Object.keys(approvals)
const declared = (manifest.notificationEvents ?? []).map((event) => event.id)
const levelsOf = (id: string) => approvals[id]!.approvedDisruptionLevels

describe('market-intelligence approvals', () => {
  it('signs exactly the events it declares, checked in both directions', () => {
    // 双向：签了没声明 = 死配置；声明了没签 = 读者看不见的窟窿（装配期只会退化成「只进中心」）。
    expect({
      signedWithoutDeclaration: ids.filter((id) => !declared.includes(id)),
      declaredWithoutSignature: declared.filter((id) => !ids.includes(id))
    }).toEqual({ signedWithoutDeclaration: [], declaredWithoutSignature: [] })
  })

  it('keeps desktop to the failure/status events plus the finished briefing', () => {
    // 桌面对「信息类」不开放（用户原话：没打开应用还被轰炸）。2026-11-06 用户追加一条：
    // **日报生成成功**也要能弹；同日摘掉它的 `toast`——用户只说了桌面，「不弹应用内提示」是 11-04 的原话。
    // 2026-11-11 再加一条：**日历刷新失败**（用户「失败了，要通知」）——失败类，且只批中心 + 桌面。
    // 顺序即签署文件里的顺序；新增或摘掉一条必须在这里显式改，不靠数字对上蒙过去。
    expect(ids.filter((id) => levelsOf(id).includes('desktop'))).toEqual([
      'market-intelligence.briefing.failed',
      'market-intelligence.briefing.ready',
      'market-intelligence.calendar.refresh-failed',
      'market-intelligence.source.consecutive-failed',
      'market-intelligence.source.stale',
      // a318e5a（2026-11-16）加了这条的批准与声明，却没同步这张期望表——HEAD 上它一直是红的。
      'market-intelligence.source.symbol-not-supported',
      'market-intelligence.timezone.invalid',
      // 2026-11-18（R40）：非低重要性舆情**只发桌面**——桌面说「来了条要紧的」，手机那条另算。
      'market-intelligence.news.item-arrived',
      // 2026-11-18 08:07（R42）：用户「我要桌面的」——资金面读数变了也进桌面。
      // 这是给「桌面只留失败 / 需修正 / 系统状态」开的一个**用户点名**的例外，不是顺手放的：
      // 产品同日重签，PRD §3 与验收 N42 都记了这条例外，撤掉它要先改 PRD。
      'market-intelligence.capital-flow.etf-updated',
      'market-intelligence.capital-flow.stablecoin-updated'
    ])
  })

  it('requests every surface the finished briefing was approved for, so no signed level is dead', () => {
    // 2026-11-04 用户翻案恢复「日报完成推手机」，11-06 又加了桌面档；批准表两档都批了。
    // 声明若仍写 []，运行时只会投中心——提交发生、读者收不到，正是这条要钉住的假实现。
    const ready = (manifest.notificationEvents ?? [])
      .find((event) => event.id === 'market-intelligence.briefing.ready')
    expect(ready?.requestedDisruptionLevels).toEqual(['channel', 'desktop'])
  })

  it('keeps the phone leg to the events the user approved for it', () => {
    // N2 日报完成、N3 信号、N5 宏观事件、N11 事件开始前、N10 舆情、分析结论、市场状态换人。
    // N10 只批手机（2026-11-18 撤掉 center），结论批 center + channel——两档的差别是产品决定。
    expect(ids.filter((id) => levelsOf(id).includes('channel'))).toEqual([
      'market-intelligence.briefing.ready',
      'market-intelligence.signal.triggered',
      'market-intelligence.macro.event-landed',
      'market-intelligence.calendar.event-upcoming',
      // 日历解读出稿与补值（2026-12-13 补签时落进批准文件，这张清单当时没同步——本笔按已签值补齐）。
      'market-intelligence.calendar.interpretation',
      'market-intelligence.calendar.value-filled',
      'market-intelligence.analysis.conclusion',
      // 自测结论（用户 2026-12-13 要求「最后结果可以推送到手机」）：读者自己按的测试，一次一条，
      // 去重键 room+seconds，重跑才算新的一次。
      'market-intelligence.group-self-test.result',
      // 生成帖子（用户 2026-12-13 要求推手机并标明测试）：读者按一次、推一条，去重键 runAt，
      // 重跑算新的一次；标题带【测试】。
      'market-intelligence.post-generation.result',
      // 意图不明确的提问（2026-12-13）：问读者一句才继续，去重键 questionId，一次一条。
      'market-intelligence.post-generation.clarification',
      // 市场状态换人（2026-11-30 产品经理签，`69a7bfc65`）：这是市场事实变了（谁在领涨），与
      // signal 同类；判据限死两种交叉、同拍同对一条、日限 12，噪声有上限。不批桌面、不批提示。
      // 环境档变了（签署人 2026-12-13 签）：读者做日内交易，档位一变要当场知道——批手机。
      // 这张清单当时没同步，本笔按已签值补齐。
      'market-intelligence.market-state.regime-changed'
    ])
  })

  it('leaves these events without a toast, on purpose', () => {
    // 提示默认开：关掉桌面时它是唯一的本机提醒。不批提示的三条都有理由，不是漏配：
    // - 日报完成：**桌面批准、提示不批**——11-04 用户原话「不弹提示」，11-06 只要求桌面通知，
    //   两格不是一回事，留着提示就是替他多要一次打扰（别顺手补回来）；
    // - N10 舆情：信息类，手机与中心就够；
    // - 分析结论：完成类，用户要的是「结论到了」这一声，反过来只在手机与中心（同向时由调用方收窄到中心）。
    // - 日历刷新失败（2026-11-11）：失败类但只批中心 + 桌面——它是对后台维护的一次说明，
    //   不是要读者现在动手，提示那一格没有获批，别顺手补。
    expect(ids.filter((id) => !levelsOf(id).includes('toast'))).toEqual([
      'market-intelligence.briefing.ready',
      'market-intelligence.calendar.refresh-failed',
      // 非低重要性舆情（2026-11-18）：只批桌面。提示是另一种打扰，桌面已经说了一次。
      'market-intelligence.news.item-arrived',
      'market-intelligence.analysis.conclusion',
      // 自测结论（2026-12-13）：读者自己按的测试，中心 + 手机就够，不弹提示。
      'market-intelligence.group-self-test.result',
      // 生成帖子（2026-12-13）：同属「读者按出来的一次结果」，中心 + 手机，不弹提示。
      'market-intelligence.post-generation.result',
      // 意图不明确的提问（2026-12-13）：要读者回一句，中心 + 手机，不弹提示。
      'market-intelligence.post-generation.clarification',
      // 分析没跑成（2026-11-18）：只批中心——不进桌面、不进手机，提示那一格没有获批。
      'market-intelligence.analysis.failed',
      // R42（2026-11-18）：资金面读数变了，只批中心 + 提示弹框；toast 那一格没批。
      'market-intelligence.capital-flow.etf-updated',
      'market-intelligence.capital-flow.stablecoin-updated',
      // 市场状态腿状态（2026-11-30 产品经理签，`69a7bfc65`）：只批中心——「我们没读到这条腿」，
      // 不是市场出了事、也不是要他动手；手机档留给「出了份分析」和「要你动手」两类，提示更不批。
      'market-intelligence.market-state.leg-status',
      // 市场状态换人（2026-11-30 产品经理签，`69a7bfc65`）：批中心 + 手机。市场事实的通知，
      // 手机已经说了一次，提示那一格没有获批。
      // 环境档变了（2026-12-13 签署人签）：批中心 + 手机，提示那一格没有获批；本笔按已签值补齐。
      'market-intelligence.market-state.regime-changed'
    ])
  })

  it('never approves a quiet-hours bypass, and keeps center everywhere it was not withdrawn on purpose', () => {
    // 「谁能穿透免打扰」在平台侧是自检那条；产品事件一条都不穿透（多放一条就是替读者多批一次打扰）。
    //
    // center 不是天然必答项：2026-11-18 用户定「舆情不进中心」（R40 §3）。
    // **例外必须逐条列出来**，不能让这条不变量退化成「想撤就撤」。
    const CENTER_WITHDRAWN = [
      'market-intelligence.news.item-arrived',
      // 2026-11-18（R42）：用户「失败才进中心」——资金面读数更新只走弹框 + 桌面。
      // 撤 center 的前提是 `occurrence` 去重（平台装配期就按这个判，撤错会直接拒）。
      'market-intelligence.capital-flow.etf-updated',
      'market-intelligence.capital-flow.stablecoin-updated'
    ] as const
    for (const id of ids) {
      if (!(CENTER_WITHDRAWN as readonly string[]).includes(id)) {
        expect(levelsOf(id), `${id} 必须含 center`).toContain('center')
      } else {
        expect(levelsOf(id), `${id} 撤了 center 就不许再留`).not.toContain('center')
      }
      expect(approvals[id]!.approvedBypassQuietHours, `${id} 不应批准穿透免打扰`).toBe(false)
    }
  })

  it('keeps the calendar group honest: its two members approve the same selectable faces', () => {
    // 组内不一致 = 读者在「日历事件」里勾一次，只对一半生效。这条判据原来在平台测试里读那张共享表，
    // 现在读产品自己的签署文件——同一事实，来源换成它该有的那一份。
    expect(surfaceGroupMismatches(approvals)).toEqual([])
    expect(ids.filter((id) => approvals[id]!.surfaceGroup === 'calendar-events')).toEqual([
      'market-intelligence.macro.event-landed',
      'market-intelligence.calendar.event-upcoming',
      // 2026-12-13 补签时发现：这两条早就带着组键进了批准文件，清单没跟——本笔按已签值补齐。
      'market-intelligence.calendar.interpretation',
      'market-intelligence.calendar.value-filled'
    ])
  })

  it('registers neither the withdrawn calibration result nor the skipped interpreted signal', () => {
    // 裁定 A：不登记 signal.interpreted，编号跳过 N4，也不许换号补位。
    expect(declared).not.toContain('market-intelligence.signal.interpreted')
    // N8 calibration.result 2026-11-04 撤回：编号不复用，行也不留（留着就是静默复活的口子）。
    expect(declared).not.toContain('market-intelligence.calibration.result')
    expect(ids).not.toContain('market-intelligence.signal.interpreted')
    expect(ids).not.toContain('market-intelligence.calibration.result')
    // 完成类确实在：读者在情报页可以关掉它的手机推送。
    expect(ids).toContain('market-intelligence.briefing.ready')
  })
})
