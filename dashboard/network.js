"use strict";

// All branches use vault backlinks. A spanning tree positions each area's notes;
// additional references appear as finer, crossing fibres.
function noteSeed(key) {
  let hash = 2166136261;
  for (const ch of key) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967296;
}
function layOutNetwork(nodes, edges) {
  if (!nodes.length) return [];
  const byId = new Map(nodes.map(n => [n.id, n]));
  const neighbors = new Map(nodes.map(n => [n.id, new Set()]));
  for (const [a,b] of edges) {
    neighbors.get(a).add(b);
    neighbors.get(b).add(a);
  }
  const root = nodes.find(n => n.kind === "root");
  if (root) root.world = [0,0,0];
  const groups = new Map();
  for (const n of nodes) {
    n.seed = noteSeed(n.id);
    if (n === root) continue;
    if (!groups.has(n.area)) groups.set(n.area, []);
    groups.get(n.area).push(n);
  }
  let angle = -Math.PI*.98;
  const weights = [...groups.values()].map(members => Math.sqrt(members.length));
  const total = weights.reduce((a,b)=>a+b,0);
  let groupIndex = 0;
  for (const members of groups.values()) {
    const span = Math.PI*2*weights[groupIndex++]/total;
    const middle = angle+span/2;
    const hub = members.find(n=>n.kind==="area") || members.reduce((a,b)=>a.degree>b.degree?a:b);
    hub.world = groups.size===1 && !root ? [0,0,0] : [.59*Math.cos(middle),.59*Math.sin(middle),.34*(hub.seed-.5)];
    hub.parentId = root?.id;
    const children = new Map(members.map(n=>[n.id,[]]));
    const seen = new Set([hub.id]), queue = [hub];
    for(let i=0;i<queue.length;i++) {
      const p=queue[i];
      for(const id of neighbors.get(p.id)) {
        const n=byId.get(id);
        if(n.area!==p.area || n===root || seen.has(id)) continue;
        seen.add(id);queue.push(n);children.get(p.id).push(n);n.parentId=p.id;
      }
    }
    for(const n of members) if(!seen.has(n.id)) children.get(hub.id).push(n);
    function weight(n) {
      n.mass = 1+children.get(n.id).reduce((s,ch)=>s+weight(ch),0);
      return Math.sqrt(n.mass);
    }
    weight(hub);
    function branch(parent, direction, aperture, depth) {
      const list=children.get(parent.id).sort((a,b)=>a.seed-b.seed);
      const sum=list.reduce((t,n)=>t+Math.sqrt(n.mass),0);
      let start=direction-aperture/2;
      for(const n of list) {
        const arc=aperture*Math.sqrt(n.mass)/sum;
        const a=start+arc*.5; start+=arc;
        const len=(.28+.29*n.seed+.10*Math.log1p(n.mass))*(depth===0?1:.8);
        n.world=[parent.world[0]+Math.cos(a)*len,parent.world[1]+Math.sin(a)*len,parent.world[2]*.5+.53*Math.sin(n.seed*39)];
        branch(n,a,Math.min(4.9,1.4+children.get(n.id).length*.31),depth+1);
      }
    }
    branch(hub,middle,groups.size===1?Math.PI*2:Math.min(4.5,span+1.55),0);
    angle+=span;
  }
  // Separate close terminals while retaining the shape of each branch.
  if(nodes.length<500) for(let step=0;step<18;step++){
    for(let i=0;i<nodes.length;i++) for(let j=0;j<i;j++){
      const a=nodes[i],b=nodes[j],dx=a.world[0]-b.world[0],dy=a.world[1]-b.world[1];
      const length=Math.max(.001,Math.hypot(dx,dy)),limit=.12;
      if(length>=limit)continue;
      const push=(limit-length)/length*.22;
      if(a!==root){a.world[0]+=dx*push;a.world[1]+=dy*push}
      if(b!==root){b.world[0]-=dx*push;b.world[1]-=dy*push}
    }
  }
  for(const axis of [0,1]){
    let lo=Infinity,hi=-Infinity;
    for(const n of nodes){lo=Math.min(lo,n.world[axis]);hi=Math.max(hi,n.world[axis])}
    const mid=(lo+hi)/2,extent=Math.max(.52,(hi-lo)/2);
    for(const n of nodes)n.world[axis]=(n.world[axis]-mid)/extent;
  }
  const pairs=new Map();
  for(const [s,t] of edges){
    const key=JSON.stringify([s,t].sort());
    if(pairs.has(key)){pairs.get(key).count++;continue}
    let a=byId.get(s),b=byId.get(t);
    if(a.parentId===b.id || (b.parentId!==a.id && b.degree>a.degree)) [a,b]=[b,a];
    pairs.set(key,{key,a,b,count:1,trunk:b.parentId===a.id,seed:noteSeed(key)});
  }
  // Nearby targets share the proximal portion of their source's axon.
  const bundles=new Map();
  for(const p of pairs.values()){
    if(!p.trunk||p.a.degree<5)continue;
    const [ax,ay]=p.a.world,[bx,by]=p.b.world;
    const sector=Math.round(Math.atan2(by-ay,bx-ax)/(Math.PI/3));
    const key=JSON.stringify([p.a.id,(sector+6)%6]);
    if(!bundles.has(key))bundles.set(key,[]);
    bundles.get(key).push(p);
  }
  for(const members of bundles.values()){
    if(members.length<2)continue;
    const anchor=members[0].a.world;
    const junction=anchor.map((coord,k)=>coord+.48*members.reduce((sum,p)=>sum+p.b.world[k]-coord,0)/members.length);
    for(const p of members)p.junction=junction;
  }
  return [...pairs.values()].sort((a,b)=>Number(a.trunk)-Number(b.trunk));
}

