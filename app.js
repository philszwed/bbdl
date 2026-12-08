/* BBDL Draft Picks app.
   League data lives in data.json in the app's GitHub repository. Everyone's phone
   reads the latest copy when the app opens; the commissioner signs in with a GitHub
   token to edit, and each save writes data.json back so everyone sees it. */
{
// Filled in automatically when the app is served from <owner>.github.io/<repo>/.
const REPO=(()=>{
  const h=location.hostname;
  if(!h.endsWith('.github.io'))return null;
  const owner=h.slice(0,-'.github.io'.length),seg=location.pathname.split('/').filter(Boolean)[0];
  return {owner,repo:seg&&!seg.includes('.')?seg:h,branch:'main',path:'data.json'};
})();
const API=REPO?`https://api.github.com/repos/${REPO.owner}/${REPO.repo}/contents/${REPO.path}`:null;

const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const short=n=>n==='Alex Zoco'?'Zoco':n;
const ls={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}},del(k){try{localStorage.removeItem(k)}catch(e){}}};

let S=ls.get('bbdl-data',null),loadedAt=ls.get('bbdl-loaded',0),sha=ls.get('bbdl-sha',null);
let token=ls.get('bbdl-token',''),editing=false,dirty=false,saving=false;
const dyears=()=>S?Object.keys(S.drafts).map(Number).sort((a,b)=>b-a):[];
const ui={yr:'all',hy:null,ht:'',q:''};
Object.assign(ui,ls.get('bbdl-ui',{}));ui.q='';
const keep=()=>ls.set('bbdl-ui',{yr:ui.yr,hy:ui.hy,ht:ui.ht,view:ui.view});

/* ---------- loading data ---------- */
function utf8b64(s){const b=new TextEncoder().encode(s);let o='';for(let i=0;i<b.length;i+=0x8000)o+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000));return btoa(o)}
function b64utf8(s){const bin=atob(s.replace(/\n/g,''));const b=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)b[i]=bin.charCodeAt(i);return new TextDecoder().decode(b)}
function ghHeaders(){const h={'Accept':'application/vnd.github+json'};if(token)h.Authorization='Bearer '+token;return h}

async function fetchLatest(){
  // 1) the repo's live copy through the GitHub API (always fresh); 2) the copy deployed with the app.
  if(API){
    try{
      const r=await fetch(`${API}?ref=${REPO.branch}&t=${Date.now()}`,{headers:ghHeaders(),cache:'no-store'});
      if(r.ok){const j=await r.json();return {data:JSON.parse(b64utf8(j.content)),sha:j.sha}}
    }catch(e){}
  }
  const r=await fetch('data.json?t='+Date.now(),{cache:'no-store'});
  if(!r.ok)throw new Error('HTTP '+r.status);
  return {data:await r.json(),sha:null};
}
async function refresh(quiet){
  if(dirty||saving){if(!quiet)toastBar('Save or discard your edits first');return}
  const btn=$('#refreshBtn');btn.disabled=true;btn.textContent='…';
  try{
    const {data,sha:s}=await fetchLatest();
    S=data;if(s)sha=s;loadedAt=Date.now();
    ls.set('bbdl-data',S);ls.set('bbdl-loaded',loadedAt);ls.set('bbdl-sha',sha);
    render();if(!quiet)toastBar('Up to date',1500);
  }catch(e){
    if(!S){$('#cards').innerHTML='<div class="empty">Couldn\'t load the league data. Check your connection and tap ↻.</div>'}
    else if(!quiet)toastBar('You\'re offline, showing the last saved copy',2500);
  }finally{btn.disabled=false;btn.textContent='↻';showUpdated()}
}
function showUpdated(){
  if(!loadedAt){$('#updated').textContent='';return}
  const d=new Date(loadedAt);$('#updated').textContent='Last synced '+d.toLocaleDateString(undefined,{month:'short',day:'numeric'})+', '+d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
}
let toastT;
function toastBar(msg,ms){if(dirty)return;$('#savebar').hidden=false;$('#savemsg').textContent=msg;$('#saveNow').hidden=true;clearTimeout(toastT);if(ms)toastT=setTimeout(()=>{if(!dirty&&!saving)$('#savebar').hidden=true},ms)}

