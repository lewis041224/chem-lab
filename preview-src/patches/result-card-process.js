    }else if(res.level===CONTRACTS.LEVEL.process){
      /* 卡片正文交给世界层：它知道每种接收液该看浑浊、颜色还是 pH。 */
      h+=`<span class="badge process">${badgeText.process}</span>`;
      h+=window.worldLab?.gasCard?window.worldLab.gasCard(res):`<div class="result-body"><h3>导气对照</h3></div>`;
    }else if(res.level===CONTRACTS.LEVEL.fallback){
      /* 配不成对照：等级仍是「无法推演」，但不再让用户去开在线模型——
         真正缺的是接收液、气源，或台面没接上过程模型，直接说清并给下一步。 */
      if(opts&&opts.gasHint){
        h+=`<span class="badge fallback">${badgeText.fallback}</span>`;
        h+=window.worldLab?.gasCard?window.worldLab.gasCard(opts.gasHint):"";
        clearFx();
      }else{