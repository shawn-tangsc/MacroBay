import type {
  AnalysisCapabilityHookContribution,
  AnalysisContextCaveat,
  AnalysisContextMetric
} from '@platform/ai/analysis-run/contracts/hooks'

import { FUNDS_LEDGER_GOAT_AGENT_ID } from '../agents/roles'
import { fundsLedgerAnalysisVocabulary } from './analysisVocabulary'
import { buildCapitalPrompt, fundsLedgerReadableNames, matchCapitalTrigger } from './capitalBase'
import { buildCapitalSnapshot } from './capitalSnapshot'
import { validateCapitalOutput } from './capitalValidation'
import { buildCapitalWorkRecord } from './capitalWorkRecord'
import { capitalProfile } from './capitalProfile'
import { capitalQuietProfile } from './capitalQuietProfile'
import {
  CAPITAL_SIGNAL_TRIGGER_PREFIX,
  ETF_FLOWS_SIGNAL_TRIGGER_PREFIX
} from './capitalTriggerKeys'

/**
 * funds-ledger 的能力分析钩子贡献（第 2 类批次，身份 `funds-ledger / market / capital`）。
 *
 * 本文件给槽位（触发键前缀、可读名词表、资金面缺口与读数词、两份档位
 * `capital` 与 `capital-quiet`、多轮对话档位与署名角色）与第 3 批 base 的四项方法
 * （`matchTrigger` / `buildPrompt` / `buildSnapshot` / `validateOutput`）。`buildSnapshot` 走
 * `capitalSnapshot.ts`：按 §4.1.14 裁定 C 从 `configureFundsLedgerRuntime` 注入的本能力与
 * dependsOn 公开读口取数；未配置运行时抛具名错误 `analysis-read-runtime-unconfigured`。
 *
 * 本笔**不声明**的槽位，以及为什么：
 * - `contentChecks` / `selfReview`：当前 `analysisContentChecks` / `analysisSelfReview` 里
 *   没有资金面专属规则——内容检查（百分比引用、背离、触发焦点、三档锚点）是跨域共用的，
 *   自审目前只服务恐贪；不为了占位造一条资金面规则，等有专属规则时再加。
 * - `decideRun`：资金面两档目前是产品 `analysisModuleGates` 的显式 pass-through，没有
 *   资金面自己的模块闸/显著性阈值。
 * - `triggerOrigin`：两类触发前缀已由 `triggerKeys` 声明，无需自定义分类。
 * - 对话引擎的 `dialogue.start` / `answer`：问题集本身已在 `capitalProfile` /
 *   `capitalQuietProfile` 里（来自 `capitalQuestions`），引擎接口定稿前不自定义返回形状。
 */

/** 资金面两档共用的模块 id（`capital` 稳定币、`etf-flows` ETF 净流）。 */
const FUNDS_LEDGER_MODULE_IDS = Object.freeze(['capital', 'etf-flows'] as const)

const FUNDS_LEDGER_TRIGGER_PREFIXES = Object.freeze([
  CAPITAL_SIGNAL_TRIGGER_PREFIX,
  ETF_FLOWS_SIGNAL_TRIGGER_PREFIX
] as const)

/**
 * 资金面快照里本能力读的读数词：稳定币 4 格 + ETF 4 格。
 *
 * 稳定币那四格的名字在共享词表（`analysisModelVocabulary`）里，ETF 四格在
 * `fundsLedgerAnalysisVocabulary.metric` 里；这里只声明“上下文里有这些读数”，
 * 每个指标对应的事实集就是它自己的 metric 码。
 */
const FUNDS_LEDGER_CONTEXT_METRIC_CODES = Object.freeze([
  'current-usd',
  'change-1d-usd',
  'change-7d-usd',
  'change-30d-usd',
  ...Object.keys(fundsLedgerAnalysisVocabulary.metric)
])

export const fundsLedgerAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'funds-ledger',
    analysisKind: 'market',
    analysisId: 'capital',
    slots: Object.freeze({
      /**
       * 两类触发键：（稳定币）`signal.capital.*` 归资金面（`funds`），
       * （ETF 净流）`signal.etf-flows.*` 归市场资金流（`marketFlows`）；
       * 两者是同一只未羊、两份模块 id，读者面标题不许同名（2026-12-03）。
       */
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: CAPITAL_SIGNAL_TRIGGER_PREFIX,
          category: 'funds',
          moduleId: 'capital'
        }),
        Object.freeze({
          prefix: ETF_FLOWS_SIGNAL_TRIGGER_PREFIX,
          category: 'marketFlows',
          moduleId: 'etf-flows'
        })
      ]),
      readableNames: () => fundsLedgerReadableNames,
      /**
       * 资金面快照域内唯一的缺口码是 `etf-unavailable`（ETF 那条腿没读到），
       * 与快照投影 `projectCapital` 发出的码一致。工作记录那 8 个工作缺口原因码
       * （`source-unreadable` 等）不是快照 caveat，且产品文案表没有它们的读者名，
       * 不在本笔塞进这里（补了名字就必须同笔改 `productText`，不属于本包）。
       */
      caveats: (): readonly AnalysisContextCaveat[] => Object.freeze(
        Object.keys(fundsLedgerAnalysisVocabulary.caveat).map((code) => Object.freeze({ code }))
      ),
      contextMetrics: (): readonly AnalysisContextMetric[] => Object.freeze(
        FUNDS_LEDGER_CONTEXT_METRIC_CODES.map((code) => Object.freeze({
          code,
          factIds: Object.freeze([code])
        }))
      ),
      /**
       * 两份档位：完整版 `capital` 与平静日短版 `capital-quiet`。
       * 平静日不是另一条触发前缀，而是同一轮资金面运行里由 `decideCapitalQuietDay` 换档，
       * 所以它只声明共用模块、不声明自己的触发键。
       */
      profiles: Object.freeze([
        Object.freeze({
          id: capitalProfile.id,
          triggerKeys: FUNDS_LEDGER_TRIGGER_PREFIXES,
          moduleIds: FUNDS_LEDGER_MODULE_IDS,
          promptVersion: 'capital-v1'
        }),
        Object.freeze({
          id: capitalQuietProfile.id,
          moduleIds: FUNDS_LEDGER_MODULE_IDS,
          promptVersion: 'capital-quiet-v1'
        })
      ]),
      dialogue: Object.freeze({
        profiles: Object.freeze([capitalProfile.id, capitalQuietProfile.id])
      }),
      agentRole: () => Object.freeze({
        agentId: FUNDS_LEDGER_GOAT_AGENT_ID,
        roleKey: 'capital'
      })
    }),
    /** 第 3 批 base：四项齐 + 可选 buildWorkRecord（W2，只产内容不写库）。 */
    base: Object.freeze({
      matchTrigger: matchCapitalTrigger,
      buildPrompt: buildCapitalPrompt,
      buildSnapshot: buildCapitalSnapshot,
      validateOutput: validateCapitalOutput,
      buildWorkRecord: buildCapitalWorkRecord
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
