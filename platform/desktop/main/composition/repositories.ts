import { app, protocol, safeStorage, session } from 'electron'
import { join } from 'node:path'
import type { AgentStoreState } from '../../../ai/agent-platform/store/agentStore'
import { ChannelInboundRepository, ChannelDeliveryRepository, ChannelAdapterAcceptanceRegistry, ChannelAcceptanceService, ChannelManagementRepository, ChannelManagementService, ChannelSecureHandoff, TelegramOffsetRepository, SlackRuntimeRepository, LarkRuntimeRepository, QqRuntimeRepository, DiscordRuntimeRepository, WechatEnrollmentRepository, WechatRuntimeRepository } from '../../../ai/agent-platform/channels'
import { createElectronChannelCredentialVault } from '../../../secrets/channels'
import { createAssistantImageMessageService } from '../../../ai/assistant-platform/images/assistantImageMessageService'
import { createGeneratedImageStorage } from '../../../storage/generatedImageStorage'
import { createContentAddressedBlobStore } from '../../../storage/contentAddressedBlobs'
import { setChannelAttachmentBlobStore } from './slots'
import { configureChannelPosterOutbox, createChannelPosterOutbox } from '../../../storage/channelPosterOutbox'
import { registerGeneratedImageScheme } from '../generatedImageProtocol'
import { createAgentPlatformServices } from '../../../ai/agent-platform/services'
import {
  listAgentSessionEventEpochs,
  listAgentSessionEventsByEpoch,
  listAgentSessionEventsBySeqRange,
  readAgentSessionEventLedgerSince
} from '../../../ai/agent-platform/repositories/agentSessionEvents'
import { createAgentPlatformDatabase } from '../../../ai/agent-platform/db/createAgentPlatformDatabase'
import { setAskBotUsageDatabase } from './askBotUsageDatabase'
import { createAssistantPlatformDatabase } from '../../../ai/assistant-platform/db/createAssistantPlatformDatabase'
import { createAssistantPlatformRepositories } from '../../../ai/assistant-platform/repositories/createAssistantPlatformRepositories'
import { createChannelSmokeRouter } from '../../../ai/agent-platform/channels/channelSmokeEnable'
import { isChannelRuntimeFailureMirrorCode, mirrorRuntimeFailure } from '../../../ai/agent-platform/channels/channelRuntimeFailureMirror'
import { createDiscordChannelSmoke } from '../../../ai/agent-platform/channels/discord/discordChannelSmoke'
import { discordUserAgent } from '../../../ai/agent-platform/channels/discord/discordUserAgent'
import { createLarkChannelSmoke } from '../../../ai/agent-platform/channels/lark/larkChannelSmoke'
import { createQqChannelSmoke } from '../../../ai/agent-platform/channels/qq/qqChannelSmoke'
import { createSlackChannelSmoke } from '../../../ai/agent-platform/channels/slack/slackChannelSmoke'
import { createTelegramChannelSmoke } from '../../../ai/agent-platform/channels/telegram/telegramChannelSmoke'
import { describeActiveProxy, resolveActiveProxy } from '../../../network/activeProxyState'
import { getPlatformFetch } from '../../../network/platformFetch'
import { createAgentPlatformRepositories } from '../../../ai/agent-platform/repositories/createAgentPlatformRepositories'
import { createAgentSqliteStoreWithOptions } from '../../../ai/agent-platform/store/agentSqliteStore'
import { processBootId } from '../processBootId'
import { createDefaultAgentPersistentState } from '../../../ai/agent-platform/store/agentPersistentStore'
import { testModelProviderConnection } from '../../../ai/providers/providerConnection'
import { createInUseModelPatrolRuntime } from '../../../ai/providers/inUseModelPatrolRuntime'
import { createJsonFileStorage } from '../../../storage/jsonFileStorage'
import { createJobRunSqliteStore } from '../../../jobs'
import { createWorkspaceTestFixtureAgentSeed } from '../workspaceTestFixtures'
import { createTaskAutomationSmokeSeed } from '../taskAutomationSmokeFixture'

import type { createPlatformCore } from './platformCore'

export type RepositoriesPorts = Readonly<{
  userDataPath: string
  core: ReturnType<typeof createPlatformCore>
  /** 受保护区里的验收画像开关：构造期要读，按「没有时机语义的可变输入」从端口进。 */
  taskAutomationSmokeProfile: { enabled: boolean }
}>