/* ---------- routing ---------- */
function route(){
  const v=['picks','history','constitution'].includes(location.hash.slice(1))?location.hash.slice(1):'picks';
  for(const x of ['picks','history','constitution'])$('#v-'+x).hidden=x!==v;
  document.querySelectorAll('#tabs a').forEach(a=>a.toggleAttribute('aria-current',a.hash==='#'+v));
  render();
}
function render(){
  document.body.classList.toggle('editon',editing);
  $('#edBtn').hidden=!token;$('#edBtn').textContent=editing?'Done editing':'Edit';
  $('#commishBtn').textContent=token?'Commissioner: signed in':'Commissioner sign-in';
  if(!S)return;
  renderPicks();renderHist();renderCon();showUpdated();
}

/* ---------- pick tracker ---------- */
function renderPicks(){
  if(ui.yr!=='all'&&!S.years.includes(+ui.yr))ui.yr='all';
  $('#yrbar').innerHTML=['all',...S.years].map(y=>`<button class="chip" data-yr="${y}" aria-pressed="${String(ui.yr)===String(y)}">${y==='all'?'All years':y}</button>`).join('');
  const ys=ui.yr==='all'?S.years:[+ui.yr];
  $('#cards').innerHTML=S.teams.map(t=>{
    let n=0;
    const rows=ys.map(y=>{
      const chips=[];
      for(let r=1;r<=5;r++){
        for(const p of S.picks.filter(p=>p[0]===y&&p[1]===r&&p[3]===t)){n++;chips.push(p[2]===t?`<span class="pk">R${r}</span>`:`<span class="pk got">R${r} <small>${esc(short(p[2]))}</small></span>`)}
        const mine=S.picks.find(p=>p[0]===y&&p[1]===r&&p[2]===t);
        if(mine&&mine[3]!==t)chips.push(`<span class="pk gone"><s>R${r}</s> <small>→ ${esc(short(mine[3]))}</small></span>`);
      }
      return `<div class="yr"><b>${y}</b><div class="pks">${chips.join('')||'<span class="status">No picks</span>'}</div></div>`;
    }).join('');
    return `<article class="card"><h2>${esc(t)}<small>${n} pick${n===1?'':'s'}</small></h2>${rows}</article>`;
  }).join('');
  $('#notes').textContent=(S.notes||[]).join(' · ');
  $('#trades').innerHTML=S.trades.length?S.trades.slice().reverse().map((x,i)=>`<div class="tr"><time>${esc(x.date)}</time><div>${x.moves.map(m=>`<div><b>${esc(m[4])}</b> gets ${esc(m[0])} R${esc(m[1])} (${esc(short(m[2]))}) from ${esc(m[3])}</div>`).join('')}${x.note?`<div class="status">${esc(x.note)}</div>`:''}${i===0&&editing?`<button class="btn" data-undo style="margin-top:6px">Undo this trade</button>`:''}</div></div>`).join(''):'<p class="status">No trades logged here yet. Ownership above comes from the league spreadsheet; trades recorded from now on show up in this list.</p>';
}
$('#yrbar').addEventListener('click',e=>{const b=e.target.closest('[data-yr]');if(!b)return;ui.yr=b.dataset.yr;keep();renderPicks()});
$('#trades').addEventListener('click',e=>{if(!e.target.closest('[data-undo]'))return;const x=S.trades.pop();for(const m of x.moves){const p=S.picks.find(p=>p[0]===m[0]&&p[1]===m[1]&&p[2]===m[2]);if(p)p[3]=m[3]}commit('Trade undone')});

