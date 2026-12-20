/**
 * 兼容转发壳：运行服务绑定已并入 `analysisLineRegistry`；等并行改动中的 store 用例落库后删除本壳。
 */
export {
  analysisRunPolicy,
  createAnalysisRunService,
  type AnalysisRunDispatch,
  type AnalysisRunEnqueueInput,
  type AnalysisRunModelRef,
  type AnalysisRunRecovery,
  type AnalysisRunService
} from './analysisLineRegistry'
