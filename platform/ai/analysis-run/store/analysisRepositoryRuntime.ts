/**
 * 分析仓的进程内注册口（过渡）：产品运行时创建市场分析仓后登记一次，
 * 平台装配构造 `CapabilityRuntimePorts` 时经延迟代理取到同一个实例。
 *
 * 这是把仓库创建从产品迁到平台之前的桥；迁完后本文件与调用一起删除。
 */
import type { WorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'

import type { AnalysisOrchestratorRepository } from '../run/orchestratorRepository'

type RepositoryWithWorkLog = AnalysisOrchestratorRepository & Readonly<{ workLogStore?: WorkLogStoreCore }>

let current: RepositoryWithWorkLog | undefined

export function registerAnalysisRepository(repository: AnalysisOrchestratorRepository): void {
  current = repository as RepositoryWithWorkLog
}

export function currentAnalysisRepository(): AnalysisOrchestratorRepository | undefined {
  return current
}

export function resetAnalysisRepositoryForTests(): void {
  current = undefined
}

/** 端口在装配前构造；真正取属性时再解析已登记的仓库，没有就显式失败。 */
export function createDeferredAnalysisRepository(): AnalysisOrchestratorRepository {
  return new Proxy({} as AnalysisOrchestratorRepository, {
    get(_target, property) {
      const repository = current
      if (repository === undefined) throw new Error('analysis-repository-unavailable')
      const value = Reflect.get(repository, property, repository)
      return typeof value === 'function' ? value.bind(repository) : value
    }
  })
}

/** 工作记录存储的延迟端口：同样解析到产品运行时登记的同一个 workLogStore。 */
export function createDeferredWorkLog(): WorkLogStoreCore {
  return new Proxy({} as WorkLogStoreCore, {
    get(_target, property) {
      const store = current?.workLogStore
      if (store === undefined) throw new Error('work-log-store-unavailable')
      const value = Reflect.get(store, property, store)
      return typeof value === 'function' ? value.bind(store) : value
    }
  })
}
