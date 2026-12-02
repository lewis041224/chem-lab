const CHEM_TASKS = Object.freeze({
  co2: {
    mode: "exam", title: "检验一瓶气体", symbol: "CO₂",
    card: "给你二氧化碳和氮气两种气体。能用同一装置区分它们吗？",
    prompt: "在同一支试管中用相同的检验液分别检验两种气体，比较液体变化。换气体前按同样条件重新准备试管。",
    substances: ["co2", "n2", "limewater", "water"],
    instruments: ["test_tube", "beaker", "dropper"],
    vessel: ["test_tube"], required: ["limewater"], variants: ["co2", "n2"],
    operations: { bubble: "通入气体", drop: "滴加液体", shake: "振荡" },
    allowed: ["bubble"],
    hint: "气体进入液体后，观察液体有没有持续浑浊。两种气体各做一轮。",
    referenceSetup: "用试管装澄清石灰水，在操作中选通入气体。第一轮选二氧化碳，第二轮保持其他条件相同并换成氮气，比较两轮的液体。",
    transfer: ["如果要比较铁钉在干燥和潮湿环境里的变化，两组应该只改变什么？你会记录什么？", "只改变干湿条件，在同一时点记录有无锈迹，或比较锈迹的范围。"],
    choices: { correct: "只有二氧化碳这一轮出现浑浊", same: "只要看到气泡，就说明是二氧化碳" },
    reference: "两轮都有通气产生的气泡，只有二氧化碳这一轮使澄清石灰水变浑浊。这个判断适用于本题给定的气体和实验条件。"
  },
  water: {
    mode: "exam", title: "白色粉末能检验水吗？", symbol: "CuSO₄",
    card: "选出检验材料和滴加器具，用固体颜色的变化判断。",
    prompt: "从物质架取出检验材料和试样，选取容器和滴加工具。执行后记录哪种物质的颜色变了。",
    substances: ["cuso4_anhydrous", "cuso4_crystal", "water", "nacl"],
    instruments: ["watch_glass", "test_tube", "dropper", "glass_rod"],
    vessel: ["watch_glass", "test_tube"], tools: ["dropper"],
    required: ["cuso4_anhydrous", "water"], variants: [],
    operations: { drop: "用滴管滴加试样", shake: "振荡" }, allowed: ["drop"],
    hint: "要比较的是固体在滴加前后的颜色。先看清选中的硫酸铜是哪一种。",
    referenceSetup: "在表面皿或试管里放无水硫酸铜，选水和滴管，执行滴加试样，再比较粉末前后的颜色。",
    transfer: ["如果检验材料在开始时已经是蓝色，还能用颜色变化来判断吗？", "先查验检验材料的初始状态。已经是蓝色时，缺少可用来比较的白色起点。"],
    choices: { correct: "白色粉末变蓝，支持试样中有水", wrong: "玻璃器皿变蓝，支持试样中有水" },
    reference: "滴水前后改变颜色的是固体。无水硫酸铜遇水生成五水合硫酸铜，粉末从白色变蓝。这里模拟的是液态水检验。"
  },
  salt: {
    mode: "explore", title: "搅拌会让盐溶得更快吗？", symbol: "NaCl",
    card: "用同样多的水和盐做静置、搅拌两轮，比较同一时点的晶体。",
    prompt: "在同样的水温、盐量和水量下，只改变是否搅拌。分别运行两轮，用共同的模拟时点比较杯底晶体。",
    substances: ["nacl", "water"],
    instruments: ["beaker", "glass_rod", "test_tube", "dropper"],
    vessel: ["beaker"], required: ["nacl", "water"], variants: [],
    operations: { rest: "静置", stir: "用玻璃棒搅拌" }, allowed: ["rest", "stir"],
    hint: "先完成一种操作并观察，再保持同样的装置和物质，改选另一种操作。",
    referenceSetup: "在烧杯里选水和食盐，分别运行静置与搅拌，搅拌时选玻璃棒。两轮都查看相同的中间时点。",
    transfer: ["如果想比较水温对食盐溶解速度的影响，两组要保持哪些条件相同？", "只改变水温，保持食盐和水的量以及搅拌方式相同，再比较同一时点剩余的晶体。"],
    choices: { correct: "搅拌加快溶解，在这两轮中盐最后都溶解", wrong: "搅拌让同量水最后能溶更多盐" },
    reference: "同温、同量且食盐少于饱和量时，搅拌能加快溶解。两轮最终都可得到澄清盐水。本模型只示意溶解快慢，不代表实际时长或测量值。"
  }
});
