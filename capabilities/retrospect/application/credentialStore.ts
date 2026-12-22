/**
 * 连接凭据存储（技术设计 §3.3）：全部只进 `platform/secrets` 的能力命名空间；
 * 字段为 `exchange-<connectionId>-<fieldId>`；状态只给是否已填 + 固定掩码；
 * 明文只在单字段显式 `reveal` 时由服务返回，绝不落日志/磁盘/错误消息。
 */
import { createHash } from 'node:crypto'

import type { SecretVault } from '@platform/secrets/secretVaultTypes'

import type { ExchangeDefinition } from '../contracts/exchangeDefinition'
import { RETROSPECT_CREDENTIAL_OWNER, type CredentialOwnerRef } from './connectionStore'

export const CREDENTIAL_MASK = '••••••••'

export function credentialRef(connectionId: string, fieldId: string): string {
  return `exchange-${connectionId}-${fieldId}`
}

export type CredentialFieldSummary = Readonly<{
  filled: boolean
  preview: string | null
}>

export type CredentialSaveResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; errorCode: 'missing-field' | 'secret-vault-unavailable'; missingFields?: readonly string[] }>

export type CredentialReadResult =
  | Readonly<{ ok: true; fields: Readonly<Record<string, string>> }>
  | Readonly<{ ok: false; errorCode: 'missing-field' | 'secret-vault-unavailable'; missingFields?: readonly string[] }>

export type CredentialRevealResult =
  | Readonly<{ ok: true; value: string }>
  | Readonly<{ ok: false; errorCode: 'missing-field' | 'secret-vault-unavailable' }>

export type CredentialStore = Readonly<{
  isVaultAvailable: () => Promise<boolean>
  describeFields: (connectionId: string, definition: ExchangeDefinition) => Promise<Readonly<Record<string, CredentialFieldSummary>>>
  readFields: (connectionId: string, definition: ExchangeDefinition) => Promise<CredentialReadResult>
  saveFields: (connectionId: string, definition: ExchangeDefinition, fields: Readonly<Record<string, string>>) => Promise<CredentialSaveResult>
  clearFields: (connectionId: string, definition: ExchangeDefinition) => Promise<Readonly<{ ok: true } | { ok: false; errorCode: 'secret-vault-unavailable' }>>
  revealField: (connectionId: string, definition: ExchangeDefinition, fieldId: string) => Promise<CredentialRevealResult>
}>

function missingRequired(definition: ExchangeDefinition, fields: Readonly<Record<string, string>>): readonly string[] {
  return definition.credentialFields
    .filter((field) => field.required && (typeof fields[field.id] !== 'string' || fields[field.id]!.trim() === ''))
    .map((field) => field.id)
}

/** 仅用于内存比对「测试时的字段是否与保存时一致」；不落盘、不进日志。 */
export function credentialsFingerprint(definition: ExchangeDefinition, fields: Readonly<Record<string, string>>): string {
  const ordered = definition.credentialFields
    .map((field) => [field.id, fields[field.id] ?? ''] as const)
    .sort(([left], [right]) => left.localeCompare(right))
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex')
}

export function createCredentialStore(vault: SecretVault | undefined): CredentialStore {
  const owner: CredentialOwnerRef = RETROSPECT_CREDENTIAL_OWNER

  return {
    async isVaultAvailable() {
      if (vault === undefined) return false
      try {
        await vault.exists('retrospect-vault-probe', owner)
        return true
      } catch {
        return false
      }
    },

    async describeFields(connectionId, definition) {
      const out: Record<string, CredentialFieldSummary> = {}
      for (const field of definition.credentialFields) {
        if (vault === undefined) {
          out[field.id] = { filled: false, preview: null }
          continue
        }
        try {
          const metadata = await vault.inspect(credentialRef(connectionId, field.id), owner)
          out[field.id] = metadata?.hasSecret === true
            ? { filled: true, preview: CREDENTIAL_MASK }
            : { filled: false, preview: null }
        } catch {
          out[field.id] = { filled: false, preview: null }
        }
      }
      return Object.freeze(out)
    },

    async readFields(connectionId, definition) {
      if (vault === undefined) return { ok: false, errorCode: 'secret-vault-unavailable' }
      const fields: Record<string, string> = {}
      const missing: string[] = []
      for (const field of definition.credentialFields) {
        let value: string | null
        try {
          value = await vault.get(credentialRef(connectionId, field.id), owner)
        } catch {
          return { ok: false, errorCode: 'secret-vault-unavailable' }
        }
        if (value === null || value === '') {
          if (field.required) missing.push(field.id)
          continue
        }
        fields[field.id] = value
      }
      if (missing.length > 0) return { ok: false, errorCode: 'missing-field', missingFields: Object.freeze(missing) }
      return { ok: true, fields: Object.freeze(fields) }
    },

    async saveFields(connectionId, definition, fields) {
      const missing = missingRequired(definition, fields)
      if (missing.length > 0) return { ok: false, errorCode: 'missing-field', missingFields: Object.freeze(missing) }
      if (vault === undefined) return { ok: false, errorCode: 'secret-vault-unavailable' }
      for (const field of definition.credentialFields) {
        const value = fields[field.id]
        if (typeof value !== 'string' || value.trim() === '') continue
        const ref = credentialRef(connectionId, field.id)
        try {
          const existing = await vault.inspect(ref, owner)
          if (existing === null) await vault.put({ owner, ref, value })
          else await vault.rotate(ref, owner, value)
        } catch {
          return { ok: false, errorCode: 'secret-vault-unavailable' }
        }
      }
      return { ok: true }
    },

    async clearFields(connectionId, definition) {
      if (vault === undefined) return { ok: false, errorCode: 'secret-vault-unavailable' }
      for (const field of definition.credentialFields) {
        try {
          await vault.delete(credentialRef(connectionId, field.id), owner)
        } catch {
          return { ok: false, errorCode: 'secret-vault-unavailable' }
        }
      }
      return { ok: true }
    },

    async revealField(connectionId, definition, fieldId) {
      if (!definition.credentialFields.some((field) => field.id === fieldId)) {
        return { ok: false, errorCode: 'missing-field' }
      }
      if (vault === undefined) return { ok: false, errorCode: 'secret-vault-unavailable' }
      try {
        const value = await vault.get(credentialRef(connectionId, fieldId), owner)
        if (value === null || value === '') return { ok: false, errorCode: 'missing-field' }
        return { ok: true, value }
      } catch {
        return { ok: false, errorCode: 'secret-vault-unavailable' }
      }
    }
  }
}
