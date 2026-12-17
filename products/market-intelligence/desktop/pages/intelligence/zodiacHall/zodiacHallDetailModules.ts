/**
 * 各业务线自己往殿详情注册的入口（2026-12-13；B2b-2b 起通用默认已进壳）。
 *
 * 产品页面模块（`AnalysisHallNode`）import 本文件，把产品自己的业务详情内容挂进平台的
 * overrides 表：子鼠市场状态 / 申猴新闻分析（`zodiacHallDetailDefaults`）与发稿线
 * （`postRunDetail/registerSnakeHallDetail`）。壳不 import 产品、也不替产品加载业务注册。
 */
import './zodiacHallDetailDefaults'
import './postRunDetail/registerSnakeHallDetail'