const sphereTextures = new Map();

// Shade a unit sphere once per area. Drawing the cached texture keeps the
// highlight and reflected rim crisp at every projected size and pixel ratio.
function sphereTexture(color) {
  if (sphereTextures.has(color)) return sphereTextures.get(color);
  const image = document.createElement("canvas");
  const diameter = 96;
  image.width = image.height = diameter;
  const ctx = image.getContext("2d");
  const pixels = ctx.createImageData(diameter, diameter);
  const base = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  for (let y = 0; y < diameter; y++) {
    for (let x = 0; x < diameter; x++) {
      const nx = (2*x + 1)/diameter - 1, ny = (2*y + 1)/diameter - 1;
      const radius = Math.hypot(nx, ny);
      if (radius >= 1) continue;
      const nz = Math.sqrt(1 - radius*radius);
      const diffuse = Math.max(0, -.50*nx - .63*ny + .59*nz);
      const gloss = Math.pow(Math.max(0, -.28*nx - .35*ny + .894*nz), 32);
      const rim = Math.pow(1 - nz, 2.5);
      const i = 4*(y*diameter + x);
      for (let k = 0; k < 3; k++) {
        pixels.data[i+k] = base[k]*(.24 + .76*diffuse + .26*rim) + 98*gloss;
      }
      pixels.data[i+3] = 255*Math.min(1, (1-radius)*diameter/2);
    }
  }
  ctx.putImageData(pixels,0,0);
  sphereTextures.set(color,image);
  return image;
}

