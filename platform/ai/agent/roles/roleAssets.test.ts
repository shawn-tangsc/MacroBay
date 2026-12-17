import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { findPlatformRole, PLATFORM_ROLES } from './platformRoles'
import {
  PLATFORM_ROLE_AVATAR_ASSETS,
  resolveAssetPath,
  resolveRoleAvatarPath
} from './roleAssets'

const REPO = process.cwd()

/**
 * 角色头像现在是**角色定义的数据字段**（用户 2026-12-16：「头像照片应该也要能配置，也要支持我后面换」）。
 *
 * 这组用例钉三件事：
 * 1. 两只平台角色的 id / 显示名字面量与头像字段不变（设置页按 id+名字认人）；
 * 2. 头像路径按 dev（仓库根）与 packaged（`process.resourcesPath`）两种基址解析，
 *    且落点与 `electron-builder.yml` 的 `assets/avatars → assets/avatars` 一字不差；
 * 3. 未知角色不猜路径，两处都不存在时给出试过的路径而不是静默。
 */
describe('平台角色定义：头像是一条数据字段', () => {
  it('两只角色的 id 与显示名字面量不变，头像字段指向真实素材', () => {
    // 字面量写死在这里是故意的：改字面量等于让设置页里那两只消失，必须被用例挡住。
    expect(PLATFORM_ROLES.chief.id).toBe('chief')
    expect(PLATFORM_ROLES.chief.name).toBe('小道童一卦')
    expect(PLATFORM_ROLES.chief.homeTitle).toEqual({ 'zh-CN': '小道童', 'en-US': 'Chief' })
    expect(PLATFORM_ROLES['channel-bot'].id).toBe('channel-bot')
    expect(PLATFORM_ROLES['channel-bot'].name).toBe('祖师爷')
    expect(PLATFORM_ROLES['channel-bot'].homeTitle).toEqual({ 'zh-CN': '祖师爷', 'en-US': 'Founder' })

    for (const role of Object.values(PLATFORM_ROLES)) {
      const onDisk = join(REPO, role.avatarAsset)
      expect(existsSync(onDisk), `${role.id} 的头像素材不在磁盘上：${role.avatarAsset}`).toBe(true)
      // 素材必须是 512×512 JPEG 那一批：非空且不会撑破 ds-bot 的 data URL 上限。
      expect(readFileSync(onDisk).length, `${role.avatarAsset} 是空文件`).toBeGreaterThan(1024)
    }
  })

  it('头像表从角色定义派生，不手写第二份', () => {
    expect(PLATFORM_ROLE_AVATAR_ASSETS).toEqual({
      chief: 'assets/avatars/chief-avatar.jpg',
      'channel-bot': 'assets/avatars/founder-avatar.jpg'
    })
    for (const role of Object.values(PLATFORM_ROLES)) {
      expect(PLATFORM_ROLE_AVATAR_ASSETS[role.id]).toBe(role.avatarAsset)
    }
    expect(findPlatformRole('chief')).toBe(PLATFORM_ROLES.chief)
    expect(findPlatformRole('no-such-role')).toBeUndefined()
  })
})

describe('头像路径按两种基址解析', () => {
  const existsOnly = (present: readonly string[]) => (path: string): boolean => present.includes(path)

  it('开发期：仓库根 + 相对路径', () => {
    const resolved = resolveRoleAvatarPath({
      roleId: 'chief',
      packaged: false,
      cwd: '/repo',
      resourcesPath: '/installed/Resources',
      exists: existsOnly(['/repo/assets/avatars/chief-avatar.jpg'])
    })
    expect(resolved).toEqual({
      ok: true,
      path: '/repo/assets/avatars/chief-avatar.jpg',
      source: 'development'
    })
  })

  it('打包后：resourcesPath + 同一相对路径（与 electron-builder 的 to 一致）', () => {
    const resolved = resolveRoleAvatarPath({
      roleId: 'channel-bot',
      packaged: true,
      cwd: '/anywhere',
      resourcesPath: '/installed/Resources',
      exists: existsOnly(['/installed/Resources/assets/avatars/founder-avatar.jpg'])
    })
    expect(resolved).toEqual({
      ok: true,
      path: '/installed/Resources/assets/avatars/founder-avatar.jpg',
      source: 'packaged'
    })
  })

  it('打包后优先 resourcesPath；那里没有才回落到仓库根（开发期跑打包产物）', () => {
    const resolved = resolveRoleAvatarPath({
      roleId: 'chief',
      packaged: true,
      cwd: '/repo',
      resourcesPath: '/installed/Resources',
      exists: existsOnly(['/repo/assets/avatars/chief-avatar.jpg'])
    })
    expect(resolved.ok).toBe(true)
    expect(resolved).toMatchObject({ source: 'development', path: '/repo/assets/avatars/chief-avatar.jpg' })
  })

  it('两处都不存在：返回试过的路径，不静默、不猜目录', () => {
    const missing = resolveRoleAvatarPath({
      roleId: 'chief',
      packaged: true,
      cwd: '/repo',
      resourcesPath: '/installed/Resources',
      exists: () => false
    })
    expect(missing.ok).toBe(false)
    expect(missing.ok ? [] : missing.tried).toEqual([
      '/installed/Resources/assets/avatars/chief-avatar.jpg',
      '/repo/assets/avatars/chief-avatar.jpg'
    ])
  })

  it('未知角色：不返回任何候选路径', () => {
    expect(resolveRoleAvatarPath({
      roleId: 'zodiac-rat',
      packaged: false,
      cwd: '/repo',
      exists: () => true
    })).toEqual({ ok: false, tried: [] })
  })

  it('产品侧角色素材（十二生肖）走同一个解析器，不带第二种拼法', () => {
    const resolved = resolveAssetPath({
      asset: 'products/market-intelligence/desktop/pages/intelligence/assets/agent-rat.jpg',
      packaged: false,
      cwd: '/repo',
      exists: existsOnly(['/repo/products/market-intelligence/desktop/pages/intelligence/assets/agent-rat.jpg'])
    })
    expect(resolved).toEqual({
      ok: true,
      path: '/repo/products/market-intelligence/desktop/pages/intelligence/assets/agent-rat.jpg',
      source: 'development'
    })
  })
})
