# 杯赛管线审计 · worlds-edge

> 2027-01-01T18:39:39.151Z · `https://evo.apexcup.xyz` · 版本 35.37.1

| 项 | 值 |
| --- | --- |
| 赛事 | 38 条（本届 27） |
| 名单单 | 1（已开通 0） |
| 池子报名 | 1 |
| 落房 | 0 |
| 发现 | HIGH 0 · MED 0 · LOW 5 |

赛事 38 条（本届 27 · 其它 11）· 名单单 1（已开通 0）· 池子报名 1 条
轨道 海选报名 1 · 海选初赛 16 · 海选复赛 4 · 胜败分组 2 · 胜者组 1 · 败者组 2 · 总决赛 1
轨道状态 海选报名=open 海选初赛=locked 海选复赛=locked 胜败分组=locked 胜者组=locked 败者组=locked 总决赛=locked
杯页 队伍 ADMINTEST · 轨道 7 · 母赛事 第一届 · 世界尽头杯 · 已入池 否
对照同库 11 条普通赛事：
      format           普通赛 points·8/11 match_point·3/11   杯赛 points·26 match_point·1
      registrationMode 普通赛 deadline·8/11 fill·3/11   杯赛 fill·26 deadline·1
      reviewRequired   普通赛 开·10/11 关·1/11   杯赛 开·27
      entryMode        普通赛 teams·11/11   杯赛 teams·27
      revealLeadHours  普通赛 24·8/11 30·1/11 99·1/11   杯赛 0·27
      teamSize         普通赛 3·11/11   杯赛 3·27
      rewardType       普通赛 evo_points·9/11 none·2/11   杯赛 none·26 custom·1
      landingMode      普通赛 draft·8/11 random·2/11 ship·1/11   杯赛 ship·27
抽签 dryRun 入队 1 · 可抽 0 · 落房 0 · 被挡 1 · 超员 0

—— 5 条发现：HIGH 0 · MED 0 · LOW 5 ——

### LOW（5）
      [C 赛制]
      · 奖池只挂在 1 条上
          第一届 · 世界尽头杯(6 档)
          → 确认是有意挂这一场（通常总决赛），还是该挂母赛事
      · 26 条子赛事还开着报名审核闸
          第一届 · 世界尽头杯 · 总决赛、第一届 · 世界尽头杯 · 淘汰赛 败者组次轮、第一届 · 世界尽头杯 · 淘汰赛 败者组首轮、第一届 · 世界尽头杯 · 淘汰赛 胜者组
          → 子赛事的队是抽签塞的，闸只留池子那道——跑 cup-series-fix.mjs 收口
      [E 审核]
      · 池子里 1 条还在待审核
          {"pending / pending":1}
          → 运营在赛事战队管理里审
      [I 孤儿]
      · 1 条名单单还没开通
          123
          → 没开通就进不了抽签队列
      · 1 支报了名但没有名单单
          1c4880a1-b33b-4e99-a74a-31fa2f7ee421
          → 抽签队列会带上（EntryID 空），但名单台账与导出清单里看不见——补一条名单单或后台开通

