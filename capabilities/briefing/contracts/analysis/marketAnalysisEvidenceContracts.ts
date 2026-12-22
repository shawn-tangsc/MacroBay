/**
 * 兼容转出：证据形状已下沉 `platform/ai/analysis-run/contracts/analysisEvidence`。
 * 这里只把平台泛型按本能力的域闭集、数据访问 profile 与策略版本收窄回旧类型名。
 */
import type {
  AgentEvidenceRef as PlatformAgentEvidenceRef,
  AgentFact as PlatformAgentFact,
  EvidenceSnapshot as PlatformEvidenceSnapshot,
  SnapshotChange as PlatformSnapshotChange,
  SnapshotFactChange as PlatformSnapshotFactChange,
  SnapshotTrigger as PlatformSnapshotTrigger,
  SourceHealthFlag as PlatformSourceHealthFlag
} from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { AnalysisDomain, MarketAnalysisDataAccessProfileId } from './marketAnalysisContracts'

export type AgentFact = PlatformAgentFact<AnalysisDomain>
export type AgentEvidenceRef = PlatformAgentEvidenceRef
export type SourceHealthFlag = PlatformSourceHealthFlag
export type SnapshotFactChange = PlatformSnapshotFactChange<AnalysisDomain>
export type SnapshotChange = PlatformSnapshotChange<AnalysisDomain>
export type SnapshotTrigger = PlatformSnapshotTrigger<'intelligence-item'>
export type EvidenceSnapshot = PlatformEvidenceSnapshot<
  AnalysisDomain,
  MarketAnalysisDataAccessProfileId,
  'cryptoMarketAnalysisTriggerPolicy.v1',
  'intelligence-item'
>
