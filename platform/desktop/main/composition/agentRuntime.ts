import { join } from 'node:path'
import { createSkillService } from '../../../ai/agent-platform/skills/skillService'
import { syncInUseModelPatrolSchedule } from '../../../ai/providers/registerInUseModelPatrolJob'
import { ProductAgentToolHandlerRegistration } from '../../../ai/product-tools/productAgentToolBootstrapContracts'
import { ProductAgentToolRegistry } from '../../../ai/product-tools'
import { setProductMcpToolSource } from '../mcp/productMcpTools'
import type { createPlatformCore } from './platformCore'
import type { createRepositories } from './repositories'
import { getJobRuntimeForDisposal } from './slots'

export type AgentRuntimePorts = Readonly<{
  userDataPath: string
  tempPath: string
  core: ReturnType<typeof createPlatformCore>
  repositories: ReturnType<typeof createRepositories>
}>

/** 退出清理已开始的标记。历史遗留：当前没有任何赋值点，读取恒为 false（见台账）。 */
export let platformRuntimesDisposed = false

/**
 * 旧 agent 运行时已退出启动链：这里只保留 DSH 与产品工具仍在用的注册表、
 * 处理器登记口、内建技能服务与模型巡检的调度钩子，不再构造会话运行时或驱动。
 */
export function createAgentRuntime(ports: AgentRuntimePorts) {
  const { userDataPath, tempPath, core, repositories } = ports
  const { providerStore } = core
  const { agentRepositories } = repositories

  const skillsRoot = join(userDataPath, 'platform', 'agents', 'Skills')
  const skillService = createSkillService({
    paths: {
      skillsRoot,
      installTempRoot: join(tempPath, 'ai-desktop-platform', 'skill-install')
    },
    queries: {
      list: agentRepositories.skills.list
    }
  })
  const productAgentToolRegistry = new ProductAgentToolRegistry()
  function registerProductAgentToolHandler(registration: ProductAgentToolHandlerRegistration): void {
    productAgentToolRegistry.registerHandler(registration)
  }
  // 旁路的 MCP 暴露：工具清单从这张产品工具表长出来（产品加一个只读能力，那边自动多一个工具）。
  // 这里只给取数函数，不在装配期取——旁路是懒启动的，取数发生在用户真的点开那一页时。
  setProductMcpToolSource(() => productAgentToolRegistry.listResolvedRegistrations())

  /** 供应商的启用/凭据/增删都会改变「有没有可探目标」，调度要跟着走。 */
  function syncInUseModelPatrolScheduleFromState(): void {
    const runtime = getJobRuntimeForDisposal()
    if (!runtime) return
    void syncInUseModelPatrolSchedule(runtime, {
      isReady: async () => {
        const providers = (await providerStore.getState()).providers
        return providers.some((provider) => provider.enabled && Boolean(provider.apiKeyRef))
      }
    })
  }

  return {
    registerProductAgentToolHandler,
    syncInUseModelPatrolScheduleFromState,
    skillService,
    productAgentToolRegistry
  }
}