function renderNotes(chart, progress) {
  const {ctx:c,width:w,height:h,zoom,pan}=chart;
  const neural=chart.view==="Neural", timeline=chart.view==="Timeline";
  const focus=chart.hover||chart.active, lit=new Set([focus]);
  const yaw=chart.angle+.055*Math.sin(chart.phase*.28), pitch=chart.pitch;
  const ca=Math.cos(yaw),sa=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const scaleY=Math.min(h*.365,w*.46),scaleX=Math.min(w*(w<480?.36:.398),h*.77);
  const unit=scaleY*zoom, aspect=scaleX/scaleY;
  const project=([x,y,z])=>{
    const side=x*aspect*ca-z*sa,forward=x*aspect*sa+z*ca;
    const depth=forward*cp-y*sp,scale=3.8/(3.8-depth);
    return [chart.cx+pan[0]+side*unit*scale,chart.cy+pan[1]+(y*cp+forward*sp)*unit*scale,depth,scale];
  };
  const source=chart.transition;
  const blend=(old,value)=>old+(value-old)*progress;
  // Calculate the destination in its own camera, then blend from the actual
  // displayed frame. Picking, labels and links all use these same positions.
  for(const n of chart.nodes){
    const [x,y,depth,scale]=neural?project(n.world):[
      chart.cx+pan[0]+n.u*chart.radius*zoom,
      chart.cy+pan[1]+n.v*chart.radius*zoom,0,1
    ];
    const size=Math.max(3,(n.kind==="root"?11:n.kind==="area"?8.5:4.1+Math.min(3.6,Math.sqrt(n.degree)*.7))*scale*Math.sqrt(zoom));
    const label=Number(chart.names||n.id===focus||(!timeline&&(n.kind==="area"||n.kind==="root"||(neural&&zoom>=.65&&n.degree>=11))));
    const old=source?.notes.get(n.id);
    n.x=old?blend(old.x,x):x;
    n.y=old?blend(old.y,y):y;
    n.depth=old?blend(old.depth,depth):depth;
    n.size=old?blend(old.size,size):size;
    n.labelAlpha=old?blend(old.labelAlpha,label):label;
    n.targetX=x;n.targetY=y;
  }
  for(const {a,b} of chart.fibres)if(a.id===focus||b.id===focus){lit.add(a.id);lit.add(b.id)}
  c.lineCap="round";
  for(const fibre of chart.fibres){
    const {a,b,seed,trunk,junction}=fibre;
    const ax=a.targetX,ay=a.targetY,bx=b.targetX,by=b.targetY,dx=bx-ax,dy=by-ay;
    const bend=neural?(seed-.5)*(trunk?.30:.23):0;
    const [jx,jy]=neural&&junction?project(junction):[ax+dx*.46-dy*bend,ay+dy*.46+dx*bend];
    const turn=neural?.18:0;
    const selected=focus===a.id||focus===b.id;
    const curve=[
      ax+(jx-ax)*.38-(jy-ay)*turn,ay+(jy-ay)*.38+(jx-ax)*turn,jx,jy,
      bx-(bx-jx)*.33+(by-jy)*bend,by-(by-jy)*.33-(bx-jx)*bend,
      timeline?0:selected?.94:focus?.085:neural&&trunk?.72:.24
    ];
    const old=source?.curves.get(fibre.key);
    fibre.screen=old?curve.map((v,i)=>blend(old[i],v)):curve;
    const [x1,y1,mx,my,x2,y2,alpha]=fibre.screen;
    if(alpha<=0)continue;
    c.strokeStyle=colorOf(a);c.globalAlpha=alpha;
    c.lineWidth=Math.max(.65,(selected?2:trunk?1.25:.75)*Math.sqrt(zoom));
    c.beginPath();c.moveTo(a.x,a.y);c.quadraticCurveTo(x1,y1,mx,my);c.quadraticCurveTo(x2,y2,b.x,b.y);c.stroke();
    if(neural&&!focus&&chart.motion&&trunk&&seed>.74){
      const u=(chart.phase*.22+seed*7)%1,first=u<.5,t=(u*2)%1,s=1-t;
      const x=s*s*(first?a.x:mx)+2*s*t*(first?x1:x2)+t*t*(first?mx:b.x);
      const y=s*s*(first?a.y:my)+2*s*t*(first?y1:y2)+t*t*(first?my:b.y);
      c.fillStyle="#fff4cf";c.globalAlpha=.8*Math.sin(Math.PI*u)*progress;
      c.beginPath();c.arc(x,y,1.6*Math.sqrt(zoom),0,TAU);c.fill();
    }
  }
  const sorted=[...chart.nodes].sort((a,b)=>a.depth-b.depth);
  for(const n of sorted){
    const ink=n.kind==="root"?"#fbcd83":colorOf(n),r=n.size;
    c.globalAlpha=focus&&!lit.has(n.id)?.26:1;
    c.drawImage(sphereTexture(ink),n.x-r,n.y-r,2*r,2*r);
    if(n.id===focus){
      c.strokeStyle=ink;c.lineWidth=1;c.beginPath();c.arc(n.x,n.y,r+4,0,TAU);c.stroke();
    }
  }
  const occupied=[];
  const labels=sorted.filter(n=>n.labelAlpha>.01);
  labels.sort((a,b)=>Number(b.id===focus)-Number(a.id===focus)||b.labelAlpha-a.labelAlpha||b.degree-a.degree);
  for(const n of labels){
    const major=n.kind==="root"||n.kind==="area",tx=n.x+n.size+6,ty=n.y-3;
    c.font=major?'500 13px "Helvetica Neue",sans-serif':'10px Menlo,monospace';c.textAlign="left";
    const tw=c.measureText(n.label).width,box=[tx-2,ty-12,tx+tw+2,ty+3];
    if(box[2]>w||occupied.some(b=>box[0]<b[2]&&box[2]>b[0]&&box[1]<b[3]&&box[3]>b[1]))continue;
    occupied.push(box);c.globalAlpha=n.labelAlpha*(focus&&!lit.has(n.id)?.36:1);
    c.lineWidth=3.6;c.strokeStyle="#101516";c.strokeText(n.label,tx,ty);
    c.fillStyle=major?"#f3efe3":"#c2c7bf";c.fillText(n.label,tx,ty);
  }
  c.globalAlpha=1;
  if(!chart.nodes.length){c.textAlign="center";c.font="14px sans-serif";c.fillStyle="#cecfc3";c.fillText("No notes match these filters.",w/2,h/2)}
}
