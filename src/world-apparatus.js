// Render the apparatus in viewport coordinates so tube ends follow the draggable glass.
function createWorldApparatus(stage,containerFor) {
  const canvas = document.createElement("canvas");
  canvas.className = "world-apparatus";
  let tubeDraft;
  canvas.setAttribute("aria-hidden","true");
  stage.append(canvas);
  const ink = canvas.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const live = new IntersectionObserver(([entry])=>{visible=entry.isIntersecting; refresh();});
  live.observe(stage);
  let model, measurements, frame, visible=true, lastTransfer, transferStart=0;
  const amount = WorldEngine.amount;

  function line(points,color,width=1.5) {
    ink.beginPath();
    ink.moveTo(...points[0]);
    points.slice(1).forEach(point=>ink.lineTo(...point));
    ink.strokeStyle=color;
    ink.lineWidth=width;
    ink.stroke();
  }

  function disc(x,y,r,fill,stroke) {
    ink.beginPath();
    ink.arc(x,y,r,0,2*Math.PI);
    ink.fillStyle=fill;
    ink.fill();
    if (stroke) { ink.strokeStyle=stroke; ink.lineWidth=.9; ink.stroke(); }
  }

  function box(x,y,w,h,fill,stroke,r=3) {
    ink.beginPath();
    ink.roundRect(x,y,w,h,r);
    ink.fillStyle=fill;
    ink.fill();
    if (stroke) { ink.strokeStyle=stroke; ink.lineWidth=1; ink.stroke(); }
  }

  function polygon(points,fill,stroke) {
    ink.beginPath();
    ink.moveTo(...points[0]);
    points.slice(1).forEach(point=>ink.lineTo(...point));
    ink.closePath();
    ink.fillStyle=fill;
    ink.fill();
    if (stroke) { ink.strokeStyle=stroke; ink.lineWidth=1; ink.stroke(); }
  }

  function glow(x,y,r) {
    const light=ink.createRadialGradient(x,y,1,x,y,r);
    light.addColorStop(0,"#fff3a0d9");
    light.addColorStop(1,"#f9b73600");
    disc(x,y,r,light);
  }

  function flame(x,y,height,time) {
    const angle=Math.sin(time*8)*2;
    glow(x,y-height*.55,height);
    ink.beginPath();
    ink.moveTo(x,y);
    ink.bezierCurveTo(x-8,y-2,x-5,y-height*.56,x+angle,y-height);
    ink.bezierCurveTo(x+3,y-height*.52,x+9,y-2,x,y);
    const fill=ink.createLinearGradient(x,y-height,x,y);
    fill.addColorStop(0,"#e87531");
    fill.addColorStop(.65,"#ffc95d");
    fill.addColorStop(1,"#4792a0");
    ink.fillStyle=fill;
    ink.fill();
  }

  function vesselBox(vessel, origin) {
    const target=containerFor(vessel.key);
    const rect=target?.vessel?.getBoundingClientRect();
    if (!rect?.height) return null;
    return {x:rect.left-origin.left+rect.width/2,y:rect.top-origin.top,w:rect.width,h:rect.height};
  }

  function pipeCoordinates(points,origin) {
    const world = stage.querySelector("#sceneWorld").getBoundingClientRect();
    return points.map(([x,y])=>[world.left-origin.left+x*world.width,world.top-origin.top+y*world.height]);
  }

  function tubePort(key, origin) {
    const box = vesselBox({key},origin);
    if (!box) return null;
    const inverted = containerFor(key).vessel.classList.contains("inverted");
    return {point:[box.x,box.y+(inverted ? box.h : 3)],box,inverted};
  }

  function hoseArc(start,end) {
    const dx = end[0]-start[0];
    const peak = Math.min(start[1],end[1])-25;
    const side = Math.abs(dx)<10 ? 24 : 0;
    const inset = Math.sign(dx)*Math.min(16,Math.abs(dx)/3);
    return [start,[start[0]+side,peak],[end[0]-inset+side,peak],end];
  }

  function pointOnArc(arc,t) {
    const k = 1-t;
    return [0,1].map(axis=>k*k*k*arc[0][axis]+3*k*k*t*arc[1][axis]+3*k*t*t*arc[2][axis]+t*t*t*arc[3][axis]);
  }

  function strokeTube(path,arc,tip,color,width) {
    ink.beginPath();
    ink.moveTo(...path[0]);
    if (arc) ink.bezierCurveTo(...arc[1],...arc[2],...arc[3]);
    else for (const point of path.slice(1)) ink.lineTo(...point);
    if (tip) ink.lineTo(...tip);
    ink.strokeStyle = color;
    ink.lineWidth = width;
    ink.stroke();
  }

  function drawUserTube(tube,origin,models,time) {
    const from = models.find(vessel=>vessel.key===tube.source);
    const target = models.find(vessel=>vessel.key===tube.target);
    const immersed = from?.type==="jar" && ["cup","tube"].includes(target?.type);
    const start = tubePort(tube.source,origin)?.point;
    const inlet = tubePort(tube.target,origin);
    if (!start || !inlet) return null;
    const end = inlet.point;
    const path = [start,...pipeCoordinates(tube.points,origin),end];
    const arc = tube.points.length ? null : hoseArc(start,end);
    const tip = [end[0],inlet.inverted ? end[1]-8 : inlet.box.y+inlet.box.h*(immersed ? .83 : .18)];
    strokeTube(path,arc,tip,"#5d7774",4.7);
    strokeTube(path,arc,tip,"#d8eee8",2.5);
    disc(...start,3.2,"#f3f9f2","#34695d");
    disc(...tip,2.6,"#ccece3","#34695d");
    const flowing = Boolean(from && target && (target.gasThrough===from.id && target.inletBubbles>0 ||
      from.outlet===target.id && from.bubbles>0));
    if (flowing) {
      const drawnPath = [...(arc ? Array.from({length:25},(_,index)=>pointOnArc(arc,index/24)) : path),tip];
      const lengths = drawnPath.slice(1).map(([x,y],index)=>Math.hypot(x-drawnPath[index][0],y-drawnPath[index][1]));
      const total = lengths.reduce((sum,length)=>sum+length,0);
      for (let i=0;i<4 && total;i++) {
        let remaining = (time*.6+i/4)%1*total;
        for (const [index,length] of lengths.entries()) {
          if (remaining<=length && length) {
            const [x,y] = drawnPath[index], [endX,endY] = drawnPath[index+1];
            disc(x+(endX-x)*remaining/length,y+(endY-y)*remaining/length,1.6,"#208776");
            break;
          }
          remaining -= length;
        }
      }
    }
    return {source:from?.id,target:target?.id,from:start,to:end,tip,immersed,flowing,drawn:true,keys:[tube.source,tube.target],path,arc};
  }

  function drawTubeDraft(origin) {
    if (!tubeDraft) return;
    const {ports,source,points,pointer,hover} = tubeDraft;
    for (const key of ports) {
      const end = tubePort(key,origin)?.point;
      if (end) disc(...end,key===source || key===hover ? 5 : 4,"#e1f3e9","#137363");
    }
    const start = source && tubePort(source,origin)?.point;
    if (!start) return;
    const path = [start,...pipeCoordinates(points,origin)];
    if (pointer) path.push((hover && tubePort(hover,origin)?.point) || pipeCoordinates([pointer],origin)[0]);
    const arc = pointer && !points.length ? hoseArc(start,path.at(-1)) : null;
    ink.setLineDash([5,4]);
    strokeTube(path,arc,null,"#1c7867",2.5);
    ink.setLineDash([]);
    for (const point of path.slice(1,pointer ? -1 : undefined)) disc(...point,3,"#e1f3e9","#137363");
  }

  function gasPath(source,target,immersed,flowing,time) {
    const start=[source.x,source.y+3];
    const top=[target.x,target.y];
    const end=[target.x,target.y+target.h*(immersed?.83:.18)];
    const arc = hoseArc(start,top);
    strokeTube([start,top],arc,end,"#5d7774",4.7);
    strokeTube([start,top],arc,end,"#d8eee8",2.5);
    box(start[0]-5,start[1]-6,10,6,"#947a5d","#665443",2);
    if (flowing) {
      for (let i=0;i<4;i++) {
        disc(...pointOnArc(arc,(time*.66+i/4)%1),1.4,"#4eaaa7");
      }
    }
    return {from:start,to:end,immersed,flowing};
  }

  function funnel(v,grains) {
    const y=v.y-25;
    polygon([[v.x-16,y],[v.x+16,y],[v.x+3,y+19],[v.x+3,y+30],
      [v.x-3,y+30],[v.x-3,y+19]],"#d1e5e1b8","#587d76");
    polygon([[v.x-13,y+3],[v.x+13,y+3],[v.x,y+18]],"#fff9e3","#a58f69");
    if (grains) for(let i=0;i<6;i++) disc(v.x-8+i*3.2,y+4+i%2*2,1.4,"#ac8952");
  }

  function dropper(x,y) {
    box(x-5,y-20,10,13,"#a6634d","#66392c",5);
    polygon([[x-3,y-8],[x+3,y-8],[x+1,y+10],[x,y+16],[x-1,y+10]],"#d5e7e7","#617e7a");
  }

  function rig(vessel,v,readings,t,time) {
    const {x,y,w,h}=v;
    const floor=y+h;
    const has=tool=>vessel.tools.includes(tool);
    const liquid=Math.min(.72,amount(vessel.contents,"water")*.022)*h;
    const tools = [];
    if (has("rod")) {
      const move=vessel.stirring?Math.sin(time*9)*5:0;
      line([[x+w*.26+12,y-27],[x+move,floor-9]],"#6f8c88",3.8);
      line([[x+w*.26+12,y-27],[x+move,floor-9]],"#d9eeee",1.7);
      tools.push("rod");
    }
    if (has("warmer")) {
      const below=floor+13;
      line([[x-17,floor],[x-22,below+13],[x+22,below+13],[x+17,floor]],"#6c6f64",2);
      box(x-9,below+3,18,10,"#c8b496","#7d6b52",4);
      if (vessel.warm) flame(x,below+4,17,time);
      tools.push("warmer");
    }
    if (has("filter") && !t?.filterSource) {
      funnel({x:x+w*.5+14,y:y+7},Object.keys(vessel.residue).length>0);
      tools.push("filter");
    }
    if (has("dropper") && !t?.dropperSource) {
      /* 滴管原来固定在容器口上方：液体少的容器（试纸判读、滴加酸碱）
         整支悬在杯口外几十像素，记录写「滴加」，画面上却像摆着一支闲置的滴管。
         尖端按液面定：有液体就停在液面上方 6px，没液体就伸到容器上部 1/3。
         dropper() 的尖端在 y+16，所以传进去的是「尖端坐标 - 16」。 */
      const surface = floor - liquid;
      const tip = liquid > 2 ? Math.min(floor - 6, surface - 6) : y + h * .32;
      dropper(x + w * .46 + 10, tip - 16);
      tools.push("dropper");
    }
    if (has("scale")) {
      box(x-22,floor+1,44,14,"#698984","#385d56",4);
      box(x-12,floor+5,24,6,"#c4d88c","#97aa64",1);
      if (readings?.text) {
        const result=readings.text.match(/质量分数\s*(\d+(?:\.\d+)?)%/)?.[1];
        ink.font="7px monospace";
        ink.fillStyle="#243e24";
        ink.textAlign="center";
        ink.fillText(result ? result+"%" : "读数",x,floor+11);
      }
      tools.push("scale");
    }
    if (has("ph")) {
      const point=readings?.text;
      const tint=point?.startsWith("酸性")?"#cc6546":point?.startsWith("碱性")?"#4679a6":"#d3b45f";
      line([[x+w*.38,y-14],[x+w*.22,floor-Math.max(6,liquid*.5)]],"#e4d6af",4);
      const tip=floor-Math.max(6,liquid*.5);
      line([[x+w*.22+2,tip-9],[x+w*.22,tip]],tint,4);
      tools.push("ph");
    }
    if (has("electrodes") || has("circuit")) {
      const split=w*.23;
      const powered=vessel.powered || Boolean(readings?.text.includes("指示灯亮"));
      for (const side of [-1,1]) {
        const at=x+side*split;
        line([[x+side*10,y-30],[at+side*10,y-19],[at,y-2],[at,floor-8]],side<0?"#a55a52":"#4a6779",2.3);
        if (has("electrodes")) {
          box(at-5,y+8,10,Math.max(10,h-23),"#edf7f655","#6a9791",3);
          const collected = side < 0 ? "hydrogen" : "oxygen";
          if (amount(vessel.electrodeGas,collected)) {
            ink.font = "8px sans-serif";
            ink.textAlign = "center";
            ink.fillStyle = "#244e48";
            ink.fillText(side < 0 ? "H₂" : "O₂",at,y+7);
          }
        }
      }
      box(x-16,y-38,32,13,"#43645d","#204139",3);
      if (powered) glow(x+7,y-32,9);
      disc(x+7,y-32,2.2,powered?"#ffd56b":"#a9b8ab");
      tools.push(has("electrodes")?"electrodes":"circuit");
    }
    if (has("splint")) {
      line([[x+w*.6+5,y-20],[x+4,y+3]],"#956d49",3);
      if (readings?.text.startsWith("带火星木条复燃")) flame(x+4,y+3,11,time);
      else disc(x+4,y+3,2,"#b56b39");
      tools.push("splint");
    }
    if (amount(vessel.contents,"wax")) {
      box(x-6,floor-28,12,23,"#f5eee0","#bdb09b",3);
      line([[x,floor-28],[x,floor-33]],"#4a3e34",1.5);
      if (vessel.burning) flame(x,floor-33,17,time);
      tools.push("candle");
    }
    if (vessel.shaded) {
      box(x-w*.43,y-4,w*.86,h+2,"#d5e8e552","#60847e",12);
      box(x-9,y-7,18,7,"#c6dcd5","#64877d",4);
      tools.push("cover");
    }
    if (amount(vessel.contents,"iron") || amount(vessel.contents,"copper")) {
      const metal=amount(vessel.contents,"iron")?"#79908e":"#b87a56";
      box(x-10,floor-19,20,8,metal,"#58665a",2);
      if (vessel.protected) box(x-12,floor-21,24,12,"#c6c18d56","#c6c18d",3);
      tools.push("metal");
    }
    if (vessel.type === "tube") {
      const up = y+h*.73;
      const right = x+w/2+7;
      line([[right+1,floor+6],[right+1,vessel.outlet!==null?y+5:up]],"#526966",2.5);
      line([[right+1,vessel.outlet!==null?y+10:up],[x+w*.27,vessel.outlet!==null?y+10:up]],"#7b9894",2.3);
      line([[right-8,floor+6],[right+9,floor+6]],"#526966",3);
      tools.push(vessel.outlet!==null?"clamp":"rack");
    }
    return tools;
  }

  function draw(now) {
    frame=undefined;
    if (!model && !tubeDraft) return;
    const origin=canvas.getBoundingClientRect(), dpr=Math.min(2,devicePixelRatio||1);
    const width=Math.round(origin.width*dpr), height=Math.round(origin.height*dpr);
    if (canvas.width!==width || canvas.height!==height) {canvas.width=width;canvas.height=height;}
    ink.setTransform(dpr,0,0,dpr,0,0);
    ink.clearRect(0,0,origin.width,origin.height);
    ink.lineCap="round";
    ink.lineJoin="round";
    const time=reduced.matches?0:now/1000;
    const vessels=(model?.vessels || []).filter(v=>!v.unsupported);
    const boxes=new Map(vessels.map(v=>[v.id,vesselBox(v,origin)]));
    const connections=[];
    let moving=false;
    const transfer=model?.transfer;
    const a=boxes.get(transfer?.source), b=boxes.get(transfer?.target);
    const signal=v=>WorldPhenomena.match(v).some(entry=>entry.visual==="bubbles");
    const drawn = model?.manualTubes || [];
    const byId = new Map(vessels.map(vessel=>[vessel.id,vessel.key]));
    for (const v of vessels) {
      const target=boxes.get(v.id);
      if (!target) continue;
      for (const [source,to,immersed] of [[v.gasThrough,v.id,true],[v.id,v.outlet,false]]) {
        if (drawn.some(tube=>tube.source===byId.get(source) && tube.target===byId.get(to))) continue;
        const left=boxes.get(source), right=boxes.get(to);
        if (!left || !right) continue;
        const flowing=signal(v);
        moving ||= flowing;
        connections.push({source,to,...gasPath(left,right,immersed,flowing,time)});
      }
    }
    for (const tube of drawn) {
      const connection = drawUserTube(tube,origin,vessels,time);
      if (connection) {
        connections.push(connection);
        moving ||= connection.flowing;
      }
    }
    drawTubeDraft(origin);
    const tools=[];
    for (const vessel of vessels) {
      const bounds=boxes.get(vessel.id);
      if (!bounds) continue;
      moving ||= vessel.stirring || vessel.warm || vessel.burning;
      const measurement=measurements[vessel.id];
      const reading=measurement?.time===model.elapsed ? measurement : null;
      const parts=rig(vessel,bounds,reading,transfer?.source===vessel.id && b ? {
        filterSource:transfer.kind==="filter",dropperSource:transfer.kind==="dropper"
      } : null,time);
      if (parts.length) tools.push({vessel:vessel.id,x:bounds.x,y:bounds.y,parts});
    }
    if (a && b) {
      const x=b.x,y=b.y-10;
      const receiving=vessels.find(v=>v.id===transfer.target);
      if (transfer.kind==="filter" && !receiving?.warm) {
        const source=vessels.find(v=>v.id===transfer.source);
        funnel(b,Object.values(source?.residue || {}).some(quantity=>quantity>0));
      }
      const animating=now-transferStart<1050 && Math.abs(model.elapsed-transfer.at)<=10;
      if (animating && transfer.kind==="dropper") dropper(x,y-11);
      if (animating && !receiving?.warm) {
        const from=transfer.kind==="pour"?[a.x,a.y+5]:[x,y+3];
        const to=[x,b.y+b.h*.31];
        if (transfer.kind==="filter") {
          line([[a.x,a.y+5],[a.x+(x-a.x)*.48,y-17],[x,b.y-23]],"#8fc3bf9b",1.8);
        }
        line([from,to],"#8fc3bf8c",transfer.kind==="pour"?3:1.2);
        for (let i=0;i<3;i++) {
          const t=(time*2+i/3)%1;
          disc(from[0]+(to[0]-from[0])*t,from[1]+(to[1]-from[1])*t,1.6,"#5faaa9");
        }
        moving=true;
      }
    }
    canvas.dataset.connections=JSON.stringify(connections);
    canvas.dataset.tools=JSON.stringify(tools);
    canvas.dataset.transfer=a&&b?JSON.stringify(transfer):"";
    if (moving && visible && !reduced.matches) refresh();
  }

  function refresh() {
    if ((model || tubeDraft) && frame===undefined) frame=requestAnimationFrame(draw);
  }

  new ResizeObserver(refresh).observe(stage);
  stage.addEventListener("pointermove",refresh,true);
  stage.addEventListener("scroll",refresh,{passive:true});
  new MutationObserver(refresh).observe(stage.querySelector("#sceneWorld"),{
    subtree:true,attributes:true,attributeFilter:["style"],childList:true
  });

  function update(next, readings={}) {
    model=next;
    measurements=readings;
    canvas.hidden=!next && !tubeDraft;
    const transferKey=next?.transfer && JSON.stringify(next.transfer);
    if (lastTransfer!==transferKey) {
      lastTransfer=transferKey;
      transferStart=performance.now();
    }
    if (!next) { delete canvas.dataset.connections; delete canvas.dataset.tools; delete canvas.dataset.transfer; }
    refresh();
  }
  update(null);
  function previewTube(draft) {
    tubeDraft = draft;
    canvas.hidden = !model && !draft;
    refresh();
  }
  return {update,previewTube};
}
