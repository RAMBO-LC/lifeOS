"use strict";
const TAU = Math.PI * 2;
const SETTINGS = {fps: 30, transitionMs: 640, iterations: 80, maxZoom: 5, minZoom: .4, maxPixels: 5000000};
const PALETTE = {"Projects":"#83b6ff","Design studio":"#cab0ff","Personal":"#a4d77b","Learning":"#6cddd3","System":"#ecae78"};
const colorOf = n => PALETTE[n.area] || "#ddbb7e";
const layouts = ["Rings","Circle","Areas","Links","Timeline","Neural"];
const polar = (a, r, stretch=1) => [Math.cos(a)*r*stretch,Math.sin(a)*r];
const layer = n => ({root:0,skill:1,area:2,note:2,project:2,memory:2,template:2,routine:3,run:3,app:4}[n.kind] ?? 2);
const dayOf = n => n.kind==="run" && n.date ? n.date : new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Kolkata"}).format(n.changed*1000);
class Atlas {
  constructor(canvas, pick) {
    this.canvas=canvas; this.ctx=canvas.getContext("2d"); this.pick=pick;
    this.view="Neural"; this.active=""; this.hover=""; this.area=""; this.kind="";
    this.zoom=1; this.pan=[0,0]; this.angle=0; this.pitch=.08; this.phase=0; this.motion=!matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.names=false; this.nodes=[]; this.edges=[]; this.frame=0; this.last=0; this.transition=null;
    this.reduced=matchMedia("(prefers-reduced-motion: reduce)");
    this.reduced.addEventListener("change",e=>{this.motion=!e.matches;this.flight=null;this.transition=null;controls();this.draw()});
    new ResizeObserver(()=>this.layout()).observe(canvas);
    canvas.addEventListener("wheel",e=>{
      e.preventDefault();this.flight=null;
      const bounds=canvas.getBoundingClientRect(), x=e.clientX-bounds.left-this.cx,y=e.clientY-bounds.top-this.cy;
      const units=e.deltaMode===1?16:e.deltaMode===2?this.height:1;
      this.setZoom(this.zoom*Math.exp(-e.deltaY*units*.0015),x,y);
    },{passive:false});
    const pointers=new Map();
    const beginDrag=(x,y,moved)=>({x,y,px:this.pan[0],py:this.pan[1],angle:this.angle,pitch:this.pitch,moved});
    const pinch=()=>{
      const [a,b]=pointers.values(),box=canvas.getBoundingClientRect();
      return {distance:Math.hypot(a.x-b.x,a.y-b.y),x:(a.x+b.x)/2-box.left-this.cx,y:(a.y+b.y)/2-box.top-this.cy};
    };
    canvas.onpointerdown=e=>{
      if(e.button!==0||pointers.size>=2)return;
      this.flight=null;this.hover="";document.querySelector("#tooltip").hidden=true;
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId);
      if(pointers.size===2)this.pinch=pinch();
      else this.drag=beginDrag(e.clientX,e.clientY,false);
    };
    canvas.onpointermove=e=>{
      if(pointers.size&&!pointers.has(e.pointerId))return;
      if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(this.pinch){
        const next=pinch(),prev=this.pinch;this.pinch=next;
        this.setZoom(this.zoom*next.distance/Math.max(1,prev.distance),prev.x,prev.y,next.x,next.y);
        return;
      }
      if(this.drag){const dx=e.clientX-this.drag.x,dy=e.clientY-this.drag.y;
        if(Math.abs(dx)+Math.abs(dy)>3)this.drag.moved=true;
        if(this.view==="Neural"){
          this.angle=this.drag.angle+dx*.007;
          this.pitch=Math.max(-1.35,Math.min(1.35,this.drag.pitch+dy*.006));
        }
        else this.pan=[this.drag.px+dx,this.drag.py+dy];
        this.draw();return}
      const n=this.hit(e); this.hover=n?.id||""; canvas.style.cursor=n?"pointer":"grab";
      const tip=document.querySelector("#tooltip");tip.hidden=!n;
      if(n){tip.textContent=n.label;tip.style.left=Math.max(0,Math.min(e.offsetX+10,this.width-tip.offsetWidth-4))+"px";tip.style.top=Math.max(2,e.offsetY-25)+"px"}
      this.draw();
    };
    const release=(e,cancelled)=>{
      if(!pointers.delete(e.pointerId))return;
      if(!cancelled&&!this.pinch&&this.drag&&!this.drag.moved){const n=this.hit(e);if(n)this.pick(n)}
      this.pinch=null;
      const remaining=pointers.values().next().value;
      this.drag=remaining?beginDrag(remaining.x,remaining.y,true):null;this.last=0;this.draw();
    };
    canvas.onpointerup=e=>release(e,false);
    canvas.onpointercancel=canvas.onlostpointercapture=e=>release(e,true);
    canvas.onpointerleave=()=>{this.hover="";document.querySelector("#tooltip").hidden=true;this.draw()};
  }
  setZoom(value,x=0,y=0,toX=x,toY=y){
    if(!this.width)return;
    this.flight=null;
    const zoom=Math.min(SETTINGS.maxZoom,Math.max(SETTINGS.minZoom,value)),ratio=zoom/this.zoom;
    this.pan=[toX-(x-this.pan[0])*ratio,toY-(y-this.pan[1])*ratio];
    if(zoom<1){
      // At overview scale keep the graph centre inside the visible field.
      this.pan=this.pan.map((v,i)=>{
        const limit=(i?this.height:this.width)*.40*zoom;
        return Math.max(-limit,Math.min(limit,v));
      });
    }
    this.zoom=zoom;this.draw();
  }
  hit(e){
    const box=this.canvas.getBoundingClientRect(),x=e.clientX-box.left,y=e.clientY-box.top;
    const nearby=this.nodes.map(n=>({n,d:Math.hypot(n.x-x,n.y-y)}))
      .filter(({n,d})=>d<Math.max(n.size+5,9));
    const inside=nearby.filter(({n,d})=>d<=n.size);
    if(inside.length)return inside.sort((a,b)=>b.n.depth-a.n.depth||a.d-b.d)[0].n;
    return nearby.sort((a,b)=>a.d-b.d)[0]?.n;
  }
  setData(data){this.data=data;this.layout()}
  changeView(view){
    if(view===this.view)return;
    let transition=null;
    if(!this.reduced.matches && this.nodes.length && this.width && this.height){
      // Retarget a running transition from its last painted state.
      const guides=document.createElement("canvas");
      guides.width=this.canvas.width;guides.height=this.canvas.height;
      const ctx=guides.getContext("2d");
      ctx.setTransform(this.ctx.getTransform());
      this.drawBackdrop(ctx,this.progress??1);
      transition={
        start:null,guides,
        notes:new Map(this.nodes.map(({id,x,y,depth,size,labelAlpha})=>[id,{x,y,depth,size,labelAlpha}])),
        curves:new Map(this.fibres.map(f=>[f.key,f.screen]))
      };
    }
    this.view=view;this.hover="";document.querySelector("#tooltip").hidden=true;
    this.reset(transition);
  }
  reset(transition=null){this.transition=transition;this.flight=null;this.pan=[0,0];this.zoom=1;this.angle=0;this.pitch=.08;this.last=0;this.layout()}
  layout(){
    if(!this.data)return;
    this.width=this.canvas.clientWidth;this.height=this.canvas.clientHeight;if(!this.width||!this.height)return;
    const ratio=Math.min(2,devicePixelRatio||1,Math.sqrt(SETTINGS.maxPixels/(this.width*this.height)));
    const pixelsWide=Math.round(this.width*ratio),pixelsHigh=Math.round(this.height*ratio);
    if(this.canvas.width!==pixelsWide)this.canvas.width=pixelsWide;
    if(this.canvas.height!==pixelsHigh)this.canvas.height=pixelsHigh;
    this.ctx.setTransform(ratio,0,0,ratio,0,0);
    this.cx=this.width/2;this.cy=this.height*.54;
    this.radius=Math.min(this.width*.41,this.height*.37);
    this.stretch=Math.min(1.65,(this.width*.41)/this.radius);
    // Layout switches and resizes reuse the same note objects and topology.
    if(this.graphData!==this.data||this.graphArea!==this.area||this.graphKind!==this.kind){
      this.nodes=this.data.nodes.filter(n=>(!this.area||n.area===this.area)&&(!this.kind||n.kind===this.kind)).map(n=>({...n,degree:0}));
      this.byId=new Map(this.nodes.map(n=>[n.id,n]));
      this.edges=this.data.edges.filter(([a,b])=>this.byId.has(a)&&this.byId.has(b));
      for(const [a,b] of this.edges){this.byId.get(a).degree++;this.byId.get(b).degree++}
      this.fibres=layOutNetwork(this.nodes,this.edges);
      this.graphData=this.data;this.graphArea=this.area;this.graphKind=this.kind;
    }
    this.cy=this.view==="Neural"?this.height*.50:this.height*.54;
    if(this.view==="Neural"){
      this.draw();
      return;
    }
    const groups=new Map();
    for(const n of this.nodes){
      const key=this.view==="Rings"?layer(n):n.area;
      if(!groups.has(key))groups.set(key,[]);groups.get(key).push(n);
    }
    const nAll=this.nodes.length, keys=[...groups.keys()];
    this.days=[...new Set(this.nodes.map(dayOf))].sort();
    const totals=new Map();
    if(this.view==="Timeline")for(const n of this.nodes){
      const key=dayOf(n)+(n.kind==="run"?"run":"file");
      totals.set(key,(totals.get(key)||0)+1);
    }
    const dates=new Map(), ordered=[...this.nodes].sort((a,b)=>a.area.localeCompare(b.area)||a.label.localeCompare(b.label));
    for(const [i,n] of ordered.entries()){
      const key=this.view==="Rings"?layer(n):n.area,members=groups.get(key), pos=members.indexOf(n);
      const a=TAU*i/Math.max(1,nAll)-Math.PI/2;
      const groupAngle=TAU*keys.indexOf(key)/keys.length-.8;
      let xy;
      if(this.view==="Rings"){
        const radius=[0,.29,.60,.83,1][layer(n)];
        xy=polar(TAU*pos/members.length-Math.PI/2+.21*layer(n),radius,this.stretch);
      } else if(this.view==="Circle"){xy=polar(a,1,this.stretch)}
      else if(this.view==="Areas"){
        const c=polar(groupAngle,.68,this.stretch),s=polar(pos*2.39996,n.kind==="area"?0:.12+.15*Math.sqrt(pos/members.length));
        xy=n.kind==="root"?[0,0]:[c[0]+s[0],c[1]+s[1]];
      } else if(this.view==="Timeline"){
        const day=dayOf(n),lane=(n.kind==="run"?"run":"file"), k=day+lane, slot=dates.get(k)||0;dates.set(k,slot+1);
        const dayX=this.timeX(day);
        xy=[dayX+((slot%7)-3)*.072,(lane==="run"?-.54:.18)+Math.floor(slot/7)*Math.min(.105,.75/Math.max(1,Math.ceil(totals.get(k)/7)-1))];
      } else xy=polar(a,.66+(i%3)*.11,this.stretch);
      [n.u,n.v]=xy;
    }
    if(this.view==="Links")this.relax();
    this.draw();
  }
  timeX(day){
    const first=Date.parse(this.days[0]),last=Date.parse(this.days[this.days.length-1]);
    return first===last ? 0 : ((Date.parse(day)-first)/(last-first)*2-1)*this.stretch*.85;
  }
  relax(){
    const ns=this.nodes;if(ns.length>450)return;
    for(let tick=0;tick<SETTINGS.iterations;tick++){
      const rate=.8*(1-tick/SETTINGS.iterations)+.1;
      const push=ns.map(n=>[-n.u*.008,-n.v*.008]);
      for(let i=0;i<ns.length;i++)for(let j=0;j<i;j++){
        const dx=ns[i].u-ns[j].u,dy=ns[i].v-ns[j].v,dist=Math.max(.005,dx*dx+dy*dy);
        const k=.0027/dist;push[i][0]+=dx*k;push[i][1]+=dy*k;push[j][0]-=dx*k;push[j][1]-=dy*k;
      }
      for(const [a,b] of this.edges){
        const s=this.byId.get(a),t=this.byId.get(b),dx=(t.u-s.u)*.032,dy=(t.v-s.v)*.032;
        s.u+=dx;s.v+=dy;t.u-=dx;t.v-=dy;
      }
      ns.forEach((n,i)=>{n.u+=push[i][0]*rate;n.v+=push[i][1]*rate});
    }
    const ext=Math.max(1,...ns.map(n=>Math.max(Math.abs(n.u)/this.stretch,Math.abs(n.v))));
    ns.forEach(n=>{n.u/=ext;n.v/=ext});
  }
  fly(n){
    const p=this.byId.get(n.id);if(!p)return;
    const x=(p.targetX-this.cx-this.pan[0])/this.zoom,y=(p.targetY-this.cy-this.pan[1])/this.zoom;
    const target=[-x*1.7,-y*1.7];
    if(this.view==="Neural"&&this.motion&&!this.reduced.matches){
      this.flight={start:performance.now(),pan:this.pan.slice(),zoom:this.zoom,target};
    }else{this.zoom=1.7;this.pan=target}
    this.draw();
  }
  drawBackdrop(c,progress){
    c.save();
    if(this.transition&&progress<1){
      c.globalAlpha=1-progress;
      c.drawImage(this.transition.guides,0,0,this.width,this.height);
    }
    if(this.view!=="Neural"&&progress>0){
      c.globalAlpha=progress;
      this.drawGuides(c);
    }
    c.restore();
  }
  drawGuides(c){
    const w=this.width,h=this.height,r=this.radius*this.zoom,ox=this.cx+this.pan[0],oy=this.cy+this.pan[1];
    c.fillStyle="#95a6aa24";
    for(let y=10;y<h;y+=19)for(let x=10;x<w;x+=19)c.fillRect(x,y,1,1);
    const line=(x,y,x2,y2)=>{c.beginPath();c.moveTo(x,y);c.lineTo(x2,y2);c.stroke()};
    c.font="9px Menlo, monospace";c.textAlign="center";c.lineWidth=1;
    if(["Rings","Circle"].includes(this.view)){
      const radii=this.view==="Rings"?[.29,.60,.83,1]:[1];
      for(const scale of radii){c.strokeStyle=scale===1?"#b0a69665":"#b0a69649";c.beginPath();c.ellipse(ox,oy,r*scale*this.stretch,r*scale,0,0,TAU);c.stroke()}
      if(this.view==="Rings"){
        for(let i=0;i<120;i++){const a=i*TAU/120,len=i%5===0?.039:.016;
          c.strokeStyle=i%5===0?"#c9b19b85":"#bea18755";line(ox+Math.cos(a)*r*this.stretch*1.04,oy+Math.sin(a)*r*1.04,ox+Math.cos(a)*r*this.stretch*(1.04+len),oy+Math.sin(a)*r*(1.04+len))}
        c.fillStyle="#c5b5a3";c.textAlign="left";
        for(const [i,label] of ["SKILLS","MEMORY","ROUTINES","APPS"].entries()){
          const scale=radii[i],a=-.84;c.fillText(label,ox+Math.cos(a)*r*this.stretch*scale+4,oy+Math.sin(a)*r*scale-4)}
      }
    }else if(this.view==="Timeline"){
      for(const [i,d] of this.days.entries()){
        const x=ox+this.timeX(d)*r;
        c.strokeStyle="#828e8e55";line(x,oy-r*.8,x,oy+r*.9);
        c.fillStyle="#c1c5bd";if(this.days.length<8||i%Math.ceil(this.days.length/7)===0)c.fillText(d,x,oy-r*.82);
      }
      c.textAlign="left";c.fillStyle="#aaa99f";c.fillText("ROUTINE RUNS",12,oy-r*.63);c.fillText("NOTE CHANGES",12,oy+r*.08);
    }
  }
  draw(){
    cancelAnimationFrame(this.frame);
    if(!this.width||!this.height)return;
    const now=performance.now(), focus=this.hover||this.active;
    if(this.flight){
      const f=this.flight,t=Math.min(1,(now-f.start)/440),ease=1-(1-t)**3;
      this.zoom=f.zoom+(1.7-f.zoom)*ease;
      this.pan=f.pan.map((v,i)=>v+(f.target[i]-v)*ease);
      if(t===1)this.flight=null;
    }
    if(this.reportedZoom!==this.zoom){this.reportedZoom=this.zoom;this.onZoom?.(this.zoom)}
    this.progress=1;
    if(this.transition){
      this.transition.start??=now;
      const t=Math.min(1,(now-this.transition.start)/SETTINGS.transitionMs);
      this.progress=t*t*(3-2*t);
      if(t===1)this.transition=null;
    }
    this.ctx.clearRect(0,0,this.width,this.height);
    this.drawBackdrop(this.ctx,this.progress);
    renderNotes(this,this.progress);
    if(document.hidden){this.last=0;return}
    if(this.transition||this.flight){
      this.frame=requestAnimationFrame(()=>this.draw());
      this.last=0;return;
    }
    if(this.view!=="Neural"||!this.nodes.length||!this.motion||this.drag||focus){this.last=0;return}
    if(!this.last)this.last=now;
    const tick=time=>{
      if(document.hidden){this.last=0;return}
      const dt=time-this.last;
      if(dt<1000/SETTINGS.fps-1){this.frame=requestAnimationFrame(tick);return}
      this.phase+=Math.min(dt,80)/1000;
      this.last=time;this.draw();
    };
    this.frame=requestAnimationFrame(tick);
  }
}
