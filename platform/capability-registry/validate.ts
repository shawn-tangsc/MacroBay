import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

import type {
  CapabilityAgentDeclaration, CapabilityManifest, CapabilityModuleRef
} from './types'
import { EXCLUDED_CAPABILITY_DIRECTORIES, type DiscoveredCapability } from './scan'

export class CapabilityRegistryValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CapabilityRegistryValidationError'
  }
}

export interface CapabilityValidationOptions {
  workspaceRoot: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function localizedTextProblem(value: unknown, label: string): string | undefined {
  if (!isRecord(value)) return `${label} 必须是 { 'zh-CN', 'en-US' } 对象`
  if (!nonEmptyString(value['zh-CN'])) return `${label} 缺少 zh-CN 文案`
  if (!nonEmptyString(value['en-US'])) return `${label} 缺少 en-US 文案`
  return undefined
}

function modulePathOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (isRecord(value) && typeof value.module === 'string') return value.module
  return undefined
}

function moduleExportProblem(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') {
    if (!value.startsWith('./') || value.includes('..')) return `${label} 必须是包内相对路径（./...）`
    return undefined
  }
  if (isRecord(value)) {
    if (!nonEmptyString(value.module) || !value.module.startsWith('./') || value.module.includes('..')) {
      return `${label}.module 必须是包内相对路径（./...）`
    }
    if (!nonEmptyString(value.export)) return `${label}.export 不能为空`
    return undefined
  }
  return `${label} 必须是路径字符串或 { module, export }`
}

function fileExists(basePath: string): boolean {
  try {
    if (existsSync(basePath) && statSync(basePath).isFile()) return true
  } catch { /* fall through to extension candidates */ }
  for (const suffix of ['.ts', '.tsx', '.js', '.json']) {
    if (existsSync(`${basePath}${suffix}`)) return true
  }
  for (const index of ['index.ts', 'index.tsx']) {
    if (existsSync(resolve(basePath, index))) return true
  }
  return false
}

function moduleFileProblem(packageDir: string, value: unknown, label: string): string | undefined {
  const pathProblem = moduleExportProblem(value, label)
  if (pathProblem !== undefined) return pathProblem
  const modulePath = modulePathOf(value)
  if (modulePath === undefined) return undefined
  return fileExists(resolve(packageDir, modulePath))
    ? undefined
    : `${label} 指向的文件不存在：${modulePath}`
}

/** G7 的纯图函数：返回每个环的完整路径（末尾回到起点）。 */
export function findCapabilityDependencyCycles(
  edges: ReadonlyMap<string, readonly string[]>
): readonly (readonly string[])[] {
  const cycles: string[][] = []
  const state = new Map<string, 0 | 1 | 2>()
  const stack: string[] = []
  const visit = (node: string): void => {
    state.set(node, 1)
    stack.push(node)
    for (const next of [...(edges.get(node) ?? [])].sort()) {
      if (!edges.has(next)) continue
      const nextState = state.get(next) ?? 0
      if (nextState === 1) {
        const start = stack.indexOf(next)
        cycles.push([...stack.slice(start), next])
      } else if (nextState === 0) {
        visit(next)
      }
    }
    stack.pop()
    state.set(node, 2)
  }
  for (const node of [...edges.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) visit(node)
  }
  return cycles
}

/**
 * 校验全部已发现的能力包声明（G7 / G8 共用的数据校验）。
 *
 * 依赖目标允许是「已发现的能力包」，或一个已存在的 `capabilities/<id>` 目录（迁移中尚未补
 * manifest 的包，如今天的 macro-research / intelligence）——目录不存在、或指向被排除目录即红。
 * 环检测只对有 manifest 的包建边（无 manifest 的目录没有出边）。
 */