export function createRepositories(ports: RepositoriesPorts) {
  const { userDataPath, core, taskAutomationSmokeProfile } = ports
  const { settingsStore, providerStore, workspaceTestFixtures, shellTimeZone } = core

const legacyAgentStorage = createJsonFileStorage<AgentStoreState>(
  join(userDataPath, 'platform', 'agents.json'),
  createDefaultAgentPersistentState()
)
const agentDatabase = createAgentPlatformDatabase(join(userDataPath, 'platform', 'agents.sqlite'))
// 这个库全仓只打开这一次；`ask_bot` 记账要用它（迁移 0056 的 ai_token_usage）。
setAskBotUsageDatabase(agentDatabase)
const assistantDatabase = createAssistantPlatformDatabase(join(userDataPath, 'platform', 'assistants.sqlite'))
const agentRepositories = createAgentPlatformRepositories(agentDatabase, { bootId: processBootId })
const assistantRepositories = createAssistantPlatformRepositories(assistantDatabase, { bootId: processBootId })
/**
 * T1/T2：生成图片落 `userData/generated-images/`（文件名 = 内容 hash），消息只存引用；
 * 渲染层通过 `app-image://generated-images/<hash>.<ext>` 读图（协议见 generatedImageProtocol.ts）。
 */
const generatedImagesDirectory = join(userDataPath, 'generated-images')
const generatedImageStorage = createGeneratedImageStorage({ directory: generatedImagesDirectory })
/**
 * 日报海报的暂存区（`userData/channel-outbox/`）：与生成图**分目录**——来源不同，不能靠目录混用。
 * 这里建一次并登记到进程内单例，产品侧的 `publishToPhone` 取同一个实例（两处各建就会有两套记录）。
 */
/**
 * 入站附件的字节（0.4.5）：`userData/platform/channel-attachments/`，内容寻址（全 64 位 sha256）。
 * 与生成图**分目录**：读者发来的与模型生成的来源不同，保留期也不同，共目录就会把两件事绑死。
 */
const channelAttachmentBlobStore = createContentAddressedBlobStore({
  directory: join(userDataPath, 'platform', 'channel-attachments')
})
setChannelAttachmentBlobStore(channelAttachmentBlobStore)
const channelPosterOutbox = createChannelPosterOutbox({
  directory: join(userDataPath, 'channel-outbox'),
  now: () => new Date().toISOString()
})
configureChannelPosterOutbox(channelPosterOutbox)
const assistantImageMessages = createAssistantImageMessageService({
  repositories: assistantRepositories,
  storage: generatedImageStorage
})
// 特权 scheme 必须在 app ready 之前注册（window 创建后只做 protocol.handle）。
const channelInboundRepository = new ChannelInboundRepository(agentDatabase)
const channelDeliveryRepository = new ChannelDeliveryRepository(agentDatabase)
const channelManagementRepository = new ChannelManagementRepository(agentDatabase)
const channelAdapterRegistry = new ChannelAdapterAcceptanceRegistry()
const channelAcceptance = new ChannelAcceptanceService(agentDatabase)
channelAcceptance.load(channelAdapterRegistry)
const telegramOffsetRepository = new TelegramOffsetRepository(agentDatabase)
const slackRuntimeRepository = new SlackRuntimeRepository(agentDatabase)
const larkRuntimeRepository = new LarkRuntimeRepository(agentDatabase)
const qqRuntimeRepository = new QqRuntimeRepository(agentDatabase)
const discordRuntimeRepository = new DiscordRuntimeRepository(agentDatabase)
const wechatEnrollmentRepository = new WechatEnrollmentRepository(agentDatabase)
const wechatRuntimeRepository = new WechatRuntimeRepository(agentDatabase)
const jobRunStore = createJobRunSqliteStore(join(userDataPath, 'platform', 'jobs.sqlite'))
const channelCredentialVault = createElectronChannelCredentialVault({
  directory: join(userDataPath, 'platform', 'channel-secrets'),
  safeStorage
})
const channelManagementService = new ChannelManagementService({
  repository: channelManagementRepository,
  vault: channelCredentialVault,
  cipher: channelCredentialVault.payloadCipher,
  registry: channelAdapterRegistry,
  acceptance: channelAcceptance,
  handoff: new ChannelSecureHandoff(),
  // 用户点「启用」时现场自检：握手 + 一次接收往返（够证明 token、网络与代理都通），
  // 通过才在这条通道上启用；平台的七项真机验收照旧决定「对外是否声明支持」。
  // 实现在 `telegramChannelSmoke`：它有独立用例，免得「长轮询套短超时」这种必失败写法再躲进来。
  smoke: createChannelSmokeRouter({
    telegram: createTelegramChannelSmoke({
      credentialMetadata: (id) => channelManagementRepository.credentialMetadata(id),
      readSecret: (ref) => channelCredentialVault.get(ref),
      getPlatformFetch,
      // 失败时把「实际生效的代理」记进审计：这是唯一能把「代理没生效」与「代理连不上」分开的事实。
      describeProxy: describeActiveProxy,
      fetchKind: 'net'
    }),
    // Slack 两把凭据各证一件事：auth.test 证 Bot Token，apps.connections.open 证 App Token 与 Socket Mode。
    slack: createSlackChannelSmoke({
      credentialMetadata: (id) => channelManagementRepository.credentialMetadata(id),
      readSecret: (ref) => channelCredentialVault.get(ref),
      getPlatformFetch,
      describeProxy: describeActiveProxy,
      fetchKind: 'net'
    }),
    // Discord 一次 `/users/@me` 同时证明凭据活着、出网通、bot 存在。
    discord: createDiscordChannelSmoke({
      credentialMetadata: (id) => channelManagementRepository.credentialMetadata(id),
      readSecret: (ref) => channelCredentialVault.get(ref),
      getPlatformFetch,
      describeProxy: describeActiveProxy,
      fetchKind: 'net',
      // 浏览器 UA 打 Discord 会被边缘挡成 403（用户现场就是这一条）；自检与运行时用同一个产品 UA。
      userAgent: discordUserAgent(app.getVersion())
    }),
    // QQ 两步：换 access token（证凭据活）+ 取网关地址（证 token 能用、出网通）。
    qq: createQqChannelSmoke({
      credentialMetadata: (id) => channelManagementRepository.credentialMetadata(id),
      readSecret: (ref) => channelCredentialVault.get(ref),
      getPlatformFetch,
      describeProxy: describeActiveProxy,
      fetchKind: 'net'
    }),
    // 飞书两步：鉴权 + 长连接。代理只从应用网络设置解析，解析不出来就判失败、不建连接。
    feishu: createLarkChannelSmoke({
      credentialMetadata: (id) => channelManagementRepository.credentialMetadata(id),
      readSecret: (ref) => channelCredentialVault.get(ref),
      getPlatformFetch,
      resolveProxy: resolveActiveProxy,
      describeProxy: describeActiveProxy,
      fetchKind: 'net'
    })
  }),
  resume: {
    /**
     * 恢复失败的原因要落在**读者能看见的那张表**（运行日志面板）里。
     * 只镜像闭集内的码：闭集外的码没有对应文案，写进去只会让面板多一行看不懂的东西，
     * 它们仍留在 `channel_management_audits`（排查用）。
     */
    recordRuntimeFailure: (channelId, code) => {
      if (isChannelRuntimeFailureMirrorCode(code)) mirrorRuntimeFailure(agentDatabase, channelId, null, code, new Date())
    },
    /**
     * 晚重试的「代理回来了」判据。URL 只决定 PAC/绕过规则，`system` 与 `custom` 两种代理模式下
     * 代理是否生效都是会话级事实，所以拿一个稳定目标问一次就够。
     */
    proxyProbe: () => describeActiveProxy('https://api.telegram.org')
  }
})
const agentStore = createAgentSqliteStoreWithOptions(
  agentDatabase,
  taskAutomationSmokeProfile.enabled
    ? createTaskAutomationSmokeSeed('2026-07-17T00:00:00.000Z')
    : workspaceTestFixtures.enabled
      /* PLAT-33：只在 seam 命中时换上受控 agent/session 种子（受控流源桩需要归属）。 */
      ? createWorkspaceTestFixtureAgentSeed('2026-10-06T00:00:00.000Z')
      : createDefaultAgentPersistentState(),
  {
    legacyStateLoader: () => legacyAgentStorage.read()
  }
)

const inUseModelPatrol = createInUseModelPatrolRuntime({
    listProviders: async () => (await providerStore.getState()).providers,
    loadAgentModelIds: async () => {
      const state = await agentStore.getState()
      return state.agents.flatMap((agent) =>
        [agent.model, agent.planModel, agent.smallModel].filter(
          (id): id is string => typeof id === 'string' && id.length > 0
        )
      )
    },
    configuredDefaultModelIds: async () =>
      Object.values((await settingsStore.get()).modelDefaults).filter(
        (value) => typeof value === 'string' && value.trim().length > 0
      ),
    testConnection: async (providerId, modelId) => {
      const provider = await providerStore.resolveRuntimeProvider(providerId)
      if (!provider) return null
      return testModelProviderConnection(provider, { modelId, fetch: getPlatformFetch() })
    }
})
const agentServices = createAgentPlatformServices(agentStore, {
  taskAutomation: {
    getPolicyPreset: async () => (await settingsStore.get()).agent.taskAutomation.policyPreset,
    setPolicyPreset: async (policyPreset) => {
      await settingsStore.update({
        agent: {
          taskAutomation: { policyPreset }
        }
      })
    },
    hasEnabledDeliveryTarget: (channelId, agentId) => channelDeliveryRepository.hasEnabledTarget(channelId, agentId),
    // 任务排期与「下次运行」都跟设置时区走；改时区当场生效，不等重启。
    timeZone: () => shellTimeZone.get()
  },
  queries: {
    agents: {
      get: agentRepositories.agents.get,
      list: agentRepositories.agents.list
    },
    workspaces: {
      list: agentRepositories.workspaces.list,
      getById: agentRepositories.workspaces.getById,
      findByPath: agentRepositories.workspaces.findByPath
    },
    sessions: agentRepositories.sessions,
    messages: {
      listByCursor: agentRepositories.messages.listByCursor
    },
    tasks: {
      get: agentRepositories.tasks.get,
      list: agentRepositories.tasks.list,
      listPage: agentRepositories.tasks.listPage,
      listLogs: agentRepositories.taskRunLogs.list,
      upsertLog: agentRepositories.taskRunLogs.upsert
    },
    taskRunLogs: {
      get: agentRepositories.taskRunLogs.get,
      getOwnerForTask: agentRepositories.taskRunLogs.getOwnerForTask
    },
    channelDeliveryAttempts: {
      listTaskAttempts: channelDeliveryRepository.listTaskAttempts.bind(channelDeliveryRepository)
    },
    channelDeliveryTargets: {
      hasEnabledTarget: channelDeliveryRepository.hasEnabledTarget.bind(channelDeliveryRepository)
    },
    // 过程事件账本只读面：注入的是函数本身，服务那边不知道库是 SQLite。
    sessionEvents: {
      listByEpoch: (input) => listAgentSessionEventsByEpoch(agentDatabase, input),
      listBySeqRange: (input) => listAgentSessionEventsBySeqRange(agentDatabase, input),
      listEpochs: (input) => listAgentSessionEventEpochs(agentDatabase, input),
      ledgerSince: () => readAgentSessionEventLedgerSince(agentDatabase)
    },
    taskMutationAudits: {
      listByTask: agentRepositories.taskMutationAudits.listByTask,
      listByAgent: agentRepositories.taskMutationAudits.listByAgent
    },
    channels: {
      list: agentRepositories.channels.list,
      findBySessionId: agentRepositories.channels.findBySessionId,
      listByTaskId: (taskId: string) => {
        const channelIds = new Set(
          agentRepositories.channelTaskSubscriptions.listByTaskId(taskId).map((item) => item.channelId)
        )
        return agentRepositories.channels.listAll().filter((channel) => channelIds.has(channel.id))
      },
      listTaskIdsByChannelId: (channelId: string) =>
        agentRepositories.channelTaskSubscriptions.listByChannelId(channelId).map((item) => item.taskId),
      upsert: agentRepositories.channels.upsert,
      delete: agentRepositories.channels.delete,
      replaceSubscriptionsForTask: agentRepositories.channelTaskSubscriptions.replaceForTask
    }
  }
})

  return {
    legacyAgentStorage,
    agentDatabase,
    assistantDatabase,
    agentRepositories,
    assistantRepositories,
    generatedImagesDirectory,
    generatedImageStorage,
    channelPosterOutbox,
    assistantImageMessages,
    channelInboundRepository,
    channelDeliveryRepository,
    channelManagementRepository,
    channelAdapterRegistry,
    channelAcceptance,
    telegramOffsetRepository,
    slackRuntimeRepository,
    larkRuntimeRepository,
    qqRuntimeRepository,
    discordRuntimeRepository,
    wechatEnrollmentRepository,
    wechatRuntimeRepository,
    jobRunStore,
    channelCredentialVault,
    channelManagementService,
    agentStore,
    inUseModelPatrol,
    agentServices,
  }
}
