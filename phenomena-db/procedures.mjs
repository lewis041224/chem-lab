// Indices refer to the ordered vessels of the matching case setup.
export const procedures = {
  co2: [
    ["接好两组通气", "分别选中二氧化碳和氮气的集气瓶，各接一支装有石灰水的试管。", [["bubble",0,2],["bubble",1,3]]],
    ["同时观察两组", "推进同一段时间，比较两支试管的气泡和清晰度。", [["wait",3]]],
    ["停止通气", "分别选中两支接收试管并停止通气，再推进一次，看看哪些现象保留。", [["stop",2],["stop",3],["wait",1]]]
  ],
  oxygen: [
    ["连接两个集气瓶", "分别选中有催化剂和无催化剂的发生试管，各接一只集气瓶。", [["link",0,2],["link",1,3]]],
    ["比较产气", "让两组同时运行，观察发生试管和集气瓶。", [["wait",4]]],
    ["检验收集的气体", "继续收集，再选催化组的集气瓶，用带火星木条检验。", [["wait",6],["measure",2,"splint"]]]
  ],
  carbon: [
    ["连接发生试管与集气瓶", "选含石灰石和稀盐酸的试管，把空集气瓶设为接收容器。", [["link",0,1]]],
    ["收集气体", "推进时间，观察试管中的气泡与集气瓶中的气体。", [["wait",4]]],
    ["通入石灰水", "选集气瓶作来源，选石灰水试管作接收容器，再推进时间。", [["bubble",1,2],["wait",3]]]
  ],
  filter: [
    ["把粗盐溶于水", "选混合液烧杯，开始搅拌并推进时间。查看还有什么留在杯中。", [["toggle",0,"stirring"],["wait",10]]],
    ["过滤并转移滤液", "以混合液烧杯为来源，选择蒸发皿，点「过滤后倒入」。", [["filter",0,1]]],
    ["观察蒸发", "选蒸发皿并开始加热，推进时间，比较液面和残留物。", [["toggle",1,"warm"],["wait",10]]]
  ],
  metal: [
    ["分别检测导电性", "依次选铁和铜所在的容器，用同一种检测器比较。", [["measure",0,"circuit"],["measure",1,"circuit"]]],
    ["加入同一种铜盐溶液", "从溶液杯各倒一半到铁与铜所在的容器。第二次倒入剩余量。", [["pour",2,0,0.5],["pour",2,1,1]]],
    ["比较表面变化", "同时推进时间，观察两种金属的表面。", [["wait",10]]]
  ],
  acid: [
    ["检测混合前的酸碱性", "依次选中酸样品和碱样品，记录两份读数。", [["measure",0,"ph"],["measure",1,"ph"]]],
    ["把样品转到一起", "选酸样品作来源，把它倒到盛有碱样品的容器。", [["pour",0,1,1]]],
    ["再测一次", "推进时间后，测混合样品的酸碱性，对照开始时的读数。", [["wait",10],["measure",1,"ph"]]]
  ],
  solution: [
    ["核对溶质与水的质量", "选择配液烧杯，在容器组成里确认两种用量。", []],
    ["搅拌并等待溶解", "开始搅拌，推进时间，直到没有未溶的食盐。", [["toggle",0,"stirring"],["wait",10]]],
    ["读质量分数", "用称量读取盐水质量分数，对照自己的计算。", [["measure",0,"scale"]]]
  ],
  electrolysis: [
    ["观察通电前", "先记录容器里有什么，再查看未接通时有没有气泡。", [["wait",1]]],
    ["接通虚拟电路", "点「接通虚拟电路」，再推进时间。", [["toggle",0,"powered"],["wait",2]]],
    ["比较两侧收集量", "继续推进，查看观察记录中的气体相对量。", [["wait",8]]]
  ],
  combustion: [
    ["点燃两支虚拟蜡烛", "依次选两只容器，给两组相同的点燃条件。", [["toggle",0,"burning"],["toggle",1,"burning"]]],
    ["给其中一组盖罩", "只选一组盖罩，另一组保持敞开。", [["toggle",1,"shaded"]]],
    ["同时观察火焰", "让两组经过同样长的时间，比较火焰。", [["wait",10]]]
  ],
  water: [
    ["保留干粉对照", "查看两只粉末容器的初始颜色，留一份干粉作对照。", []],
    ["给一组加水", "选盛水容器，用滴管把少量水送进一份粉末。", [["dropper",0,1,0.1]]],
    ["观察粉末颜色", "推进时间，比较接触水的粉末和干粉。", [["wait",10]]]
  ],
  salt: [
    ["只搅拌其中一杯", "检查两杯盐和水的用量。只选有玻璃棒的一杯开始搅拌。", [["toggle",0,"stirring"]]],
    ["在同一时点读数", "推进一个时间单位，再分别查看两杯已溶盐量。", [["wait",1]]],
    ["继续观察", "再推进一段时间，比较两组与第一次读数的差别。", [["wait",10]]]
  ],
  rust: [
    ["核对湿润与干燥两组", "分别选中两组查看组成，确认只有一组有水。", []],
    ["同时等待并观察", "让两组经过同样长的时间，比较铁表面。", [["wait",10]]],
    ["记录后再比较", "记下此时的两组现象，再推进到另一观察点。", [["wait",10]]]
  ]
};

export function installProcedures(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_step (
    case_id TEXT NOT NULL REFERENCES model_case(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
    title TEXT NOT NULL CHECK(length(title) > 0),
    hint TEXT NOT NULL CHECK(length(hint) > 0),
    operations TEXT NOT NULL CHECK(json_valid(operations)),
    PRIMARY KEY (case_id, ordinal)
  ) STRICT;`);
  const insert = db.prepare("INSERT OR IGNORE INTO case_step VALUES (?, ?, ?, ?, ?)");
  for (const [id, steps] of Object.entries(procedures)) {
    steps.forEach(([title, hint, operations], index) => insert.run(id,index,title,hint,JSON.stringify(operations)));
  }
}
