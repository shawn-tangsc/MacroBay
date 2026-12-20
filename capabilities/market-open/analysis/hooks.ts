import type {
  AnalysisCapabilityHookContribution,
  AnalysisContextCaveat,
  AnalysisContextMetric
} from '@platform/ai/analysis-run/contracts/hooks'

import { analysisSessionSlots, triggerKeyForSlot } from '@capabilities/shared-contracts'

import { MARKET_OPEN_ROOSTER_AGENT_ID } from '../agents/roles'
import { marketOpenAnalysisVocabulary } from './analysisVocabulary'
import {
  buildSessionOpenPrompt,
  marketOpenReadableNames,
  matchSessionOpenTrigger
} from './sessionOpenBase'
import { sessionOpenProfile } from './sessionOpenProfile'

/**
 * market-open 的能力分析钩子贡献（第 2 类契约，见 platform/ai/analysis-run/README.md）。
 *
 * 身份与产品 `analysisOrchestratorDeps.ts` 的 canonical 身份一致：
 * `market-open / market / session-open`（装配处按身份合并，差一个字都会 fail-closed）。
 *
 * 本文件交付槽位（触发键、可读名词表、上下文缺口/读数、档位、对话档位与署名角色）与
 * 第 3 批 base 钩子的已实现部分：`matchTrigger` / `buildPrompt`（见 `sessionOpenBase.ts`）。
 * `buildSnapshot` / `validateOutput` 由平台框架接入五个读数能力公开读口后补齐，今天由产品
 * 过渡基座兜底（`selectAnalysisCapabilityHookBase` 按方法覆盖）：所需读口为
 * market-watch `createCrossAssetSnapshotQuery`、derivatives `createPerpetualPositioningSqliteStore`
 * / `projectFundingDomain`、funds-ledger `createCapitalConditionsSnapshotQueryService`、
 * sentiment `createOptionSkewPointStore` / `queryFearGreedSnapshot`、event-watch
 * `readStandardCalendarMonth`（归属登记在 `sessionOpenReadings.ts`）。
 *
 * 故意留空的槽位：
 * - `contentChecks`：产品 `analysisContentChecks` 目前没有开盘专属判据（盘口第二轮两段齐是
 *   `validateOutput` 的形状规则 `sessionPlanDefect`，不在内容检查里），不造空规则；
 * - `selfReview`：产品 `analysisSelfReview` 当前只对 fear-greed 档启用，盘口没有自审回合，
 *   不造空壳。
 */
/** 三场开盘的精确触发键（`schedule.<slot>.open`）；只声明这三条，不占手动键与其他 schedule 键。 */
const SESSION_OPEN_TRIGGER_KEYS: readonly string[] = Object.freeze(
  analysisSessionSlots.map(triggerKeyForSlot)
)

/** 开盘读数指标：取盘口档位各问的 metric 白名单（指标名由各数据系列能力 hooks 给出）。 */
const marketOpenContextMetrics: readonly AnalysisContextMetric[] = Object.freeze(
  [...new Set(sessionOpenProfile.questions.flatMap(question => question.metrics))].map(code =>
    Object.freeze({ code, factIds: Object.freeze([]) })
  )
)

/** 开盘缺口词：摘要两段都没读到、没有上一盘读数、第二轮动作没跑起来。 */
const marketOpenContextCaveats: readonly AnalysisContextCaveat[] = Object.freeze(
  Object.keys(marketOpenAnalysisVocabulary.caveat).map(code => Object.freeze({ code }))
)

export const marketOpenAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'market-open',
    analysisKind: 'market',
    analysisId: 'session-open',
    slots: Object.freeze({
      triggerKeys: Object.freeze(
        SESSION_OPEN_TRIGGER_KEYS.map(prefix => Object.freeze({
          prefix,
          category: 'scheduledOpen',
          moduleId: null
        }))
      ),
      readableNames: () => marketOpenReadableNames,
      caveats: () => marketOpenContextCaveats,
      contextMetrics: () => marketOpenContextMetrics,
      profiles: Object.freeze([
        Object.freeze({
          id: sessionOpenProfile.id,
          triggerKeys: Object.freeze([...SESSION_OPEN_TRIGGER_KEYS]),
          promptVersion: '09-session-open@1'
        })
      ]),
      dialogue: Object.freeze({ profiles: Object.freeze([sessionOpenProfile.id]) }),
      agentRole: () => Object.freeze({
        agentId: MARKET_OPEN_ROOSTER_AGENT_ID,
        roleKey: 'scheduledOpen'
      })
    }),
    /**
     * 第 3 批 base：只交已实现的两项；buildSnapshot / validateOutput 仍由产品过渡基座兜底，
     * 等平台框架接能力公开读口的机制落库后由本文件补齐（不在这里造端口/中间态）。
     */
    base: Object.freeze({
      matchTrigger: matchSessionOpenTrigger,
      buildPrompt: buildSessionOpenPrompt
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
