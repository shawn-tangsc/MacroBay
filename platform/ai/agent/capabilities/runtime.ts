/**
 * 框架无关能力门面：运行态（进程访问、用量、运行上下文、工具账本、新段实验）入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 */
export {
  dshProcessAccess,
  ensureDshReady,
  resolveDshBriefRuntime,
  roleKeyOfDshBotId,
  setDshProcessAccess
} from '../frameworks/dsh/dshProcessAccess'
export { readDshRunUsages } from '../frameworks/dsh/dshRunUsage'
export { freshPartBeforeRunEnabled, newsFreshPartEnabled } from '../frameworks/dsh/dshFreshPartExperiment'
export {
  FRESH_PART_EXPERIMENT_ROLE_KEY,
  createFreshPartExperiment,
  isFreshPartExperimentEnabled
} from '../frameworks/dsh/dshFreshPartExperiment'
export { findDshBotIdByName, startFreshPartViaDsh } from '../frameworks/dsh/dshFreshPartStart'
export {
  startFreshPartBeforeTask
} from '../frameworks/dsh/dshFreshPartBeforeTask'
export {
  beginAnalysisRun,
  beginFreshPartRun,
  beginNewsAnalysisRun,
  claimFreshPartForNewsRun,
  claimFreshPartForRun,
  endAnalysisRun,
  endFreshPartRun,
  endNewsAnalysisRun,
  resetNewsRunContextForTest
} from '../frameworks/dsh/dshNewsRunContext'
export {
  beginAnalysisToolLedger,
  endAnalysisToolLedger
} from '../frameworks/dsh/dshToolLedger'
export { wrapToolWithAnalysisBudget } from '../frameworks/dsh/dshToolLedger'
export { DSH_MCP_SERVER_NAME } from '../frameworks/dsh/dshMcp'
export { resolveAnalysisAuthorRuntime } from '../frameworks/dsh/analysisRuntime'
