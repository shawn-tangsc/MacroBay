/**
 * 首页静态快照的 14 个座位（设计稿 2026-12-15 定稿）。
 *
 * 数据口径：
 *  - 状态、进度值、座位顺序按设计稿：对照件是归档截图
 *    `docs-private/05-desktop/ui-audit/prototypes/2026-12-15-生肖殿首页-v1/shot-landscape-spread.png`
 *    （1440×900，14 张角色卡的下方进度条）。进度是静态演示取值、**不是随机数、也不来自真实用量**；
 *    取值与状态区间的对应关系由 `homeContent.test.ts` 的「进度值与状态区间一致」一条守着
 *    （offline 必须 0，busy 42–77、active 72–94、done 85–96）。接真实数据时必须换成真实用量。
 *  - 头像用设计稿给的 320×320 透明 PNG，静态 import 成打包 URL；壳层不认路径、不读 docs/。
 *  - `小道童` 是页面显示名；平台全名是「小道童一卦」，两者刻意不同（设置页认后者）。
 */
import type { HomeRole } from '@platform/home/contracts'

import chiefUrl from '../pages/intelligence/assets/home/chief.png'
import masterUrl from '../pages/intelligence/assets/home/master.png'
import dogUrl from '../pages/intelligence/assets/home/dog.png'
import dragonUrl from '../pages/intelligence/assets/home/dragon.png'
import goatUrl from '../pages/intelligence/assets/home/goat.png'
import horseUrl from '../pages/intelligence/assets/home/horse.png'
import monkeyUrl from '../pages/intelligence/assets/home/monkey.png'
import oxUrl from '../pages/intelligence/assets/home/ox.png'
import pigUrl from '../pages/intelligence/assets/home/pig.png'
import rabbitUrl from '../pages/intelligence/assets/home/rabbit.png'
import ratUrl from '../pages/intelligence/assets/home/rat.png'
import roosterUrl from '../pages/intelligence/assets/home/rooster.png'
import snakeUrl from '../pages/intelligence/assets/home/snake.png'
import tigerUrl from '../pages/intelligence/assets/home/tiger.png'

const t = (zh: string, en: string): { 'zh-CN': string; 'en-US': string } => ({ 'zh-CN': zh, 'en-US': en })

export const homeRoles: readonly HomeRole[] = Object.freeze([
  {
    id: 'lead',
    roleColor: 'aqua',
    kind: 'lead',
    name: t('小道童', 'Xiao Daotong'),
    roleTitle: t('Chief Bot · 调配中枢', 'Chief Bot · dispatch'),
    status: 'active',
    accent: '#3dfff0',
    avatarUrl: chiefUrl,
    usagePercent: 89
  },
  {
    id: 'external',
    roleColor: 'bronze',
    kind: 'external',
    name: t('祖师爷', 'Founder'),
    roleTitle: t('对外频道对接', 'Outbound channels'),
    status: 'busy',
    accent: '#ffd36b',
    avatarUrl: masterUrl,
    channels: [t('X', 'X'), t('小红书', 'RedNote')],
    usagePercent: 53
  },
  {
    id: 'rat',
    roleColor: 'sky',
    kind: 'member',
    ordinal: '01',
    name: t('子鼠', 'Rat'),
    roleTitle: t('行情观察台', 'Market watch'),
    status: 'done',
    accent: '#ff4fd8',
    avatarUrl: ratUrl,
    usagePercent: 91
  },
  {
    id: 'ox',
    roleColor: 'orange',
    kind: 'member',
    ordinal: '02',
    name: t('丑牛', 'Ox'),
    roleTitle: t('事件监听台', 'Event desk'),
    status: 'done',
    accent: '#8b6bff',
    avatarUrl: oxUrl,
    usagePercent: 91
  },
  {
    id: 'tiger',
    roleColor: 'red',
    kind: 'member',
    ordinal: '03',
    name: t('寅虎', 'Tiger'),
    roleTitle: t('情绪交易所', 'Sentiment exchange'),
    status: 'done',
    accent: '#ffd36b',
    avatarUrl: tigerUrl,
    usagePercent: 92
  },
  {
    id: 'rabbit',
    roleColor: 'rose',
    kind: 'member',
    ordinal: '04',
    name: t('卯兔', 'Rabbit'),
    roleTitle: t('日报社', 'Daily newsroom'),
    status: 'busy',
    accent: '#4aa3ff',
    avatarUrl: rabbitUrl,
    usagePercent: 61
  },
  {
    id: 'dragon',
    roleColor: 'periwinkle',
    kind: 'member',
    ordinal: '05',
    name: t('辰龙', 'Dragon'),
    roleTitle: t('宏观研究所', 'Macro research'),
    status: 'done',
    accent: '#3dfff0',
    avatarUrl: dragonUrl,
    usagePercent: 88
  },
  {
    id: 'snake',
    roleColor: 'green',
    kind: 'member',
    ordinal: '06',
    name: t('巳蛇', 'Snake'),
    roleTitle: t('新闻编辑部', 'Newsroom'),
    status: 'done',
    accent: '#7cff6b',
    avatarUrl: snakeUrl,
    usagePercent: 86
  },
  {
    id: 'horse',
    roleColor: 'brown',
    kind: 'member',
    ordinal: '07',
    name: t('午马', 'Horse'),
    roleTitle: t('复盘台', 'Review desk'),
    status: 'offline',
    accent: '#6a6e8a',
    avatarUrl: horseUrl,
    usagePercent: 0
  },
  {
    id: 'goat',
    roleColor: 'yellow',
    kind: 'member',
    ordinal: '08',
    name: t('未羊', 'Goat'),
    roleTitle: t('资金账房', 'Funds ledger'),
    status: 'done',
    accent: '#ff4fd8',
    avatarUrl: goatUrl,
    usagePercent: 90
  },
  {
    id: 'monkey',
    roleColor: 'violet',
    kind: 'member',
    ordinal: '09',
    name: t('申猴', 'Monkey'),
    roleTitle: t('情报黑市', 'Intel bazaar'),
    status: 'done',
    accent: '#8b6bff',
    avatarUrl: monkeyUrl,
    usagePercent: 85
  },
  {
    id: 'rooster',
    roleColor: 'lime',
    kind: 'member',
    ordinal: '10',
    name: t('酉鸡', 'Rooster'),
    roleTitle: t('开盘钟楼', 'Market bell'),
    status: 'busy',
    accent: '#ffd36b',
    avatarUrl: roosterUrl,
    usagePercent: 53
  },
  {
    id: 'dog',
    roleColor: 'teal',
    kind: 'member',
    ordinal: '11',
    name: t('戌狗', 'Dog'),
    roleTitle: t('合约赌坊', 'Derivatives pit'),
    status: 'busy',
    accent: '#4aa3ff',
    avatarUrl: dogUrl,
    usagePercent: 53
  },
  {
    id: 'pig',
    roleColor: 'magenta',
    kind: 'member',
    ordinal: '12',
    name: t('亥猪', 'Pig'),
    roleTitle: t('交易厅', 'Trading floor'),
    status: 'offline',
    accent: '#6a6e8a',
    avatarUrl: pigUrl,
    usagePercent: 0
  }
])
