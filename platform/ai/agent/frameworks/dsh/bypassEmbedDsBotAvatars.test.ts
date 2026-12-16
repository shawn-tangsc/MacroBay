import { describe, expect, it } from 'vitest'

import {
  AVATAR_DATA_URL_LIMIT,
  decideAvatarUpgrade,
  readRosterAvatarImage,
  ROLE_AVATAR_ASSETS
} from './bypassEmbedDsBotAvatars.ts'

/**
 * 头像两件事的判据（用户 2026-12-16）：
 * - 图片头像在开发期与安装包里都读得到（两处基址不同，相对路径同一形状）；
 * - 用户换过的头像启动时不被覆盖（这条原来只有实现，没有用例）。
 */
describe('读角色头像：两种基址都命中', () => {
  const existsOnly = (present: readonly string[]) => (path: string): boolean => present.includes(path)

  it('开发期基址：仓库根 + assets/avatars/<file>', () => {
    const dataUrl = readRosterAvatarImage('chief', {
      packaged: false,
      cwd: '/repo',
      resourcesPath: '/installed/Resources',
      exists: existsOnly(['/repo/assets/avatars/chief-avatar.jpg']),
      readFile: () => Buffer.from('dev-avatar')
    })
    expect(dataUrl).toBe(`data:image/jpeg;base64,${Buffer.from('dev-avatar').toString('base64')}`)
  })

  it('打包后基址：resourcesPath + 同一相对路径', () => {
    const dataUrl = readRosterAvatarImage('channel-bot', {
      packaged: true,
      cwd: '/anywhere',
      resourcesPath: '/installed/Resources',
      exists: existsOnly(['/installed/Resources/assets/avatars/founder-avatar.jpg']),
      readFile: () => Buffer.from('packaged-avatar')
    })
    expect(dataUrl).toBe(`data:image/jpeg;base64,${Buffer.from('packaged-avatar').toString('base64')}`)
  })

  it('产品角色与平台角色走同一张表：每个 id 都指向一份素材', () => {
    for (const id of ['zodiac-rat', 'zodiac-pig', 'chief', 'channel-bot']) {
      expect(ROLE_AVATAR_ASSETS[id], `${id} 没有头像素材`).toMatch(
        /^(?:assets\/avatars|products\/market-intelligence\/desktop\/pages\/intelligence\/assets)\/.+\.jpg$/u
      )
    }
    // 十二只都在（少一只就是某只静默退回图形）。
    expect(Object.keys(ROLE_AVATAR_ASSETS).filter((id) => id.startsWith('zodiac-'))).toHaveLength(12)
  })

  it('两处基址都没有：返回 undefined（退回图形），不抛、不写空图', () => {
    expect(readRosterAvatarImage('chief', {
      packaged: true,
      cwd: '/repo',
      resourcesPath: '/installed/Resources',
      exists: () => false,
      readFile: () => {
        throw new Error('文件不存在时不该去读')
      }
    })).toBeUndefined()
  })

  it('读文件失败或超过 data URL 上限：返回 undefined（不把半张图写进 bot）', () => {
    const big = Buffer.alloc(AVATAR_DATA_URL_LIMIT)
    expect(readRosterAvatarImage('chief', {
      packaged: false,
      cwd: '/repo',
      exists: () => true,
      readFile: () => big
    })).toBeUndefined()
    expect(readRosterAvatarImage('chief', {
      packaged: false,
      cwd: '/repo',
      exists: () => true,
      readFile: () => {
        throw new Error('EACCES')
      }
    })).toBeUndefined()
  })

  it('未知角色：没有素材就不读文件', () => {
    expect(readRosterAvatarImage('no-such-role', {
      packaged: false,
      cwd: '/repo',
      exists: () => true,
      readFile: () => {
        throw new Error('不该读')
      }
    })).toBeUndefined()
  })
})

describe('用户换过的头像启动不覆盖', () => {
  const plan = { id: 'channel-bot', name: '祖师爷', shape: 'gumdrop', avatarImage: 'data:image/jpeg;base64,new' }

  it('bot 已有头像（用户换过）：跳过并说明是人改过', () => {
    expect(decideAvatarUpgrade({
      plan,
      bots: [{ id: 'bot-1', name: '祖师爷', avatarImage: 'data:image/jpeg;base64,user-picked' }],
      rosterMap: { 'channel-bot': 'bot-1' }
    })).toEqual({ action: 'skip', reason: 'avatar-present' })
  })

  it('用户改过形状：同样跳过，不把形状和头像一起改回去', () => {
    expect(decideAvatarUpgrade({
      plan,
      bots: [{ id: 'bot-1', name: '祖师爷', avatarShape: 'whale' }],
      rosterMap: { 'channel-bot': 'bot-1' }
    })).toEqual({ action: 'skip', reason: 'avatar-shape-user' })
  })

  it('仍是默认状态：才更新（这是我们自己那只）', () => {
    expect(decideAvatarUpgrade({
      plan,
      bots: [{ id: 'bot-1', name: '祖师爷', avatarShape: 'gumdrop' }],
      rosterMap: { 'channel-bot': 'bot-1' }
    })).toEqual({ action: 'update', botId: 'bot-1' })
  })

  it('没有头像素材 / 找不到对应 bot：不动', () => {
    expect(decideAvatarUpgrade({
      plan: { id: 'x', name: 'x', shape: 'gumdrop' },
      bots: [],
      rosterMap: {}
    })).toEqual({ action: 'none' })
    expect(decideAvatarUpgrade({
      plan,
      bots: [],
      rosterMap: {}
    })).toEqual({ action: 'none' })
  })
})
