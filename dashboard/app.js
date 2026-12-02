"use strict";
const $ = selector=>document.querySelector(selector);
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e};
const button=(text,fn,cls)=>{const b=el("button",text,cls);b.onclick=fn;return b};
const chart=new Atlas($("#canvas"),showNote);
const captions={Neural:"Drag to rotate · Scroll to zoom",Rings:"Workspace layers",Circle:"References across the vault",Areas:"Notes by area",Links:"Notes by connection",Timeline:"Runs and edits by date"};
let data,byId,lastVersion,selected,finderMode="notes",refreshing=false;
if(new URLSearchParams(location.search).has("embed"))document.body.classList.add("embedded");
const folderBridge=window.webkit?.messageHandlers?.openFolder;
if(folderBridge){
  $("#open-folder").hidden=false;
  $("#open-folder").onclick=()=>folderBridge.postMessage("open");
}
function option(label,value,select){
  const item=button(label,()=>select(value));item.dataset.value=value;return item;
}
function press(group,value){
  for(const item of $(group).children)item.setAttribute("aria-pressed",item.dataset.value===value);
}
for(const name of ["Neural",...layouts.filter(v=>v!=="Neural")]){
  $("#views").append(option(name,name,view=>{chart.changeView(view);controls()}));
}
function toggleFilters(open){
  $("#filters").hidden=!open;$("#filter-toggle").setAttribute("aria-expanded",open);
}
$("#filter-toggle").onclick=()=>toggleFilters($("#filters").hidden);
function filterBy(area,kind){
  chart.area=area;chart.kind=kind;clearNote();chart.reset();controls();
}
$("#reset-filters").onclick=()=>filterBy("","");
chart.onZoom=zoom=>{
  $("#zoom-level").textContent=Math.round(zoom*100)+"%";
  $("#zoom-in").disabled=zoom>=SETTINGS.maxZoom;
  $("#zoom-out").disabled=zoom<=SETTINGS.minZoom;
};
function controls(){
  const neural=chart.view==="Neural";
  $("#map-title").textContent=neural?"Neural map":chart.view;
  press("#views",chart.view);
  $("#names").setAttribute("aria-pressed",chart.names);
  $("#motion").hidden=!neural;
  $("#motion").setAttribute("aria-pressed",chart.motion);
  $("#motion").textContent=chart.motion?"Pause":"Play";
  $("#motion").title=chart.motion?"Pause network animation":"Play network animation";
  $("#map-caption").textContent=captions[chart.view];
  press("#area-menu",chart.area);press("#legend",chart.area);press("#kind",chart.kind);
  const filters=Number(Boolean(chart.area))+Number(Boolean(chart.kind));
  $("#filter-toggle").textContent=filters?"Filters · "+filters:"Filters";
  $("#reset-filters").disabled=!filters;
  if(data){
    const notes=chart.nodes.length,links=chart.edges.length;
    $("#counts").textContent=notes+" "+(notes===1?"note":"notes")+" / "+links+" "+(links===1?"link":"links");
  }
}
const directoryToggle=$("#directory-toggle");
function toggleDirectory(open){
  $("#directory").classList.toggle("open",open);
  directoryToggle.setAttribute("aria-expanded",open);
  if(!open&&$("#directory").contains(document.activeElement))directoryToggle.focus();
}
directoryToggle.onclick=()=>toggleDirectory(directoryToggle.getAttribute("aria-expanded")!=="true");
document.addEventListener("pointerdown",e=>{
  if(!e.target.closest("#filters,#filter-toggle"))toggleFilters(false);
  if(!e.target.closest("#directory,#directory-toggle"))toggleDirectory(false);
});
function placeInspector(){
  const dock=matchMedia("(min-width:701px)").matches&&!document.body.classList.contains("embedded")&&!document.fullscreenElement&&!$("#atlas").classList.contains("expanded");
  const target=dock?$("#inspection"):$("#stage");
  if($("#detail").parentElement!==target)target.append($("#detail"));
  $(".today-sheet").hidden=Boolean(dock&&selected);
}
window.addEventListener("resize",placeInspector);
document.addEventListener("fullscreenchange",placeInspector);
function clearNote(){selected=null;placeInspector();chart.active="";$("#detail").hidden=true;chart.draw()}
function choose(n,fly=false){
  if((chart.area&&chart.area!==n.area)||(chart.kind&&chart.kind!==n.kind)){chart.area="";chart.kind="";chart.reset();controls()}
  showNote(n);if(fly)chart.fly(n);
  if(!matchMedia("(min-width:701px)").matches && $("#stage").getBoundingClientRect().bottom<80)
    $("#stage").scrollIntoView({block:"center",behavior:chart.reduced.matches?"instant":"smooth"});
}
function showNote(n){
  selected=n.id;placeInspector();toggleDirectory(false);chart.active=n.id;chart.draw();
  const card=$("#detail");card.hidden=false;card.replaceChildren();
  const dismiss=button("×",clearNote,"dismiss");dismiss.setAttribute("aria-label","Close note details");
  const count=data.edges.filter(e=>e.includes(n.id)).length;
  card.append(dismiss,el("small",n.area+" / "+n.kind+" · "+count+" links"),el("h3",n.label),el("p",n.summary||"Open the note to read it."),el("small",n.id));
  const row=el("div",null,"actions"),open=el("a","Open in Obsidian ↗","primary");open.href=n.uri;
  const copy=button("Copy path",async()=>{try{await navigator.clipboard.writeText(n.path);copy.textContent="Copied"}catch{window.prompt("Copy this file path",n.path)}});
  row.append(open,copy,button("Focus",()=>chart.fly(n)));card.append(row);
  const linked=new Set(data.edges.filter(e=>e.includes(n.id)).map(([a,b])=>a===n.id?b:a));
  if(linked.size){
    const related=el("details");related.open=card.parentElement.id==="inspection";related.append(el("summary",linked.size+" connected notes"));
    for(const id of linked){const dest=byId.get(id);related.append(button(dest.label,()=>choose(dest,true),"connection"))}
    card.append(related);
  }
}
function fillSidebar(){
  const actions=$("#tasks");actions.replaceChildren();
  $("#task-count").textContent=data.tasks.length;
  for(const t of data.tasks.slice(0,4)){
    const n=byId.get(t.source);const b=button(t.text,()=>choose(n,true),"task");
    b.dataset.overdue=Boolean(t.due&&t.due<data.today);
    const due=t.due?(t.due<data.today?"Overdue · ":"Due ")+t.due+" · ":"";
    b.append(el("span",due+n.label,"task-meta"));actions.append(b);
  }
  if(data.tasks.length>4)actions.append(button("Show all "+data.tasks.length+" actions",()=>openFinder("tasks"),"text-link"));
  if(!data.tasks.length)actions.append(el("p","No open tasks.","empty"));
  const list=$("#routines");list.replaceChildren();
  for(const n of data.nodes.filter(n=>n.kind==="routine")){
    const run=data.nodes.find(x=>x.kind==="run"&&x.date===data.today&&x.routine===n.label);
    const b=button(n.label,()=>choose(run||n,true),"run");
    b.append(el("span",run?"Logged today":n.cadence||"On demand","run-meta"));list.append(b);
  }
  if(!list.childElementCount)list.append(el("p","No routines.","empty"));
  $("#health").classList.toggle("has-issues",data.issues.length>0);
  $("#health").replaceChildren(el("p",data.issues.length?data.issues.length+" items need attention.":"All checked links resolve."));
  for(const i of data.issues)$("#health").append(el("p",i));

}
function fillLegend(){
  const counts=new Map();for(const n of data.nodes)counts.set(n.area,(counts.get(n.area)||0)+1);
  const choices=el("div"),menu=$("#area-menu");menu.replaceChildren();
  for(const area of ["",...counts.keys()]){
    const b=option("",area,value=>{filterBy(value,chart.kind);toggleDirectory(false)});
    const mark=el("i");mark.style.background=area?colorOf({area}):"#556253";b.append(mark);
    b.append(el("span",area||"All areas"),el("small",area?counts.get(area):data.nodes.length));
    menu.append(option(area||"All areas",area,value=>filterBy(value,chart.kind)));choices.append(b);
  }
  $("#legend").replaceChildren(...choices.childNodes);
  const recent=[...data.nodes].sort((a,b)=>b.changed-a.changed).slice(0,5);
  $("#recent").replaceChildren(...recent.map(n=>button(n.label,()=>choose(n,true),"recent-note")));
  const kinds=["",...new Set(data.nodes.map(n=>n.kind).sort())];
  $("#kind").replaceChildren(...kinds.map(kind=>option(kind||"All types",kind,value=>filterBy(chart.area,value))));
}
function results(){
  if(!data)return;
  const query=$("#query").value.toLowerCase().trim(),matches=$("#matches");matches.replaceChildren();
  const tasks=finderMode==="tasks";
  const entries=tasks?data.tasks.map(t=>({note:byId.get(t.source),title:t.text,detail:[byId.get(t.source)?.label,t.due].filter(Boolean).join(" · ")})):
    data.nodes.map(n=>({note:n,title:n.label,detail:n.id}));
  for(const {note,title,detail} of entries){
    if(!note||![title,detail,tasks?"":note.summary].join(" ").toLowerCase().includes(query))continue;
    const b=button(title,()=>{$("#finder").close();choose(note,true)},"result");b.append(el("small",detail));matches.append(b);
  }
  if(!matches.childElementCount)matches.append(el("p",tasks?"No matching actions.":"No matching notes.","empty"));
}
function openFinder(mode){
  finderMode=mode;
  const query=$("#query"),label=mode==="tasks"?"Search actions":"Search notes";
  query.value="";query.placeholder=mode==="tasks"?"Find an open action…":"Find a note, skill or routine…";
  query.setAttribute("aria-label",label);$("#finder").setAttribute("aria-label",label);
  results();$("#finder").showModal();query.focus();
}
$("#search").onclick=()=>openFinder("notes");
$("#map-search").onclick=()=>$("#search").click();
$("#close-search").onclick=()=>$("#finder").close();
$("#query").oninput=results;
$("#query").onkeydown=e=>{if(e.key==="Enter")$("#matches button")?.click();if(e.key==="ArrowDown")$("#matches button")?.focus()};
document.addEventListener("keydown",e=>{if(e.key==="/"&&!$("#finder").open&&!["INPUT","SELECT","TEXTAREA"].includes(e.target.tagName)){e.preventDefault();$("#search").click()}if(e.key==="Escape"&&!$("#finder").open){if(!$("#filters").hidden){toggleFilters(false);$("#filter-toggle").focus();return}if(directoryToggle.getAttribute("aria-expanded")==="true"){toggleDirectory(false);directoryToggle.focus();return}clearNote();$("#atlas").classList.remove("expanded");placeInspector()}});
$("#fit").onclick=()=>chart.reset();
for(const [id,factor] of [["#zoom-in",1.25],["#zoom-out",.8]])$(id).onclick=()=>chart.setZoom(chart.zoom*factor);
$("#names").onclick=()=>{chart.names=!chart.names;controls();chart.draw()};
$("#motion").onclick=()=>{chart.motion=!chart.motion;controls();chart.draw()};
$("#full").onclick=async()=>{if($("#atlas").classList.contains("expanded")){$("#atlas").classList.remove("expanded");placeInspector();return}try{if(document.fullscreenElement)await document.exitFullscreen();else await $("#atlas").requestFullscreen()}catch{$("#atlas").classList.toggle("expanded");placeInspector()}};
function clock(){
  const d=new Date(),opts={timeZone:"Asia/Kolkata"};
  $("#clock").textContent=d.toLocaleTimeString("en-GB",{...opts,hour:"2-digit",minute:"2-digit"})+" IST";
  $("#date").textContent=d.toLocaleDateString("en-GB",{...opts,weekday:"short",day:"numeric",month:"short"});
}
async function refresh(){
  if(refreshing)return;refreshing=true;
  try{
    const res=await fetch("/data");if(!res.ok)throw new Error();const next=await res.json();
    const version=JSON.stringify([next.today,next.nodes,next.edges,next.tasks,next.issues]);
    if(version!==lastVersion){
      data=next;byId=new Map(data.nodes.map(n=>[n.id,n]));lastVersion=version;
      if(!data.nodes.some(n=>n.area===chart.area))chart.area="";
      if(!data.nodes.some(n=>n.kind===chart.kind))chart.kind="";
      $(".owner").textContent=data.vaultName;document.title=data.vaultName+" · Life OS";
      chart.setData(data);fillLegend();fillSidebar();controls();if($("#finder").open)results();
      if(selected){if(byId.has(selected))showNote(byId.get(selected));else clearNote()}

      for(const [id,path] of [["vault","Home.md"],["inbox","Notes/Inbox.md"],["guide","Notes/Agent guide.md"],["hermes","Notes/Hermes.md"]]){
        const a=$("#"+id),n=byId.get(path);if(n)a.href=n.uri;else if(id==="vault")a.href=data.vaultUri;else a.removeAttribute("href");
        a.hidden=!a.hasAttribute("href");
      }
    }
    $("#status").classList.remove("offline");
    $("#status").textContent="Read "+new Date(next.generated).toLocaleTimeString("en-GB",{timeZone:"Asia/Kolkata"})+" IST";
  }catch{$("#status").classList.add("offline");$("#status").textContent="Vault offline · Reopen the folder to reconnect."}finally{refreshing=false}
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden){refresh();chart.draw()}});
controls();clock();setInterval(clock,15000);refresh();setInterval(refresh,30000);
