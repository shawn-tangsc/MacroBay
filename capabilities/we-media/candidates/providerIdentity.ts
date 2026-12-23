import { capabilityAgentRoles } from '@capabilities/generated/capabilityAgentRoles'

import type { CandidateProviderKind } from '../contracts/candidate'

export type ResolvedCandidateProvider = Readonly<{
  declared: string
  providerId: string
  providerLabel: string
  resolved: boolean
}>

function roleOf(declared: string): { agentId: string; title: string } | undefined {
  const role = capabilityAgentRoles.find((entry) =>
    entry.agentId === declared || entry.title === declared || entry.zh === declared || entry.en === declared)
  return role === undefined ? undefined : { agentId: role.agentId, title: role.title }
}

/**
 * 提交方声明值解析（§三·五）：`submittedBy` 是调用方声明、平台不验证身份；
 * 能按名册（agentId / 显示名 / 干支名 / 英文短名）解析就用名册显示名，解析不到就原样记声明值
 * （`submittedByLabel ?? submittedBy`），绝不把内部工具名伪装成已验证身份。
 * 按钮自动投料是 user 类型，直接用本地化标签。
 */
export function resolveCandidateProvider(input: Readonly<{
  providerKind: CandidateProviderKind
  submittedBy?: string
  submittedByLabel?: string
  fallbackContextAgentId?: string
}>): ResolvedCandidateProvider {
  const declared = input.submittedBy ?? input.fallbackContextAgentId ?? (input.providerKind === 'user' ? 'user' : 'agent')
  if (input.providerKind === 'user') {
    return Object.freeze({
      declared, providerId: declared, providerLabel: input.submittedByLabel ?? declared, resolved: true
    })
  }
  const role = roleOf(declared)
  if (role !== undefined) {
    return Object.freeze({ declared, providerId: declared, providerLabel: role.title, resolved: true })
  }
  return Object.freeze({
    declared, providerId: declared, providerLabel: input.submittedByLabel ?? declared, resolved: false
  })
}

/** 声明值解析不到名册的审计日志（结构化事件；不假装验明正身）。 */
export function logUnresolvedCandidateProvider(input: Readonly<{
  declared: string
  submittedByLabel?: string
  candidateId?: string
}>): void {
  console.warn('post-candidate-provider-unresolved', {
    submittedBy: input.declared,
    submittedByLabel: input.submittedByLabel ?? null,
    ...(input.candidateId === undefined ? {} : { candidateId: input.candidateId })
  })
}
