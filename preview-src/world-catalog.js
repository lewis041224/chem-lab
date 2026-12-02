const WORLD_CASES = {
  filter: {
    group:"必做实验的核心操作", standard:"课标 1 · 目录 17", symbol:"过滤", title:"粗盐中的砂怎么去掉？",
    card:"把盐和砂放进水里，过滤后比较滤纸、滤液与蒸发皿。",
    materials:["salt","sand","water"], tools:["rod","filter","warmer","scale"],
    prompt:"用盐与砂模拟粗盐。先溶解，再把液体通过滤纸移到另一只容器，最后让滤液失去一部分水。",
    hint:"过滤之前给盐足够时间溶解。把有混合液的容器作为来源，把另一只容器作为接收杯。",
    reference:"盐溶于水后随滤液转移，砂被滤纸截留。滤液失水达到饱和后，盐才重新析出。"
  },
  oxygen: {
    group:"必做实验的核心操作", standard:"课标 2 · 目录 11、12", symbol:"O₂", title:"制取并收集氧气",
    card:"比较催化条件，收集生成的气体并检验它是否助燃。",
    materials:["peroxide","catalyst","water"], tools:["splint"],
    prompt:"比较两个发生容器有没有二氧化锰时的产气。把发生容器接到集气瓶，再检验得到的气体。",
    hint:"用同样的试样和观察时长。没有连接集气瓶的气体会离开发生容器。",
    reference:"二氧化锰加快过氧化氢分解。相同初始用量充分反应后，氧气的理论总量相同。氧气能使带火星的木条复燃。"
  },
  carbon: {
    group:"必做实验的核心操作", standard:"课标 3 · 目录 13", symbol:"CO₂", title:"制取并检验二氧化碳",
    card:"用发生容器产气，经集气瓶转到石灰水中观察。",
    materials:["limestone","acid","limewater","water"], tools:[],
    prompt:"分别准备发生容器、集气瓶和石灰水容器。先检查气体通路，再让产气和检验逐步发生。",
    hint:"液体试剂与石灰石得在同一只容器。连接接收瓶后推进时间，再从有气体的瓶通入石灰水。",
    reference:"反应先生成二氧化碳。气体到达石灰水后才产生浑浊。继续通入过量二氧化碳，模型可出现浑浊减弱。"
  },
  metal: {
    group:"必做实验的核心操作", standard:"课标 4 · 目录 21", symbol:"Fe/Cu", title:"铁和铜有什么不同？",
    card:"测铁、铜的导电性，再分别比较它们接触硫酸铜溶液的变化。",
    materials:["iron","copper","copperSalt","water"], tools:["circuit"],
    prompt:"在两个容器里分别放铁和铜。先检测金属的导电性，再放入同一种铜盐试样并比较。",
    hint:"每只容器独立发生变化。把检测器放到想测的容器旁，再读取结果。",
    reference:"两种金属都能导电。在本模型的铜盐试样中，铁置换出铜，铜片本身无此变化。"
  },
  acid: {
    group:"必做实验的核心操作", standard:"课标 5 · 目录 23、25、32", symbol:"pH", title:"比较酸、碱和中和",
    card:"先分别测酸性、碱性样品，再转移液体并重新检测。",
    materials:["acid","base","water"], tools:["ph","dropper"],
    prompt:"分别检测两种样品。把一部分液体转入另一只容器，观察充分反应后是哪一种物质有剩余。",
    hint:"酸碱要进入同一容器才能中和。转移前后都可以测一次。",
    reference:"酸与碱是否有剩余决定最终酸碱性。本模型显示酸性、近中性或碱性区间。"
  },
  solution: {
    group:"必做实验的核心操作", standard:"课标 6 · 目录 20", symbol:"10%", title:"配制 10% 食盐水",
    card:"称量盐和水、充分溶解，再读取盐水的质量分数。",
    materials:["salt","water"], tools:["scale","rod"],
    prompt:"自己选择盐和水的质量，目标是得到质量分数为 10% 的盐水。读取天平面板核对。",
    hint:"分母是盐水的总质量；只把已溶解的盐计入盐水。",
    reference:"比值为已溶解盐的质量除以盐水质量。改变水量后，读数应随实际组成更新。"
  },
  electrolysis: {
    group:"必做实验的核心操作", standard:"课标 7 · 目录 30", symbol:"H₂O", title:"探究水的组成",
    card:"接通虚拟电解装置，比较两侧气体累积量。",
    materials:["water"], tools:["electrodes"],
    prompt:"把电解示意装置放到有水的容器上，比较未通电和通电后的变化。",
    hint:"打开电路后继续让模拟时间前进，比较两侧气体。界面表示理想情况下的相对量。",
    reference:"水分解后两侧分别收集氢气与氧气；相同条件下理想体积比为 2∶1。"
  },
  combustion: {
    group:"必做实验的核心操作", standard:"课标 8 · 目录 34", symbol:"燃烧", title:"什么时候火焰会熄灭？",
    card:"比较有无热源、与空气相通或盖罩时的火焰。",
    materials:["wax","water"], tools:["cover"],
    prompt:"在虚拟台面上改变是否有燃料、是否接触空气和是否提供点燃条件，记录火焰出现或熄灭。",
    hint:"能点燃和能持续燃烧是两件事。罩内原有空气经过一段时间才会被消耗。",
    reference:"燃料、氧化剂和温度条件共同影响燃烧；罩内可用氧气不足时，火焰熄灭。"
  },
  co2: {
    group:"检验与生活探究", standard:"目录 13 · 性质检验", symbol:"CO₂/N₂", title:"用石灰水区分气体",
    card:"把两种气体分别通进同样的石灰水，比较两只试管。",
    materials:["co2","nitrogen","limewater","water"], tools:[],
    prompt:"把气体装入各自的集气瓶，用导气动作分别通入两份相同的石灰水。",
    hint:"看到气泡后还要观察液体的清晰度。用两只独立的试管做对照。",
    reference:"通气本身会出现气泡；两组能区分的证据是液体清晰度。"
  },
  water: {
    group:"检验与生活探究", standard:"扩展 · 液态水检验", symbol:"CuSO₄", title:"用白色粉末检验水",
    card:"移取少量水，观察与无水硫酸铜接触后粉末的颜色。",
    materials:["dryCopperSalt","water","salt"], tools:["dropper"],
    prompt:"给两个容器分别准备白色粉末。让其中一份接触水，比较颜色。",
    hint:"可以在盛水的容器旁装滴管，再用转移操作把水送到粉末处。",
    reference:"无水硫酸铜接触水后形成蓝色水合物。这里比较的是固体颜色。"
  },
  salt: {
    group:"检验与生活探究", standard:"扩展 · 溶解比较", symbol:"NaCl", title:"搅拌会让盐溶得更快吗？",
    card:"给两个容器加入相同量的水和盐，只搅拌其中一杯。",
    materials:["salt","water"], tools:["rod","scale"],
    prompt:"把两杯的取样量、初始条件保持一致，只改变有没有搅拌，随后经过同一段模拟时间。",
    hint:"玻璃棒只影响装有它并开始搅拌的那个容器。两个容器的时间会一起前进。",
    reference:"在模型相同的室温溶解上限下，搅拌影响达到平衡的快慢。"
  },
  rust: {
    group:"检验与生活探究", standard:"目录 22", symbol:"Fe", title:"铁钉为什么会生锈？",
    card:"对照干燥与潮湿的铁片，试试隔绝接触的保护层。",
    materials:["iron","water"], tools:[],
    prompt:"用两个容器分别放铁片。改变其中一份能否接触水，每次观察都让两个容器同时经过同样的时间。",
    hint:"湿润铁片的变化需要等一段时间。可另做一组带保护层的对照。",
    reference:"铁锈需要水和可用氧气。保持干燥或用保护层隔离接触可阻碍锈蚀。"
  }
};

