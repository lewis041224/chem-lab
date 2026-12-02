    function instrumentReceiver(x,y){
      let nearest, bestDistance=Infinity;
      for(const key of containerKeys()){
        if(!containerInst(key)) continue;
        const box=fxTargets(key)?.vessel?.getBoundingClientRect();
        if(!box?.height || x<box.left-20 || x>box.right+20 || y<box.top-20 || y>box.bottom+20) continue;
        const distance=Math.hypot(box.left+box.width/2-x,box.top+box.height/2-y);
        if(distance<bestDistance){nearest=key;bestDistance=distance;}
      }
      return nearest||state.activeContainer;
    }
    function dropInstrument(id,x,y){
      const receiver=HOLDABLE[id]?null:instrumentReceiver(x,y);