export function validateCapabilityManifests(
  discovered: readonly DiscoveredCapability[],
  options: CapabilityValidationOptions
): void {
  const errors: string[] = []
  const add = (message: string): void => { errors.push(message) }
  const workspaceRoot = options.workspaceRoot
  const discoveredIds = new Set(discovered.map((entry) => entry.capabilityId))
  const seenCapabilityIds = new Set<string>()
  const seenAgentIds = new Map<string, string>()
  const seenSourceIds = new Map<string, string>()
  const seenSourceEndpoints = new Map<string, string>()
  const seenConfiguredSources = new Map<string, string>()
  const seenJobIds = new Map<string, string>()
  const entrypoints = new Map<string, { capabilityId: string; access: 'public' | 'internal' }>()
  const agentTools: Array<{ capabilityId: string; label: string; agent: CapabilityAgentDeclaration }> = []

  for (const entry of discovered) {
    const { capabilityId, directory, manifest } = entry
    const label = `capability "${capabilityId}"`
    if (seenCapabilityIds.has(capabilityId)) add(`${label}: duplicate capability id`)
    seenCapabilityIds.add(capabilityId)

    if (manifest.id !== capabilityId) {
      add(`${label}: manifest id "${String(manifest.id)}" 与目录名不一致`)
    }
    if (!Number.isSafeInteger(manifest.version) || manifest.version < 1) {
      add(`${label}: version 必须是 >=1 的整数`)
    }
    const nameProblem = localizedTextProblem(manifest.name, `${label} name`)
    if (nameProblem !== undefined) add(`${label}: ${nameProblem}`)
    if (manifest.summary !== undefined) {
      const summaryProblem = localizedTextProblem(manifest.summary, `${label} summary`)
      if (summaryProblem !== undefined) add(`${label}: ${summaryProblem}`)
    }

    const deps = manifest.dependsOn ?? []
    if (!Array.isArray(deps)) {
      add(`${label}: dependsOn 必须是能力 id 数组`)
    } else {
      const seenDeps = new Set<string>()
      for (const dep of deps) {
        if (!nonEmptyString(dep)) { add(`${label}: dependsOn 含空 id`); continue }
        if (dep === capabilityId) { add(`${label}: 不能依赖自己`); continue }
        if (seenDeps.has(dep)) { add(`${label}: dependsOn 重复登记 "${dep}"`); continue }
        seenDeps.add(dep)
        if (EXCLUDED_CAPABILITY_DIRECTORIES.has(dep)) {
          add(`${label}: dependsOn 指向被排除目录 "${dep}"`)
          continue
        }
        if (discoveredIds.has(dep)) continue
        const depDir = resolve(workspaceRoot, 'capabilities', dep)
        if (!existsSync(depDir) || !statSync(depDir).isDirectory()) {
          add(`${label}: dependsOn 指向不存在的依赖 "${dep}"`)
        }
      }
    }

    if (!Array.isArray(manifest.agents)) {
      add(`${label}: agents 必须是数组`)
    } else {
      const leads = manifest.agents.filter((agent) => agent.role === 'lead')
      if (leads.length !== 1) {
        add(`${label}: agents 必须恰好有一个 lead（实际 ${leads.length} 个）`)
      }
      const leadId = leads.length === 1 ? leads[0]!.id : undefined
      const localAgentIds = new Set<string>()
      for (const agent of manifest.agents) {
        if (!nonEmptyString(agent.id)) { add(`${label}: agent 缺少 id`); continue }
        if (localAgentIds.has(agent.id)) add(`${label}: agent id 重复 "${agent.id}"`)
        localAgentIds.add(agent.id)
        const previous = seenAgentIds.get(agent.id)
        if (previous !== undefined) add(`agent id "${agent.id}" 同时出现在 "${previous}" 与 "${capabilityId}"`)
        else seenAgentIds.set(agent.id, capabilityId)
        if (agent.role !== 'lead' && agent.role !== 'deputy') {
          add(`${label}: agent "${agent.id}" role 非法 "${String(agent.role)}"`)
        }
        if (agent.role === 'deputy') {
          if (!nonEmptyString(agent.owner)) add(`${label}: deputy "${agent.id}" 缺少 owner`)
          else if (leadId !== undefined && agent.owner !== leadId) {
            add(`${label}: deputy "${agent.id}" 的 owner "${agent.owner}" 不是本包 lead "${leadId}"`)
          }
        }
        for (const field of ['title', 'roleTitle', 'summary'] as const) {
          const value = agent[field]
          if (value !== undefined) {
            const problem = localizedTextProblem(value, `${label} agent "${agent.id}" ${field}`)
            if (problem !== undefined) add(problem)
          }
        }
        if (agent.color !== undefined && !nonEmptyString(agent.color)) {
          add(`${label}: agent "${agent.id}" color 不能为空`)
        }
        if (agent.order !== undefined && (typeof agent.order !== 'number' || !Number.isFinite(agent.order))) {
          add(`${label}: agent "${agent.id}" order 必须是有限数字`)
        }
        if (agent.persona !== undefined) {
          const problem = moduleFileProblem(directory, agent.persona, `${label} agent "${agent.id}" persona`)
          if (problem !== undefined) add(problem)
        }
        if (agent.avatar !== undefined) {
          if (!nonEmptyString(agent.avatar) || !agent.avatar.startsWith('assets/') || agent.avatar.includes('..')) {
            add(`${label}: agent "${agent.id}" avatar 必须是 assets/ 下的相对路径`)
          } else if (!fileExists(resolve(workspaceRoot, agent.avatar))) {
            add(`${label}: agent "${agent.id}" avatar 指向的文件不存在：${agent.avatar}`)
          }
        }
        if (agent.skills !== undefined) {
          if (!Array.isArray(agent.skills)) add(`${label}: agent "${agent.id}" skills 必须是数组`)
          else for (const skill of agent.skills) {
            if (!nonEmptyString(skill)) { add(`${label}: agent "${agent.id}" skills 含空 id`); continue }
            const packageSkill = resolve(directory, 'skills', skill, 'SKILL.md')
            const sharedSkill = resolve(workspaceRoot, 'capabilities/shared-skills', skill, 'SKILL.md')
            if (!existsSync(packageSkill) && !existsSync(sharedSkill)) {
              add(`${label}: agent "${agent.id}" 引用不存在的技能 "${skill}"`)
            }
          }
        }
      }
    }

    const entryLists: Array<{ items: unknown; label: string; defaultAccess: 'public' | 'internal' }> = [
      { items: manifest.entrypoints, label: 'entrypoints', defaultAccess: 'public' },
      { items: manifest.internalTools, label: 'internalTools', defaultAccess: 'internal' }
    ]
    for (const { items, label: listLabel, defaultAccess } of entryLists) {
      if (items === undefined) continue
      if (!Array.isArray(items)) { add(`${label}: ${listLabel} 必须是数组`); continue }
      const localIds = new Set<string>()
      for (const item of items) {
        if (!isRecord(item) || !nonEmptyString(item.id)) { add(`${label}: ${listLabel} 含缺少 id 的条目`); continue }
        if (localIds.has(item.id)) add(`${label}: ${listLabel} id 重复 "${item.id}"`)
        localIds.add(item.id)
        const access = item.access === undefined && listLabel === 'internalTools' ? 'internal' : item.access
        if (access !== 'public' && access !== 'internal') {
          add(`${label}: ${listLabel} "${item.id}" access 必须是 public/internal`)
          continue
        }
        if (listLabel === 'internalTools' && access !== 'internal') {
          add(`${label}: internalTools "${item.id}" 的 access 必须是 internal`)
        }
        if (entrypoints.has(item.id)) {
          add(`entrypoint id "${item.id}" 重复（${entrypoints.get(item.id)!.capabilityId} 与 ${capabilityId}）`)
        } else {
          entrypoints.set(item.id, { capabilityId, access: access as 'public' | 'internal' })
        }
        if (item.handler !== undefined) {
          const problem = moduleFileProblem(directory, item.handler, `${label} ${listLabel} "${item.id}" handler`)
          if (problem !== undefined) add(problem)
        }
        if (item.contract !== undefined) {
          if (!isRecord(item.contract) || !nonEmptyString(item.contract.input) || !nonEmptyString(item.contract.output)) {
            add(`${label}: ${listLabel} "${item.id}" contract 必须含 input/output`)
          }
        }
      }
    }

    const cardIds = new Set<string>()
    if (manifest.cards !== undefined) {
      if (!Array.isArray(manifest.cards)) add(`${label}: cards 必须是数组`)
      else for (const card of manifest.cards) {
        if (!isRecord(card) || !nonEmptyString(card.id)) { add(`${label}: cards 含缺少 id 的条目`); continue }
        if (cardIds.has(card.id)) add(`${label}: cards/surfaces id 重复 "${card.id}"`)
        cardIds.add(card.id)
        for (const field of ['component', 'detail'] as const) {
          if (card[field] === undefined) continue
          const problem = moduleFileProblem(directory, card[field], `${label} card "${card.id}" ${field}`)
          if (problem !== undefined) add(problem)
        }
      }
    }
    if (manifest.surfaces !== undefined) {
      if (!Array.isArray(manifest.surfaces)) add(`${label}: surfaces 必须是数组`)
      else for (const surface of manifest.surfaces) {
        if (!isRecord(surface) || !nonEmptyString(surface.id)) { add(`${label}: surfaces 含缺少 id 的条目`); continue }
        if (cardIds.has(surface.id)) add(`${label}: cards/surfaces id 重复 "${surface.id}"`)
        cardIds.add(surface.id)
        if (surface.kind !== 'drawer' && surface.kind !== 'panel') {
          add(`${label}: surface "${surface.id}" kind 必须是 drawer/panel`)
        }
        if (surface.title !== undefined) {
          const titleProblem = localizedTextProblem(surface.title, `${label} surface "${surface.id}" title`)
          if (titleProblem !== undefined) add(titleProblem)
        }
        if (surface.component !== undefined) {
          const problem = moduleFileProblem(directory, surface.component, `${label} surface "${surface.id}" component`)
          if (problem !== undefined) add(problem)
        }
      }
    }

    if (manifest.sources !== undefined) {
      if (!Array.isArray(manifest.sources)) add(`${label}: sources 必须是数组`)
      else for (const source of manifest.sources) {
        if (!isRecord(source) || !nonEmptyString(source.sourceId)) { add(`${label}: sources 含缺少 sourceId 的条目`); continue }
        const sourceId = source.sourceId
        const previous = seenSourceIds.get(sourceId)
        if (previous !== undefined) add(`source id "${sourceId}" 同时出现在 "${previous}" 与 "${capabilityId}"`)
        else seenSourceIds.set(sourceId, capabilityId)
        if (!nonEmptyString(source.providerId)) add(`${label}: source "${sourceId}" 缺少 providerId（站点 id）`)
        if (source.endpoint !== undefined && !nonEmptyString(source.endpoint)) {
          add(`${label}: source "${sourceId}" 的 endpoint 必须是非空字符串`)
        }
        if (nonEmptyString(source.providerId) && nonEmptyString(source.endpoint)) {
          const key = `${source.providerId}\u0000${source.endpoint}`
          const owner = seenSourceEndpoints.get(key)
          if (owner !== undefined) {
            add(`(provider, endpoint) 只有一个 owner：${source.providerId} ${source.endpoint} 同时出现在 "${owner}" 与 "${capabilityId}"`)
          } else seenSourceEndpoints.set(key, capabilityId)
        }
        if (source.catalog !== undefined && !isRecord(source.catalog)) add(`${label}: source "${sourceId}" 的 catalog 必须是对象`)
        if (!isRecord(source.provider)) add(`${label}: source "${sourceId}" 缺少 provider 段`)
        else {
          if (!nonEmptyString(source.provider.sourceId) || source.provider.sourceId !== sourceId) {
            add(`${label}: source "${sourceId}" 的 provider.sourceId 必须与 sourceId 一致`)
          }
          if (!nonEmptyString(source.provider.providerId) || source.provider.providerId !== source.providerId) {
            add(`${label}: source "${sourceId}" 的 provider.providerId 必须与 providerId 一致`)
          }
        }
        if (source.parser !== undefined) {
          const problem = moduleFileProblem(directory, source.parser, `${label} source "${sourceId}" parser`)
          if (problem !== undefined) add(problem)
        }
      }
    }

    if (manifest.analysis !== undefined) {
      if (!isRecord(manifest.analysis) || !isRecord(manifest.analysis.hooks)) {
        add(`${label}: analysis 必须是 { hooks: { module, export } }`)
      } else {
        const hooksRef = manifest.analysis.hooks
        if (!nonEmptyString(hooksRef.module) || !hooksRef.module.startsWith('./') || hooksRef.module.includes('..')) {
          add(`${label}: analysis.hooks.module 必须是包内相对路径（./...）`)
        }
        if (!nonEmptyString(hooksRef.export)) add(`${label}: analysis.hooks.export 不能为空`)
        const problem = moduleFileProblem(directory, hooksRef, `${label} analysis.hooks`)
        if (problem !== undefined) add(problem)
      }
      if (isRecord(manifest.analysis) && manifest.analysis.hooksSwitch !== undefined) {
        const switchRef = manifest.analysis.hooksSwitch
        if (!isRecord(switchRef)) {
          add(`${label}: analysis.hooksSwitch 必须是 { module, export }`)
        } else {
          if (!nonEmptyString(switchRef.module) || !switchRef.module.startsWith('./') || switchRef.module.includes('..')) {
            add(`${label}: analysis.hooksSwitch.module 必须是包内相对路径（./...）`)
          }
          if (!nonEmptyString(switchRef.export)) add(`${label}: analysis.hooksSwitch.export 不能为空`)
          const problem = moduleFileProblem(directory, switchRef, `${label} analysis.hooksSwitch`)
          if (problem !== undefined) add(problem)
        }
      }
    }

    if (manifest.settings !== undefined) {
      if (!Array.isArray(manifest.settings)) {
        add(`${label}: settings 必须是数组`)
      } else {
        const ownSourceIds = new Set<string>()
        if (Array.isArray(manifest.sources)) {
          for (const source of manifest.sources) {
            if (isRecord(source) && nonEmptyString(source.sourceId)) ownSourceIds.add(source.sourceId)
          }
        }
        const localSettingIds = new Set<string>()
        for (const setting of manifest.settings) {
          if (!isRecord(setting) || !nonEmptyString(setting.id)) {
            add(`${label}: settings 含缺少 id 的条目`)
            continue
          }
          const settingLabel = `${label} setting "${setting.id}"`
          if (localSettingIds.has(setting.id)) {
            add(`${label}: settings id 重复 "${setting.id}"`)
          } else {
            localSettingIds.add(setting.id)
          }

          if (setting.title !== undefined) {
            const titleProblem = localizedTextProblem(setting.title, `${settingLabel} title`)
            if (titleProblem !== undefined) add(titleProblem)
          }

          const component = setting.component
          if (
            typeof component !== 'string'
            || !component.startsWith('./settings/')
            || component.includes('..')
          ) {
            add(`${settingLabel}: component 必须是 ./settings/ 下的包内相对路径（./settings/...）`)
          } else if (!fileExists(resolve(directory, component))) {
            add(`${settingLabel}: component 指向的文件不存在：${component}`)
          }

          if (setting.sources !== undefined) {
            if (!Array.isArray(setting.sources) || setting.sources.length === 0) {
              add(`${settingLabel}: sources 必须是非空的源项 id 数组`)
            } else {
              const claimed = new Set<string>()
              for (const sourceId of setting.sources) {
                if (!nonEmptyString(sourceId)) {
                  add(`${settingLabel}: sources 含空 id`)
                  continue
                }
                if (claimed.has(sourceId)) {
                  add(`${settingLabel}: sources 重复声明 "${sourceId}"`)
                  continue
                }
                claimed.add(sourceId)
                if (!ownSourceIds.has(sourceId)) {
                  add(`${settingLabel}: sources 含不在本包 manifest.sources 里的源项 "${sourceId}"`)
                  continue
                }
                const owner = seenConfiguredSources.get(sourceId)
                if (owner !== undefined) {
                  add(`settings 源项 "${sourceId}" 只能被一个设置面声明：同时出现在 "${owner}" 与 "${capabilityId}/${setting.id}"`)
                } else {
                  seenConfiguredSources.set(sourceId, `${capabilityId}/${setting.id}`)
                }
              }
            }
          }
        }
      }
    }

    if (manifest.jobs !== undefined) {
      if (!Array.isArray(manifest.jobs)) add(`${label}: jobs 必须是数组`)
      else for (const job of manifest.jobs) {
        if (!isRecord(job) || !nonEmptyString(job.id)) { add(`${label}: jobs 含缺少 id 的条目`); continue }
        const previous = seenJobIds.get(job.id)
        if (previous !== undefined) add(`job id "${job.id}" 同时出现在 "${previous}" 与 "${capabilityId}"`)
        else seenJobIds.set(job.id, capabilityId)
        if (job.handler !== undefined) {
          const problem = moduleFileProblem(directory, job.handler, `${label} job "${job.id}" handler`)
          if (problem !== undefined) add(problem)
        }
      }
    }

    if (manifest.texts !== undefined) {
      if (!isRecord(manifest.texts) || !nonEmptyString(manifest.texts.module)) {
        add(`${label}: texts 必须含 module`)
      } else {
        const problem = moduleFileProblem(directory, manifest.texts.module, `${label} texts.module`)
        if (problem !== undefined) add(problem)
      }
    }

    for (const agent of Array.isArray(manifest.agents) ? manifest.agents : []) {
      if (agent.tools !== undefined) agentTools.push({ capabilityId, label, agent })
    }
  }

  // tools 校验放在全部入口收集完之后：工具可以跨包引用 `public` 入口，不能引用 `internal`。
  for (const { capabilityId, label, agent } of agentTools) {
    const tools = agent.tools
    if (!Array.isArray(tools)) { add(`${label}: agent "${agent.id}" tools 必须是数组`); continue }
    const seenTools = new Set<string>()
    for (const tool of tools) {
      if (!nonEmptyString(tool)) { add(`${label}: agent "${agent.id}" tools 含空 id`); continue }
      if (seenTools.has(tool)) {
        add(`${label}: agent "${agent.id}" tools 含重复入口 "${tool}"`)
        continue
      }
      seenTools.add(tool)
      const target = entrypoints.get(tool)
      if (target === undefined) {
        add(`${label}: agent "${agent.id}" 引用了不存在的入口 "${tool}"`)
        continue
      }
      if (target.capabilityId !== capabilityId && target.access !== 'public') {
        add(`${label}: agent "${agent.id}" 引用了别包的 internal 入口 "${tool}"`)
      }
    }
  }

  // G7：依赖图无环（只对有 manifest 的包建边；无 manifest 的迁移目录没有出边）。
  const edges = new Map<string, readonly string[]>()
  for (const entry of discovered) {
    const deps = Array.isArray(entry.manifest.dependsOn) ? entry.manifest.dependsOn : []
    edges.set(entry.capabilityId, deps.filter((dep) => dep !== entry.capabilityId && discoveredIds.has(dep)))
  }
  for (const cycle of findCapabilityDependencyCycles(edges)) {
    add(`capability dependency cycle: ${cycle.join(' -> ')}`)
  }

  if (errors.length > 0) throw new CapabilityRegistryValidationError(errors.join('\n'))
}
