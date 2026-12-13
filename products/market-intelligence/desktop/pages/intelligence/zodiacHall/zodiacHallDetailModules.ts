/**
 * 各业务线自己往殿详情注册的入口（2026-12-13）。
 *
 * 殿只认识 12 个 actorKey 的默认实现（`zodiacHallDetailDefaults.tsx`）；
 * 某一类记录要有自己的内容页，由那条业务线在这里挂一行注册——殿那份文件里不出现业务记录类型。
 *
 * 顺序：本文件必须在 `zodiacHallDetailDefaults` **之后**被 import（`ZodiacHall.tsx` 里就挨着写），
 * 注册表是后写覆盖先写。
 */
import './postRunDetail/registerSnakeHallDetail'
