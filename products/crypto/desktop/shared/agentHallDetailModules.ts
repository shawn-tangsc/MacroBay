/**
 * 各业务线自己往殿详情注册的入口（2026-12-13；B2b-2b 起通用默认已进壳）。
 *
 * 产品页面模块（`AnalysisHallNode`）import 本文件，把产品自己的业务详情内容挂进平台的
 * overrides 表：子鼠市场状态 / 申猴新闻分析（能力包各自的详情注册）、发稿线
 * （`postRunDetail/registerSnakeHallDetail`）、寅虎恐贪（`registerFearGreedDetail`）与辰龙宏观解读。
 * 壳不 import 产品、也不替产品加载业务注册。
 */
import { createElement, lazy, Suspense } from 'react'

import { registerHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'

import { registerPostAgentDirectory, setPostDetailClient } from '@capabilities/we-media/ui'
import { createPostRunSourceClient } from '@capabilities/we-media/ui'
import { registerMarketStateHallDetail } from '@capabilities/market-watch/ui'
import { registerNewsAnalysisHallDetail } from '@capabilities/intelligence/ui'
import { allAgentRoles } from '../../catalogs/agentRoleRows'
import '@capabilities/we-media/ui'
import { registerFearGreedDetail } from '@capabilities/sentiment/ui'
import { registerOxHallDetail } from '@capabilities/event-watch/ui'
import { registerDogHallDetail } from '@capabilities/derivatives/ui'
import { registerRoosterHallDetail } from './rooster/RoosterTaskDetailContent'

/** 辰龙的详情内容按需加载：宏观 UI 包较大，不让它跟着启动入口一起加载。 */
const MacroReadDetailContent = lazy(async () => {
  const module = await import('@capabilities/macro-research/ui')
  return { default: module.MacroReadDetailContent }
})

// 发稿线两个详情页已搬进能力包（W5）：角色显示名与帖子库读口由产品在挂载时注入，
// 能力包自己不 import 产品（注册由 `@capabilities/we-media/ui` 的副作用完成）。
registerPostAgentDirectory(allAgentRoles.map((role) => ({
  agentId: role.agentId,
  title: role.title,
  en: role.en,
  zh: role.zh,
  emoji: role.emoji
})))
setPostDetailClient(createPostRunSourceClient())
registerMarketStateHallDetail()
registerNewsAnalysisHallDetail()
registerHallDetailContent('zodiac-dragon', (detail, resolveText) => {
  const paragraphs = detail.analysisBody?.paragraphs
  if (paragraphs === undefined || paragraphs.length === 0) {
    return resolveHallDetailDefault('zodiac-dragon')?.(detail, resolveText) ?? null
  }
  return createElement(Suspense, { fallback: null }, createElement(MacroReadDetailContent, {
    paragraphs,
    ...(detail.analysisBody?.dataGaps === undefined ? {} : { dataGaps: detail.analysisBody.dataGaps })
  }))
})

// 寅虎恐贪那一条是函数式注册（不是 import 副作用），在页面模块加载时显式挂上。
registerFearGreedDetail()
// 丑牛三类任务（播报 / 网上取证 / 发布解读）的历史详情页注册。
registerOxHallDetail()

// 戌狗分析记录的详情内容（2026-12-25）：正文是 analysisBody 的结论，没有就退回壳默认块。
registerDogHallDetail()

// 酉鸡新档开盘定调的任务抽屉内容（2026-12-26）：没有新档 rowDetail 的旧记录退回壳默认块只读。
registerRoosterHallDetail()
