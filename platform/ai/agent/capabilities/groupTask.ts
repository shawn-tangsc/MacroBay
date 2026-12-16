/**
 * 框架无关能力门面：群任务的形状与监视器类型入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；本批只收口纯类型，不新增能力。
 */
export type {
  GroupTaskFinish,
  GroupTaskRun,
  GroupTaskStep,
  GroupTaskStepSpec
} from '../frameworks/dsh/dshGroupTaskRuntime'
export type { GroupTaskMonitor } from '../frameworks/dsh/dshGroupTaskMonitor'
export type {
  GroupTaskMonitorJobDeps,
  GroupTaskMonitorJobRecord
} from '../frameworks/dsh/dshGroupTaskMonitorJob'