function today(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function openTrade(){
  const opts=sel=>S.teams.map(t=>`<option${t===sel?' selected':''}>${esc(t)}</option>`).join('');
  const list=t=>S.picks.filter(p=>p[3]===t).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(p=>`<label class="ck"><input type="checkbox" data-k="${p[0]}|${p[1]}|${esc(p[2])}">${p[0]} Round ${p[1]}${p[2]!==t?` <span class="status">(${esc(short(p[2]))})</span>`:''}</label>`).join('')||'<p class="status">No picks</p>';
  $('#ov').innerHTML=`<div class="ov"><form class="dlg" id="tf"><h2>Record a trade</h2><div class="two"><div><select id="ta" style="width:100%">${opts(S.teams[0])}</select><p class="status">sends these picks</p><div id="la"></div></div><div><select id="tb" style="width:100%">${opts(S.teams[1])}</select><p class="status">sends these picks</p><div id="lb"></div></div></div><div class="bar"><input type="date" id="td" value="${today()}"><input type="text" id="tn" placeholder="Note, e.g. players included" style="flex:1 1 200px"></div><p class="status" id="terr"></p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="tc">Cancel</button><button class="btn pri">Save trade</button></div></form></div>`;
  const fill=()=>{$('#la').innerHTML=list($('#ta').value);$('#lb').innerHTML=list($('#tb').value)};fill();
  $('#ta').onchange=fill;$('#tb').onchange=fill;$('#tc').onclick=()=>$('#ov').innerHTML='';
  $('#tf').onsubmit=e=>{e.preventDefault();const a=$('#ta').value,b=$('#tb').value;
    if(a===b){$('#terr').textContent='Pick two different teams.';return}
    const moves=[];
    for(const[box,from,to]of[['#la',a,b],['#lb',b,a]])document.querySelectorAll(box+' input:checked').forEach(c=>{const[y,r,o]=c.dataset.k.split('|');moves.push([+y,+r,o,from,to])});
    if(!moves.length){$('#terr').textContent='Tick at least one pick.';return}
    for(const m of moves){S.picks.find(p=>p[0]===m[0]&&p[1]===m[1]&&p[2]===m[2])[3]=m[4]}
    S.trades.push({date:$('#td').value,note:$('#tn').value.trim(),moves});$('#ov').innerHTML='';commit('Trade saved');};
}
$('#tradeBtn').onclick=openTrade;
$('#addYr').onclick=()=>{const y=Math.max(...S.years)+1;S.years.push(y);for(let r=1;r<=5;r++)for(const t of S.teams)S.picks.push([y,r,t,t]);commit(y+' picks added')};

/* ---------- draft history ---------- */
function renderHist(){
  const ys=dyears();if(!ys.includes(+ui.hy))ui.hy=ys[0];
  $('#hybar').innerHTML=ys.map(y=>`<button class="chip" data-hy="${y}" aria-pressed="${+ui.hy===y}">${y}</button>`).join('');
  $('#ht').innerHTML=`<option value="">Highlight a team</option>`+S.teams.map(t=>`<option${t===ui.ht?' selected':''}>${esc(t)}</option>`).join('');
  const nxt=Math.min(...S.years);$('#startDraft').textContent=`Start the ${nxt} draft`;
  const row=(y,p,lab)=>{const N=S.drafts[y].length/5;const inr=p[0]-(p[1]-1)*Math.round(N);
    return `<div class="prow${ui.ht&&p[2]===ui.ht?' hit':''}"><span class="n">${lab?`${y}<br>`:''}${p[1]}.${String(inr).padStart(2,'0')}</span><span class="t">${esc(p[2])}${p[3]?`<small>${esc(p[3])}</small>`:''}</span>${editing&&!lab?`<input type="text" data-y="${y}" data-p="${p[0]}" value="${esc(p[4])}" placeholder="Player drafted" aria-label="Player at pick ${p[0]}">`:`<span class="p">${esc(p[4])||'<span class="status">Not picked yet</span>'}</span>`}</div>`};
  const q=ui.q.trim().toLowerCase();
  if(q){const hits=[];for(const y of ys)for(const p of S.drafts[y])if(p[4].toLowerCase().includes(q))hits.push(row(y,p,1));
    $('#hist').innerHTML=`<div class="res"><h3 style="font-size:22px;margin:10px 0">${hits.length} match${hits.length===1?'':'es'}</h3>${hits.join('')}</div>`;return}
  const d=S.drafts[ui.hy];
  $('#hist').innerHTML=[1,2,3,4,5].map(r=>`<section class="rd"><h3>Round ${r}</h3>${d.filter(p=>p[1]===r).map(p=>row(ui.hy,p)).join('')}</section>`).join('')+'<div style="height:40px"></div>';
}
$('#hybar').addEventListener('click',e=>{const b=e.target.closest('[data-hy]');if(!b)return;ui.hy=+b.dataset.hy;keep();renderHist()});
$('#ht').onchange=e=>{ui.ht=e.target.value;keep();renderHist()};
$('#q').oninput=e=>{ui.q=e.target.value;renderHist()};
$('#hist').addEventListener('input',e=>{const i=e.target.closest('input[data-p]');if(!i)return;S.drafts[i.dataset.y].find(p=>p[0]===+i.dataset.p)[4]=i.value;markDirty()});
$('#startDraft').onclick=()=>{
  const y=Math.min(...S.years);
  $('#ov').innerHTML=`<div class="ov"><form class="dlg" id="df"><h2>Start the ${y} draft</h2><p class="status">Set the draft order (same order every round). Each slot is filled with whoever owns that pick right now, and ${y} moves from the pick tracker into draft history, where you can type in the players. A new ${Math.max(...S.years)+1} year is added to the tracker.</p><div class="ord">${S.teams.map((t,i)=>`<label>${i+1}<select data-i="${i}">${S.teams.map(u=>`<option${u===t?' selected':''}>${esc(u)}</option>`).join('')}</select></label>`).join('')}</div><p class="status" id="derr"></p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="dc">Cancel</button><button class="btn pri">Create draft board</button></div></form></div>`;
  $('#dc').onclick=()=>$('#ov').innerHTML='';
  $('#df').onsubmit=e=>{e.preventDefault();const ord=[...document.querySelectorAll('#df select')].map(s=>s.value);
    if(new Set(ord).size!==ord.length){$('#derr').textContent='Each team should appear once.';return}
    const N=ord.length,board=[];
    for(let r=1;r<=5;r++)ord.forEach((t,i)=>{const p=S.picks.find(p=>p[0]===y&&p[1]===r&&p[2]===t);const h=p?p[3]:t;board.push([(r-1)*N+i+1,r,h,h!==t?'via '+t:'',''])});
    S.drafts[y]=board;S.picks=S.picks.filter(p=>p[0]!==y);S.years=S.years.filter(x=>x!==y);
    const ny=Math.max(...S.years,y)+1;S.years.push(ny);for(let r=1;r<=5;r++)for(const t of S.teams)S.picks.push([ny,r,t,t]);
    ui.hy=y;ui.q='';$('#q').value='';keep();$('#ov').innerHTML='';location.hash='history';commit(`${y} draft board created`);};
};

/* ---------- constitution ---------- */
function md(src){
  const inl=s=>esc(s).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/(^|\W)\*(.+?)\*(?=\W|$)/g,'$1<em>$2</em>');
  let out='',list='',tbl=null;const close=()=>{if(list){out+=`</${list}>`;list=''}};
  const endT=()=>{if(!tbl)return;const[h,...b]=tbl;out+=`<div class="scroll"><table><thead><tr>${h.map(c=>`<th>${inl(c)}</th>`).join('')}</tr></thead><tbody>${b.map(r=>`<tr>${r.map(c=>`<td>${inl(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;tbl=null};
  for(const raw of src.split('\n')){const l=raw.trim();let m;
    if(l.startsWith('|')){close();const cells=l.replace(/^\||\|$/g,'').split('|').map(c=>c.trim());if(cells.every(c=>/^:?-{2,}:?$/.test(c)))continue;(tbl=tbl||[]).push(cells);continue}
    endT();
    if(!l){close();continue}
    if(m=l.match(/^(#{1,3})\s+(.*)/)){close();out+=`<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`}
    else if(m=l.match(/^>\s?(.*)/)){close();out+=`<blockquote>${inl(m[1])}</blockquote>`}
    else if(m=l.match(/^[-*]\s+(.*)/)){if(list!=='ul'){close();out+='<ul>';list='ul'}out+=`<li>${inl(m[1])}</li>`}
    else if(m=l.match(/^(\d+|[a-z])[.)]\s+(.*)/)){if(list!=='ol'){close();out+='<ol>';list='ol'}out+=`<li${/\d/.test(m[1])?'':' class="sub"'}><b class="rn">${m[1]}</b><div>${inl(m[2])}</div></li>`}
    else{close();out+=`<p>${inl(l)}</p>`}}
  endT();close();return out;
}
function renderCon(){
  const c=S.constitution||'';
  if(editing){$('#con').classList.remove('doc');$('#con').innerHTML=`<h1>League constitution</h1><p class="status">Use # for headings, - for bullet points and 1. for numbered rules, **bold** for emphasis.</p><textarea id="ct" placeholder="# Article I: League basics">${esc(c)}</textarea>`;
    $('#ct').oninput=e=>{S.constitution=e.target.value;markDirty()};return}
  $('#con').classList.toggle('doc',!!c.trim());$('#con').innerHTML=c.trim()?md(c):`<h1>League constitution</h1><div class="empty"><p><strong>Nothing here yet.</strong></p><p>The constitution will show up here once the commissioner adds it.</p></div>`;
}

/* ---------- saving (commissioner) ---------- */
function markDirty(){dirty=true;$('#savebar').hidden=false;$('#saveNow').hidden=false;$('#savemsg').textContent='Unsaved changes'}
async function commit(msg){render();markDirty();$('#savemsg').textContent=msg+' · saving…';await save()}
async function save(){
  if(!token||!API){$('#savemsg').textContent='Sign in as commissioner to save';return}
  saving=true;$('#saveNow').hidden=true;$('#savemsg').textContent='Saving…';
  const body=JSON.stringify(S);
  try{
    if(!sha){const r=await fetch(`${API}?ref=${REPO.branch}&t=${Date.now()}`,{headers:ghHeaders(),cache:'no-store'});if(r.ok)sha=(await r.json()).sha}
    const r=await fetch(API,{method:'PUT',headers:{...ghHeaders(),'Content-Type':'application/json'},body:JSON.stringify({message:'Update league data from the app',content:utf8b64(body),sha,branch:REPO.branch})});
    if(r.status===409||r.status===422){sha=null;throw Object.assign(new Error('conflict'),{code:'conflict'})}
    if(r.status===401)throw Object.assign(new Error('auth'),{code:'auth'});
    if(r.status===403||r.status===404)throw Object.assign(new Error('perm'),{code:'perm'});
    if(!r.ok)throw new Error('HTTP '+r.status);
    const j=await r.json();sha=j.content.sha;dirty=false;loadedAt=Date.now();
    ls.set('bbdl-data',S);ls.set('bbdl-sha',sha);ls.set('bbdl-loaded',loadedAt);
    $('#savemsg').textContent='Saved. Everyone sees it next time they open the app.';showUpdated();
    clearTimeout(toastT);toastT=setTimeout(()=>{if(!dirty)$('#savebar').hidden=true},3000);
  }catch(e){
    $('#saveNow').hidden=false;
    $('#savemsg').textContent=e.code==='conflict'?'The data changed somewhere else. Tap Save to overwrite it, or ↻ after discarding.':e.code==='auth'?'Your sign-in key has expired. Sign in again under Commissioner.':e.code==='perm'?'That key can\'t write to the league repo. Check it under Commissioner.':'Couldn\'t save (no connection?). Tap Save to try again.';
  }finally{saving=false}
}
$('#saveNow').onclick=save;
$('#edBtn').onclick=()=>{editing=!editing;render()};
$('#refreshBtn').onclick=()=>refresh(false);
addEventListener('beforeunload',e=>{if(dirty){e.preventDefault()}});

function openCommish(){
  const where=REPO?`${esc(REPO.owner)}/${esc(REPO.repo)}`:'the league repo';
  $('#ov').innerHTML=`<div class="ov"><form class="dlg" id="cf"><h2>Commissioner sign-in</h2>
  ${token?`<p>You're signed in on this phone and can edit with the <b>Edit</b> button.</p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="cout">Sign out</button><button type="button" class="btn pri" id="cdone">Done</button></div>`:
  `<p class="status">Only the commissioner needs this. Everyone else can just browse.</p>
  <ol><li>On GitHub, open <b>Settings → Developer settings → Fine-grained tokens → Generate new token</b>.</li><li>Under repository access choose <b>Only select repositories</b> and pick <b>${where}</b>.</li><li>Under permissions set <b>Contents</b> to <b>Read and write</b>, then generate and copy the token.</li></ol>
  <label class="f" for="tok">Paste the token</label><input type="password" id="tok" autocomplete="off" style="width:100%" placeholder="github_pat_…">
  <p class="status" id="cerr"></p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="cdone">Cancel</button><button class="btn pri">Sign in</button></div>`}</form></div>`;
  $('#cdone').onclick=()=>$('#ov').innerHTML='';
  if(token){$('#cout').onclick=()=>{token='';ls.del('bbdl-token');editing=false;$('#ov').innerHTML='';render()};return}
  $('#cf').onsubmit=async e=>{e.preventDefault();const t=$('#tok').value.trim();if(!t)return;
    if(!API){$('#cerr').textContent='Editing works once the app is opened from its GitHub Pages link.';return}
    $('#cerr').textContent='Checking…';
    try{const r=await fetch(`https://api.github.com/repos/${REPO.owner}/${REPO.repo}`,{headers:{'Accept':'application/vnd.github+json',Authorization:'Bearer '+t}});
      const j=r.ok?await r.json():null;
      if(!j||!(j.permissions&&j.permissions.push)){$('#cerr').textContent='That token can\'t edit '+where+'. Check the repository and the Contents permission.';return}
      token=t;ls.set('bbdl-token',t);editing=true;$('#ov').innerHTML='';render();toastBar('Signed in. Tap Done editing when you\'re finished.',3000);
    }catch(err){$('#cerr').textContent='Couldn\'t reach GitHub. Check your connection.'}};
}
$('#commishBtn').onclick=openCommish;

