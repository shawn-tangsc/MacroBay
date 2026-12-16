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
export { newsFreshPartEnabled } from '../frameworks/dsh/dshFreshPartExperiment'
export {
  beginNewsAnalysisRun,
  claimFreshPartForNewsRun,
  endNewsAnalysisRun,
  resetNewsRunContextForTest
} from '../frameworks/dsh/dshNewsRunContext'
export {
  beginAnalysisToolLedger,
  endAnalysisToolLedger
} from '../frameworks/dsh/dshToolLedger'
