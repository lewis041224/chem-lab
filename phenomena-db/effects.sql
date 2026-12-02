-- 现象 → 世界操作：这条现象的「话」在世界模型里对应哪一次状态改变。
--
-- 为什么需要这张对应关系：
--   规则给的是一句结论（「火焰熄灭」「油层消失」「生成黑色固体」），以前它只被
--   写成台面上的显示标记。标记只加不减，也不在世界快照里，于是撤销之后画面和
--   模型各说各话；更隐蔽的是「执行一次规则」并不会让世界真的发生这件事，推进
--   一个时间单位，熄灭的蜡烛会自己又着起来。
--
--   现在规则执行完把结论**写回世界**（world-ui 的 applyRuleEffects），画面再从
--   世界状态派生，写回和派生用的是同一句话。
--
-- 取值必须与 preview-src/contracts.js 的 EFFECT_OPS 完全一致（lint R13 对表）：
--   douse           熄灭：burning=false，extinguished=1
--   oxide_surface   表面氧化：金属表面生成一层氧化膜（表面覆盖率 0→1），质量不变
--   hydrolyze       酯的碱性水解：有机层按 1:1 消耗酯与碱，生成盐
--
-- 只画不模拟的现象（沉淀颜色、气味、放热……）留空串：世界模型没有对应状态，
-- 它们仍然只是画面语言，不假装被模拟过。

UPDATE phenomenon SET model_op='douse'         WHERE id='extinguish';
UPDATE phenomenon SET model_op='oxide_surface' WHERE id IN ('black_solid','color_deepen');
UPDATE phenomenon SET model_op='hydrolyze'     WHERE id='layer_dissolve';