/* ---------- install prompt ---------- */
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
let bip=null;
if(!standalone&&!ls.get('bbdl-hide-install',false)){
  $('#installBanner').hidden=false;
  $('#installHow').textContent=ios?'In Safari, tap the Share button, then Add to Home Screen.':'Open your browser menu and choose Install app or Add to Home screen.';
}
addEventListener('beforeinstallprompt',e=>{e.preventDefault();bip=e;if(!$('#installBanner').hidden){$('#installBtn').hidden=false;$('#installHow').textContent='Opens like a regular app, even offline.'}});
$('#installBtn').onclick=async()=>{if(!bip)return;bip.prompt();await bip.userChoice;bip=null;$('#installBanner').hidden=true};
$('#installX').onclick=()=>{$('#installBanner').hidden=true;ls.set('bbdl-hide-install',true)};
addEventListener('appinstalled',()=>{$('#installBanner').hidden=true});

if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('sw.js').catch(()=>{});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&Date.now()-loadedAt>60000)refresh(true)});

/* ---------- boot ---------- */
addEventListener('hashchange',()=>{ui.view=location.hash.slice(1);keep();route();scrollTo(0,0)});
if(!location.hash&&ui.view)history.replaceState(null,'','#'+ui.view);
route();
refresh(true);
}