const WORLD_STARTS = {
  filter: {
    vessels: [["cup", { water:20, salt:3, sand:3 }, ["rod","filter"]], ["dish", {}, ["warmer","scale"]]],
    next: "先推进时间让食盐溶解，再把滤液转移到蒸发皿。"
  },
  oxygen: {
    vessels: [["tube", { peroxide:6, catalyst:1 }], ["tube", { peroxide:6 }],
      ["jar", {}, ["splint"]], ["jar", {}, ["splint"]]],
    next: "给两支试管各接一只集气瓶，再推进时间比较产气。"
  },
  carbon: {
    vessels: [["tube", { limestone:3, acid:6 }], ["jar", {}], ["tube", { limewater:3 }]],
    next: "先将发生试管接到集气瓶，收集气体后再通入石灰水。"
  },
  metal: {
    vessels: [["cup", { iron:2 }, ["circuit"]], ["cup", { copper:2 }, ["circuit"]],
      ["cup", { copperSalt:4 }]],
    next: "分别检查铁片和铜片的导电性，再用第三杯试液做对照。"
  },
  acid: {
    vessels: [["cup", { acid:2 }, ["ph","dropper"]], ["cup", { base:2 }, ["ph"]]],
    next: "分别检测两杯酸碱性，再转移液体比较。"
  },
  solution: {
    vessels: [["cup", { water:27, salt:3 }, ["rod","scale"]]],
    next: "让食盐充分溶解，读取示例的质量分数，也可以改用自己的用量。"
  },
  electrolysis: {
    vessels: [["cup", { water:20 }, ["electrodes"]]],
    next: "接通虚拟电路，再推进时间比较两侧气体。"
  },
  combustion: {
    vessels: [["cup", { wax:4 }], ["cup", { wax:4 }, ["cover"]]],
    next: "分别点燃两支虚拟蜡烛，给其中一组盖罩，再推进时间。"
  },
  co2: {
    vessels: [["jar", { co2:3 }], ["jar", { nitrogen:3 }], ["tube", { limewater:3 }], ["tube", { limewater:3 }]],
    next: "分别将两只集气瓶的气体通入不同试管，再比较两组石灰水。"
  },
  water: {
    vessels: [["cup", { water:20 }, ["dropper"]], ["tube", { dryCopperSalt:1 }], ["tube", { dryCopperSalt:1 }]],
    next: "用滴管把水转移到其中一支试管，另一支留作对照。"
  },
  salt: {
    vessels: [["cup", { water:20, salt:3 }, ["rod","scale"]], ["cup", { water:20, salt:3 }, ["scale"]]],
    next: "只搅拌有玻璃棒的一杯，在同一时点比较两杯剩余食盐。"
  },
  rust: {
    vessels: [["cup", { iron:1, water:5 }], ["cup", { iron:1 }]],
    next: "推进相同的时间，对照有水和干燥的铁片。"
  }
};
