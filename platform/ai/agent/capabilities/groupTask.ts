/**
 * 框架无关能力门面：群任务的形状、运行、投递与监视器入口。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 */
import { requireAgentCapability } from './capabilityErrors'
import { runGroupTask as dshRunGroupTask } from '../frameworks/dsh/dshGroupTaskRuntime'
import { groupTaskRooms as dshGroupTaskRooms } from '../frameworks/dsh/dshGroupTaskRooms'

export type {
  GroupTaskFinish,
  GroupTaskLedger,
  GroupTaskRedoPending,
  GroupTaskRun,
  GroupTaskStep,
  GroupTaskStepSpec,
  GroupTaskWorkflow
} from '../frameworks/dsh/dshGroupTaskRuntime'
export { groupTaskRedoPendingOf } from '../frameworks/dsh/dshGroupTaskRedo'
export const runGroupTask: typeof dshRunGroupTask = async (...args) => {
  requireAgentCapability('groupTask')
  return await dshRunGroupTask(...args)
}

export {
  beginGroupTaskDeliveries,
  endGroupTaskDeliveries,
  forgetGroupTaskSubmissionsForTest,
  groupTaskRejectionOf,
  groupTaskTerminalBlockOf,
  noteGroupTaskTerminalBlock,
  groupTaskDeliveriesOf,
  noteSubmitRejected,
  ordersOfRoom,
  resetGroupTaskRejection,
  runningGroupTaskOrders,
  submitGroupTaskDelivery
} from '../frameworks/dsh/dshGroupTaskSubmissions'
export type { GroupTaskRejection, GroupTaskTerminalBlock, GroupTaskTerminalBlockCode, SubmitDeliveryResult, SubmitRejectReason } from '../frameworks/dsh/dshGroupTaskSubmissions'
export {
  forgetGroupTaskRoomsForTest,
  setGroupTaskRooms
} from '../frameworks/dsh/dshGroupTaskRooms'
export const groupTaskRooms: typeof dshGroupTaskRooms = () => {
  requireAgentCapability('groupTask')
  return dshGroupTaskRooms()
}
export { isRealMessage, resolveMemberIds, textOf } from '../frameworks/dsh/dshGroupTaskMembers'
export { stepNameOf } from '../frameworks/dsh/dshGroupTaskSteps'
export { createGroupReader } from '../frameworks/dsh/dshGroupRead'
export type { GroupReader, GroupReaderDeps } from '../frameworks/dsh/dshGroupRead'

export type { GroupTaskMonitor } from '../frameworks/dsh/dshGroupTaskMonitor'
export { groupTaskMonitorStates } from '../frameworks/dsh/dshGroupTaskMonitor'
export type {
  GroupTaskMonitorJobDeps,
  GroupTaskMonitorJobRecord
} from '../frameworks/dsh/dshGroupTaskMonitorJob'
export { registerGroupTaskMonitorJob, sweepGroupTaskMonitor } from '../frameworks/dsh/dshGroupTaskMonitorJob'
