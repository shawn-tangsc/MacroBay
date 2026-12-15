/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 起子进程**之前**把 ds-bot 接好：bundle 链接进 profile + 写出厂策略与 Bot 修复。
 * 从 bypassEmbedProcess 抽出来，只为让那个文件守住 500 行上限，行为不变。
 */

import { join } from 'node:path'

import { ensureDsBotBundleEntry, ensureDsBotPresets } from './bypassEmbedDsBot.ts'
import { installDsBotBundle, readPackageVersion } from './bypassEmbedDsBotInstall.ts'

export function applyDsBotPreSpawn(input: {
  enabled: boolean
  dshHome: string
  bundleRoot: string | undefined
  onFailure?: ((reason: string) => void) | undefined
  onVersion?: ((version: string) => void) | undefined
}): void {
  if (input.enabled) {
    const profileDir = join(input.dshHome, 'profiles', 'web')
    const install = installDsBotBundle({ profileDir, packageDir: input.bundleRoot ?? '', enabled: true })
    const bundleVersion = input.bundleRoot === undefined ? null : readPackageVersion(input.bundleRoot)
    if (typeof install === 'string' && install.startsWith('failed:')) {
      input.onFailure?.(`bundle ${install.slice('failed:'.length).trim()}`)
    } else {
      const entryResult = ensureDsBotBundleEntry({
        profileDir,
        enabled: true,
        packagePresent: install === 'installed' || install === 'already',
        ...(bundleVersion === null ? {} : { version: bundleVersion })
      })
      if (typeof entryResult === 'string' && entryResult.startsWith('failed:')) {
        input.onFailure?.(`bundle-entry ${entryResult.slice('failed:'.length).trim()}`)
      }
    }
  }

  const presetResult = ensureDsBotPresets({ dshHome: input.dshHome, enabled: input.enabled })
  if (typeof presetResult === 'string' && presetResult.startsWith('failed:')) {
    input.onFailure?.(presetResult)
  }
  if (input.enabled && input.bundleRoot !== undefined) {
    const bundled = readPackageVersion(input.bundleRoot)
    if (bundled !== null) input.onVersion?.(bundled)
  }
}
