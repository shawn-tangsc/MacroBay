/**
 * 框架无关能力门面：群任务的形状、运行、投递与监视器入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 */
export type {
  GroupTaskFinish,
  GroupTaskLedger,
  GroupTaskRun,
  GroupTaskStep,
  GroupTaskStepSpec,
  GroupTaskWorkflow
} from '../frameworks/dsh/dshGroupTaskRuntime'
export { runGroupTask } from '../frameworks/dsh/dshGroupTaskRuntime'

export {
  beginGroupTaskDeliveries,
  endGroupTaskDeliveries,
  forgetGroupTaskSubmissionsForTest,
  groupTaskDeliveriesOf
} from '../frameworks/dsh/dshGroupTaskSubmissions'
export {
  forgetGroupTaskRoomsForTest,
  groupTaskRooms,
  setGroupTaskRooms
} from '../frameworks/dsh/dshGroupTaskRooms'
export { isRealMessage, textOf } from '../frameworks/dsh/dshGroupTaskMembers'
export { stepNameOf } from '../frameworks/dsh/dshGroupTaskSteps'

export type { GroupTaskMonitor } from '../frameworks/dsh/dshGroupTaskMonitor'
export { groupTaskMonitorStates } from '../frameworks/dsh/dshGroupTaskMonitor'
export type {
  GroupTaskMonitorJobDeps,
  GroupTaskMonitorJobRecord
} from '../frameworks/dsh/dshGroupTaskMonitorJob'
export { registerGroupTaskMonitorJob, sweepGroupTaskMonitor } from '../frameworks/dsh/dshGroupTaskMonitorJob'
