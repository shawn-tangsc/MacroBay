/**
 * 通用层殿的装配机制：平台只认端口，具体能力内容由产品装配传入。
 *
 * 这里只做三件机械事：
 *  - 把一套能力内容装进平台已有的扩展点（详情投影、写点扩展、读口/名册/文案/结论端口）；
 *  - 缺省端口按平台自己的生成名册补齐（surfaces / roster），不再由产品逐个注册；
 *  - 读口从 store 适配，平台 IPC handler 只转发。
 *
 * 本文件不 import 任何能力或产品实现；能力和产品各自的函数由调用方作为参数交给
 * `installAgentHallAssembly`。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { AgentHallCopyLanguage, AgentHallCopyParams, AgentHallCopyPort } from '../contracts/copy'
import { currentAgentHallCopyPort, registerAgentHallCopyPort } from '../contracts/copy'
import { capabilityRegistryAgentRoster } from '../contracts/capabilityRoster'
import { registerCapabilitySurfacesPort } from '../contracts/capabilitySurfaces'
import {
  registerWorkLogDetailProjection,
  type WorkLogAnalysisBody,
  type WorkLogDetailPointer
} from '../contracts/detailProjection'
import { currentAgentHallReadPorts, registerAgentHallReadPorts } from '../contracts/readPorts'
import { currentAgentRoster, registerAgentRoster } from '../contracts/rosterRegistry'
import { currentHallSurfacesPort } from '../contracts/surfaces'
import { currentHallRecordVerdictPort, registerHallRecordVerdictPort, type HallRecordVerdictPort } from '../contracts/verdict'
import {
  registerWorkLogActorResolver,
  type WorkLogActorResolverPort
} from '../contracts/workLogActorResolution'
import {
  registerWorkLogRunContentProviders,
  type WorkLogRunContentProvider
} from '../contracts/workLogRunContent'
import {
  registerWorkLogStoreExtension,
  type WorkLogDetailResolvers,
  type WorkLogStoreExtension,
  type WorkLogStorePort
} from '../contracts/workLogStoreExtension'
import {
  registerWorkLogWritePointExtension,
  type WorkLogWritePointExtension
} from '../contracts/workLogWritePointExtension'
import { currentWorkLogActivity } from '../read/workLogActivity'
import { configureHallStreamTextResolvers, type HallStreamTextResolver } from '../runtime/workLogStreamLine'
import { registerAgentTurnForRoles, type AgentTurnRoleKeyRow } from '../ai/agentTurnRegistration'

export type AgentHallDetailProjectionInput = Readonly<{
  rowDetailOf: (database: DatabaseSync, row: WorkLogDetailPointer) => Readonly<Record<string, unknown>> | undefined
  interpretationBodyOf: (database: DatabaseSync, detailRef: Readonly<Record<string, unknown>>) => string | undefined
  sessionSlotDelayed?: (input: Readonly<{ session: unknown; queuedAt: string; timeZone: string }>) => boolean | undefined
  bodyRetentionDays: number
}>

export type AgentHallAssemblyInput = Readonly<{
  detail: AgentHallDetailProjectionInput
  decorateDetail: NonNullable<WorkLogStoreExtension['decorateDetail']>
  runContentProviders: readonly WorkLogRunContentProvider[]
  writePointExtension: WorkLogWritePointExtension
  /** 产品文案解析器；`registerAgentHallCopyPort` 由平台按它构建（空串/等于键回 null）。 */
  copyResolver: (language: AgentHallCopyLanguage, key: string, params?: AgentHallCopyParams) => string
  /** 结论/冲突端口工厂（拿到 store 后按需构造）；不传则不注册。 */
  verdictPortOf?: (store: WorkLogStorePort) => HallRecordVerdictPort
  actorResolver?: WorkLogActorResolverPort
  agentTurnRoles?: readonly AgentTurnRoleKeyRow[]
  streamTextResolvers?: Readonly<{
    productOrSentiment: HallStreamTextResolver
    product: HallStreamTextResolver
  }>
}>

function createDetailProjectionConfigurator(input: AgentHallDetailProjectionInput): (database: DatabaseSync) => WorkLogDetailResolvers {
  return (database) => {
    let interpretationBodyResolver:
      | ((detailRef: Readonly<Record<string, unknown>>) => string | undefined)
      | undefined
    let analysisBodyResolver:
      | ((detailRef: Readonly<Record<string, unknown>>) => WorkLogAnalysisBody | undefined)
      | undefined
    const publish = (): void => {
      registerWorkLogDetailProjection(Object.freeze({
        rowDetail: (row) => {
          const detail = input.rowDetailOf(database, row)
          return detail === undefined ? undefined : Object.freeze(detail)
        },
        ...(analysisBodyResolver === undefined ? {} : { analysisBody: analysisBodyResolver }),
        interpretationBody: (detailRef) => {
          if (interpretationBodyResolver !== undefined) return interpretationBodyResolver(detailRef)
          return input.interpretationBodyOf(database, detailRef)
        },
        ...(input.sessionSlotDelayed === undefined ? {} : { sessionSlotDelayed: input.sessionSlotDelayed }),
        bodyRetentionDays: input.bodyRetentionDays
      }))
    }
    publish()
    return Object.freeze({
      setAnalysisBodyReader: (resolver) => {
        analysisBodyResolver = resolver
        publish()
      },
      setInterpretationBodyReader: (resolver) => {
        interpretationBodyResolver = resolver
        publish()
      }
    })
  }
}

export function installAgentHallAssembly(input: AgentHallAssemblyInput): void {
  if (input.streamTextResolvers !== undefined) {
    configureHallStreamTextResolvers(input.streamTextResolvers)
  }
  if (input.actorResolver !== undefined) registerWorkLogActorResolver(input.actorResolver)
  if (input.agentTurnRoles !== undefined) registerAgentTurnForRoles(input.agentTurnRoles)

  const ensurePorts = (store: WorkLogStorePort): void => {
    registerWorkLogRunContentProviders(input.runContentProviders)
    if (currentHallSurfacesPort() === undefined) registerCapabilitySurfacesPort()
    if (currentAgentRoster() === undefined) registerAgentRoster(capabilityRegistryAgentRoster)
    if (currentAgentHallCopyPort() === undefined) {
      registerAgentHallCopyPort({
        resolve: (language, key, params) => {
          const text = input.copyResolver(language, key, params)
          return text === '' || text === key ? null : text
        }
      })
    }
    if (currentHallRecordVerdictPort() === undefined && input.verdictPortOf !== undefined) {
      registerHallRecordVerdictPort(input.verdictPortOf(store))
    }
    if (currentAgentHallReadPorts() !== undefined) return
    registerAgentHallReadPorts({
      list: (query) => store.list(query as never),
      detail: (workKey) => store.detail(workKey),
      statusSummary: (statusInput) => store.statusSummary(statusInput),
      completeness: (completenessInput) => store.completeness(completenessInput),
      activity: () => currentWorkLogActivity()?.snapshot()
    })
  }

  registerWorkLogStoreExtension({
    configureDetail: createDetailProjectionConfigurator(input.detail),
    decorateDetail: input.decorateDetail,
    ensurePorts
  })
  registerWorkLogWritePointExtension(input.writePointExtension)
}
