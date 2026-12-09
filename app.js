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
const tc=t=>{const c=S&&S.colors&&S.colors[t];if(!c)return '';const edge=/^#f{6}$/i.test(c[0])?'#b9c7dc':c[0];return ` style="background:${esc(c[0])};color:${esc(c[1])};border-color:${esc(edge)}"`};
const short=n=>n;
const ls={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}},del(k){try{localStorage.removeItem(k)}catch(e){}}};

let B=ls.get('bbdl-data',null),S=null,EV=ls.get('bbdl-events',[]),evInfo=new Map(),loadedAt=ls.get('bbdl-loaded',0),sha=ls.get('bbdl-sha',null);
let token=ls.get('bbdl-token',''),editing=false,dirty=false,saving=false;
const FB=window.BBDL_FIREBASE&&window.BBDL_FIREBASE.projectId?window.BBDL_FIREBASE:null;
const FS=FB?`https://firestore.googleapis.com/v1/projects/${FB.projectId}/databases/(default)/documents`:null;
const clone=o=>JSON.parse(JSON.stringify(o));
const dyears=()=>S?Object.keys(S.drafts).map(Number).sort((a,b)=>b-a):[];
const ui={yr:'all',hy:null,ht:'',q:''};
Object.assign(ui,ls.get('bbdl-ui',{}));ui.q='';
const keep=()=>ls.set('bbdl-ui',{yr:ui.yr,hy:ui.hy,ht:ui.ht,hp:ui.hp,view:ui.view});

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
    const [{data,sha:s},ev]=await Promise.all([fetchLatest(),fetchEvents()]);
    B=data;if(ev)EV=ev;if(s)sha=s;loadedAt=Date.now();
    ls.set('bbdl-data',B);ls.set('bbdl-events',EV);ls.set('bbdl-loaded',loadedAt);ls.set('bbdl-sha',sha);
    recompute();render();if(!quiet)toastBar('Up to date',1500);
  }catch(e){
    if(!B){$('#cards').innerHTML='<div class="empty">Couldn\'t load the league data. Check your connection and tap ↻.</div>'}
    else if(!quiet)toastBar('You\'re offline, showing the last saved copy',2500);
  }finally{btn.disabled=false;btn.textContent='↻';showUpdated()}
}
function showUpdated(){
  if(!loadedAt){$('#updated').textContent='';return}
  const d=new Date(loadedAt);$('#updated').textContent='Last synced '+d.toLocaleDateString(undefined,{month:'short',day:'numeric'})+', '+d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
}
let toastT;
function toastBar(msg,ms){if(dirty)return;$('#savebar').hidden=false;$('#savemsg').textContent=msg;$('#saveNow').hidden=true;clearTimeout(toastT);if(ms)toastT=setTimeout(()=>{if(!dirty&&!saving)$('#savebar').hidden=true},ms)}

/* ---------- submitted trades (shared log) ----------
   Anyone can submit a trade or undo one. Each is an entry in an append-only log
   that nobody can edit or delete from the app; the tracker is data.json with the
   log replayed on top. When the commissioner saves, the entries applied so far are
   folded into data.json and listed in data.json's "baked" so they aren't replayed twice. */
async function fetchEvents(){
  if(!FS)return null;
  try{
    const out=[];let tok='';
    do{
      const r=await fetch(`${FS}/events?pageSize=300&key=${encodeURIComponent(FB.apiKey)}${tok?'&pageToken='+encodeURIComponent(tok):''}`,{cache:'no-store'});
      if(!r.ok)return null;
      const j=await r.json();
      for(const d of j.documents||[]){const f=d.fields||{},g=k=>f[k]&&f[k].stringValue||'';
        let moves=[];try{moves=JSON.parse(g('moves')||'[]')}catch(e){}
        out.push({id:d.name.split('/').pop(),t:d.createTime,type:g('type'),by:g('by'),note:g('note'),target:g('target'),moves})}
      tok=j.nextPageToken||'';
    }while(tok);
    return out.sort((a,b)=>a.t<b.t?-1:a.t>b.t?1:0);
  }catch(e){return null}
}
async function postEvent(ev){
  const fields={};for(const k of ['type','by','note','target'])fields[k]={stringValue:ev[k]||''};
  fields.moves={stringValue:JSON.stringify(ev.moves||[])};
  const r=await fetch(`${FS}/events?key=${encodeURIComponent(FB.apiKey)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fields})});
  if(!r.ok)throw new Error('HTTP '+r.status);
  const d=await r.json();return {...ev,id:d.name.split('/').pop(),t:d.createTime};
}
function validMove(m){return Array.isArray(m)&&m.length===5&&Number.isInteger(m[0])&&Number.isInteger(m[1])&&m.slice(2).every(x=>typeof x==='string')}
function recompute(){
  if(!B)return;
  S=clone(B);evInfo=new Map();
  const baked=S.baked&&!Array.isArray(S.baked)?S.baked:{};  // event id -> status when the commissioner last saved
  const find=m=>S.picks.find(p=>p[0]===m[0]&&p[1]===m[1]&&p[2]===m[2]);
  for(const ev of EV){
    if(ev.type==='trade'){
      if(!ev.moves.length||!ev.moves.every(validMove)){evInfo.set(ev.id,{status:'bad'});continue}
      if(baked[ev.id]){evInfo.set(ev.id,{status:baked[ev.id]==='conflict'?'conflict':'live'});continue}
      if(ev.moves.every(m=>{const p=find(m);return p&&p[3]===m[3]})){ev.moves.forEach(m=>find(m)[3]=m[4]);evInfo.set(ev.id,{status:'live'})}
      else evInfo.set(ev.id,{status:'conflict'});
    }else if(ev.type==='reverse'){
      const tgt=EV.find(x=>x.id===ev.target),ti=tgt&&evInfo.get(tgt.id);
      if(!ti||ti.status!=='live')continue;
      if(!baked[ev.id])for(const m of tgt.moves){const p=find(m);if(p&&p[3]===m[4])p[3]=m[3]}
      ti.status='reversed';ti.by=ev.by;ti.note=ev.note;ti.t=ev.t;evInfo.set(ev.id,{status:'applied'});
    }
  }
}
function fmtDay(t){const d=new Date(t);return isNaN(d)?'':d.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})}
const moveLine=m=>`<div><b>${esc(m[4])}</b> gets ${esc(m[0])} R${esc(m[1])}${m[2]!==m[3]?` (${esc(short(m[2]))})`:''} from ${esc(m[3])}</div>`;

/* ---------- routing ---------- */
function route(){
  const V=['picks','history','golf','constitution'];
  const v=V.includes(location.hash.slice(1))?location.hash.slice(1):'picks';
  for(const x of V)$('#v-'+x).hidden=x!==v;
  if(v!=='golf')gui.view='board';
  golfPolling(v==='golf');
  const a=document.querySelector(`#tabs a[href="#${v}"]`);if(a)a.scrollIntoView({block:'nearest',inline:'nearest'});
  document.querySelectorAll('#tabs a').forEach(a=>a.toggleAttribute('aria-current',a.hash==='#'+v));
  render();
}
function render(){
  document.body.classList.toggle('editon',editing);
  $('#edBtn').hidden=!token;$('#edBtn').textContent=editing?'Done editing':'Edit';
  $('#commishBtn').textContent=token?'Commissioner: signed in':'Commissioner sign-in';
  if(!S&&B)recompute();
  if(!S)return;
  renderPicks();renderHist();renderCon();if(!$('#v-golf').hidden&&!$('#ov').innerHTML)renderGolf();showUpdated();
}

/* ---------- pick tracker ---------- */
function renderPicks(){
  if(ui.yr!=='all'&&!S.years.includes(+ui.yr))ui.yr='all';
  $('#yrbar').innerHTML=['all',...S.years].map(y=>`<button class="chip" data-yr="${y}" aria-pressed="${String(ui.yr)===String(y)}">${y==='all'?'All years':y}</button>`).join('');
  const ys=ui.yr==='all'?S.years:[+ui.yr];
  $('#cards').innerHTML=S.teams.map(t=>{
    let n=0;
    // One row per year, one column per round, like the league spreadsheet.
    const head=`<div class="rg rh"><span></span>${[1,2,3,4,5].map(r=>`<span>R${r}</span>`).join('')}</div>`;
    const rows=ys.map(y=>{
      const cells=[1,2,3,4,5].map(r=>{
        const out=[];
        for(const p of S.picks.filter(p=>p[0]===y&&p[1]===r&&p[3]===t)){n++;out.push(`<span class="pc${p[2]===t?'':' acq'}"${tc(p[2])} title="${esc(p[2]===t?'Own pick':'From '+p[2])}">${esc(p[2]===t?'Own':short(p[2]))}</span>`)}
        const mine=S.picks.find(p=>p[0]===y&&p[1]===r&&p[2]===t);
        if(mine&&mine[3]!==t)out.push(`<span class="pt" title="Traded to ${esc(mine[3])}">→ ${esc(short(mine[3]))}</span>`);
        return `<span class="cl">${out.join('')||'<span class="pe">–</span>'}</span>`;
      }).join('');
      return `<div class="rg"><b>${y}</b>${cells}</div>`;
    }).join('');
    return `<article class="card"><h2 class="th"${tc(t)}>${esc(t)}<small>${n} pick${n===1?'':'s'}</small></h2>${head}${rows}</article>`;
  }).join('');
  $('#notes').textContent=(S.notes||[]).join(' · ');
  const items=[];
  S.trades.forEach((x,i)=>items.push({k:x.date||'',html:`<div class="tr"><time>${esc(x.date)}</time><div><div class="status">Recorded by the commissioner</div>${x.moves.map(moveLine).join('')}${x.note?`<div class="status">${esc(x.note)}</div>`:''}${i===S.trades.length-1&&editing?`<button class="btn" data-undo style="margin-top:6px">Undo this trade</button>`:''}</div></div>`}));
  for(const ev of EV){if(ev.type!=='trade')continue;const info=evInfo.get(ev.id)||{};if(info.status==='bad')continue;
    const st=info.status==='live'?'<span class="tag live">Live</span>':info.status==='reversed'?`<span class="tag off">Undone by ${esc(info.by)}</span>`:'<span class="tag off">Not applied: those picks had already moved</span>';
    items.push({k:(ev.t||'').slice(0,10),html:`<div class="tr${info.status!=='live'?' undone':''}"><time>${esc(fmtDay(ev.t))}</time><div><div class="status">Submitted by <b>${esc(ev.by)}</b> ${st}</div><div class="mv">${ev.moves.map(moveLine).join('')}</div>${ev.note?`<div class="status">“${esc(ev.note)}”</div>`:''}${info.status==='reversed'&&info.note?`<div class="status">Undo reason: “${esc(info.note)}”</div>`:''}${info.status==='live'?`<button class="btn" data-rev="${esc(ev.id)}" style="margin-top:6px">Something's wrong? Undo</button>`:''}</div></div>`});}
  items.sort((a,b)=>a.k<b.k?1:a.k>b.k?-1:0);
  $('#trades').innerHTML=items.length?items.map(x=>x.html).join(''):'<p class="status">No trades logged yet. Ownership above comes from the league spreadsheet. Tap <b>Submit a trade</b> when you make one.</p>';
}
$('#yrbar').addEventListener('click',e=>{const b=e.target.closest('[data-yr]');if(!b)return;ui.yr=b.dataset.yr;keep();renderPicks()});
$('#trades').addEventListener('click',e=>{const rv=e.target.closest('[data-rev]');if(rv){openReverse(rv.dataset.rev);return}if(!e.target.closest('[data-undo]'))return;const x=S.trades.pop();for(const m of x.moves){const p=S.picks.find(p=>p[0]===m[0]&&p[1]===m[1]&&p[2]===m[2]);if(p)p[3]=m[3]}commit('Trade undone')});

function today(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function openTrade(submit){
  if(submit&&(dirty||saving)){toastBar('Save your edits first');return}
  const opts=sel=>S.teams.map(t=>`<option${t===sel?' selected':''}>${esc(t)}</option>`).join('');
  const me=submit?ls.get('bbdl-me',''):'';
  const list=t=>S.picks.filter(p=>p[3]===t).sort((a,b)=>a[0]-b[0]||a[1]-b[1]).map(p=>`<label class="ck"><input type="checkbox" data-k="${p[0]}|${p[1]}|${esc(p[2])}">${p[0]} Round ${p[1]}${p[2]!==t?` <span class="status">(${esc(short(p[2]))})</span>`:''}</label>`).join('')||'<p class="status">No picks</p>';
  $('#ov').innerHTML=`<div class="ov"><form class="dlg" id="tf"><h2>${submit?'Submit a trade':'Record a trade'}</h2>${submit?`<p class="status">The picks move as soon as you submit. Everyone can see who submitted it, and anyone can undo it from the trade log if it's wrong.</p><label class="f" for="tby">Who's submitting?</label><select id="tby" style="width:100%"><option value="">Choose your team</option>${opts(ls.get('bbdl-me',''))}</select>`:''}<h3 style="font-size:20px;margin:14px 0 6px">The trade</h3><div class="two"><div><select id="ta" style="width:100%">${opts(me||S.teams[0])}</select><p class="status">sends these picks</p><div id="la"></div></div><div><select id="tb" style="width:100%">${opts(S.teams.find(t=>t!==(me||S.teams[0])))}</select><p class="status">sends these picks</p><div id="lb"></div></div></div><div class="bar"><input type="date" id="td" value="${today()}"><input type="text" id="tn" placeholder="Note, e.g. players included" style="flex:1 1 200px"></div><p class="status" id="terr"></p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="tc">Cancel</button><button class="btn pri" id="tsave">${submit?'Submit trade':'Save trade'}</button></div></form></div>`;
  const fill=()=>{$('#la').innerHTML=list($('#ta').value);$('#lb').innerHTML=list($('#tb').value)};fill();
  $('#ta').onchange=fill;$('#tb').onchange=fill;$('#tc').onclick=()=>$('#ov').innerHTML='';
  $('#tf').onsubmit=e=>{e.preventDefault();const a=$('#ta').value,b=$('#tb').value;
    if(a===b){$('#terr').textContent='Pick two different teams.';return}
    const moves=[];
    for(const[box,from,to]of[['#la',a,b],['#lb',b,a]])document.querySelectorAll(box+' input:checked').forEach(c=>{const[y,r,o]=c.dataset.k.split('|');moves.push([+y,+r,o,from,to])});
    if(!moves.length){$('#terr').textContent='Tick at least one pick.';return}
    if(submit){const by=$('#tby').value;if(!by){$('#terr').textContent='Choose who is submitting.';return}
      ls.set('bbdl-me',by);$('#tsave').disabled=true;$('#terr').textContent='Submitting…';
      postEvent({type:'trade',by,note:[$('#tn').value.trim(),$('#td').value!==today()?'Trade date '+$('#td').value:''].filter(Boolean).join(' · '),moves}).then(ev=>{
        EV.push(ev);ls.set('bbdl-events',EV);recompute();$('#ov').innerHTML='';render();toastBar('Trade submitted. It\'s live for everyone.',3000);
      }).catch(()=>{$('#tsave').disabled=false;$('#terr').textContent='Couldn\'t submit. Check your connection and try again.'});
      return}
    for(const m of moves){S.picks.find(p=>p[0]===m[0]&&p[1]===m[1]&&p[2]===m[2])[3]=m[4]}
    S.trades.push({date:$('#td').value,note:$('#tn').value.trim(),moves});$('#ov').innerHTML='';commit('Trade saved');};
}
$('#tradeBtn').onclick=()=>openTrade(false);
$('#submitBtn').onclick=()=>openTrade(true);
$('#submitBtn').hidden=!FS;
function openReverse(id){
  const ev=EV.find(x=>x.id===id);if(!ev)return;
  if(dirty||saving){toastBar('Save your edits first');return}
  $('#ov').innerHTML=`<div class="ov"><form class="dlg" id="rf"><h2>Undo this trade?</h2><div class="card" style="margin:8px 0 12px"><div class="status">Submitted by <b>${esc(ev.by)}</b> on ${esc(fmtDay(ev.t))}</div>${ev.moves.map(moveLine).join('')}</div><p class="status">The picks go back to their previous owners. The trade stays in the log marked as undone, with your name and reason, so it can be resubmitted if this was a mistake.</p><label class="f" for="rby">Who's undoing it?</label><select id="rby" style="width:100%"><option value="">Choose your team</option>${S.teams.map(t=>`<option${t===ls.get('bbdl-me','')?' selected':''}>${esc(t)}</option>`).join('')}</select><label class="f" for="rwhy">What's wrong?</label><input type="text" id="rwhy" maxlength="200" style="width:100%" placeholder="e.g. it was Tyler's 2029 second, not first"><p class="status" id="rerr"></p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="rc">Cancel</button><button class="btn pri" id="rgo">Undo trade</button></div></form></div>`;
  $('#rc').onclick=()=>$('#ov').innerHTML='';
  $('#rf').onsubmit=e=>{e.preventDefault();const by=$('#rby').value,why=$('#rwhy').value.trim();
    if(!by){$('#rerr').textContent='Choose who is undoing it.';return}
    if(!why){$('#rerr').textContent='Add a short reason so everyone knows what happened.';return}
    ls.set('bbdl-me',by);$('#rgo').disabled=true;$('#rerr').textContent='Undoing…';
    postEvent({type:'reverse',by,note:why,target:id}).then(r=>{EV.push(r);ls.set('bbdl-events',EV);recompute();$('#ov').innerHTML='';render();toastBar('Trade undone',2500)})
      .catch(()=>{$('#rgo').disabled=false;$('#rerr').textContent='Couldn\'t undo. Check your connection and try again.'})};
}
$('#addYr').onclick=()=>{const y=Math.max(...S.years)+1;S.years.push(y);for(let r=1;r<=5;r++)for(const t of S.teams)S.picks.push([y,r,t,t]);commit(y+' picks added')};

/* ---------- draft history ---------- */
function renderHist(){
  const ys=dyears();if(ui.hy!=='all'&&!ys.includes(+ui.hy))ui.hy=ys[0];
  $('#hybar').innerHTML=['all',...ys].map(y=>`<button class="chip" data-hy="${y}" aria-pressed="${String(ui.hy)===String(y)}">${y==='all'?'All years':y}</button>`).join('');
  const POS=['QB','RB','WR','TE','K','P'].filter(x=>ys.some(y=>S.drafts[y].some(p=>p[5]===x)));
  if(ui.hp&&!POS.includes(ui.hp))ui.hp='';
  $('#hpbar').innerHTML=['',...POS].map(x=>`<button class="chip" data-hp="${x}" aria-pressed="${(ui.hp||'')===x}">${x||'All positions'}</button>`).join('');
  $('#ht').innerHTML=`<option value="">All teams</option>`+S.teams.map(t=>`<option${t===ui.ht?' selected':''}>${esc(t)}</option>`).join('');
  const nxt=Math.min(...S.years);$('#startDraft').textContent=`Start the ${nxt} draft`;
  const row=(y,p,lab)=>{const N=S.drafts[y].length/5;const inr=p[0]-(p[1]-1)*Math.round(N);
    return `<div class="prow"><span class="n">${lab?`${y}<br>`:''}${p[1]}.${String(inr).padStart(2,'0')}</span><span class="t"><span class="tn"${tc(p[2])}>${esc(p[2])}</span>${p[3]?`<small>${esc(p[3])}</small>`:''}</span>${editing&&!lab?`<span class="pin"><input type="text" data-y="${y}" data-p="${p[0]}" data-f="4" value="${esc(p[4])}" placeholder="Player drafted" aria-label="Player at pick ${p[0]}"><input type="text" data-y="${y}" data-p="${p[0]}" data-f="5" value="${esc(p[5]||'')}" placeholder="Pos" aria-label="Position" maxlength="3"><input type="text" data-y="${y}" data-p="${p[0]}" data-f="6" value="${esc(p[6]||'')}" placeholder="NFL" aria-label="NFL team" maxlength="3"></span>`:`<span class="p">${esc(p[4])||'<span class="status">Not picked yet</span>'}${p[5]||p[6]?`<small class="pm">${[p[5],p[6]].filter(Boolean).map(esc).join(' · ')}</small>`:''}</span>`}</div>`};
  // Filters: team (only that team's picks), position, and text search. Any of them on
  // shows matching picks year by year; with none, a single year shows round by round.
  const q=ui.q.trim().toLowerCase();
  const ok=p=>(!ui.ht||p[2]===ui.ht)&&(!ui.hp||p[5]===ui.hp)&&(!q||[p[4],p[6]||''].join(' ').toLowerCase().includes(q));
  const showYs=ui.hy==='all'?ys:[+ui.hy];
  const filtered=!!(ui.ht||ui.hp||q);
  let total=0;
  const html=showYs.map(y=>{
    const ps=S.drafts[y].filter(ok);total+=ps.length;
    if(!ps.length)return '';
    if(!filtered&&showYs.length===1)return [1,2,3,4,5].map(r=>`<section class="rd"><h3>Round ${r}</h3>${ps.filter(p=>p[1]===r).map(p=>row(y,p)).join('')}</section>`).join('');
    return `<section class="rd"><h3>${y}<span class="status" style="font:500 15px Barlow,sans-serif;margin-left:8px">${ps.length} pick${ps.length===1?'':'s'}</span></h3>${ps.map(p=>row(y,p)).join('')}</section>`;
  }).join('');
  const summary=filtered?`<p class="status" style="margin:6px 0 0"><b>${total}</b> pick${total===1?'':'s'}${ui.ht?` by <span class="tn"${tc(ui.ht)}>${esc(ui.ht)}</span>`:''}${ui.hp?` · ${esc(ui.hp)} only`:''}${q?` · matching “${esc(ui.q.trim())}”`:''}${ui.hy==='all'?' · all years':' · '+esc(ui.hy)} <button class="chip" id="hclear" style="margin-left:6px;min-height:32px;padding:4px 10px">Clear filters</button></p>`:'';
  $('#hist').innerHTML=summary+(html||'<p class="empty" style="margin-top:14px">No picks match.</p>')+'<div style="height:40px"></div>';
  const c=$('#hclear');if(c)c.onclick=()=>{ui.ht='';ui.hp='';ui.q='';$('#q').value='';keep();renderHist()};
}
$('#hybar').addEventListener('click',e=>{const b=e.target.closest('[data-hy]');if(!b)return;ui.hy=b.dataset.hy==='all'?'all':+b.dataset.hy;keep();renderHist()});
$('#hpbar').addEventListener('click',e=>{const b=e.target.closest('[data-hp]');if(!b)return;ui.hp=b.dataset.hp;keep();renderHist()});
$('#ht').onchange=e=>{ui.ht=e.target.value;if(ui.ht)ui.hy='all';keep();renderHist()};
$('#q').oninput=e=>{ui.q=e.target.value;renderHist()};
$('#hist').addEventListener('input',e=>{const i=e.target.closest('input[data-p]');if(!i)return;const p=S.drafts[i.dataset.y].find(p=>p[0]===+i.dataset.p);while(p.length<7)p.push('');const f=+i.dataset.f;p[f]=f===4?i.value:i.value.trim().toUpperCase();markDirty()});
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
  const bk=S.baked&&!Array.isArray(S.baked)?{...S.baked}:{};
  for(const ev of EV){const i=evInfo.get(ev.id);if(!i||bk[ev.id])continue;
    if(ev.type==='trade'&&i.status!=='bad')bk[ev.id]=i.status==='conflict'?'conflict':'live';
    if(ev.type==='reverse'&&i.status==='applied')bk[ev.id]='applied'}
  S.baked=bk;
  const body=JSON.stringify(S);
  try{
    if(!sha){const r=await fetch(`${API}?ref=${REPO.branch}&t=${Date.now()}`,{headers:ghHeaders(),cache:'no-store'});if(r.ok)sha=(await r.json()).sha}
    const r=await fetch(API,{method:'PUT',headers:{...ghHeaders(),'Content-Type':'application/json'},body:JSON.stringify({message:'Update league data from the app',content:utf8b64(body),sha,branch:REPO.branch})});
    if(r.status===409||r.status===422){sha=null;throw Object.assign(new Error('conflict'),{code:'conflict'})}
    if(r.status===401)throw Object.assign(new Error('auth'),{code:'auth'});
    if(r.status===403||r.status===404)throw Object.assign(new Error('perm'),{code:'perm'});
    if(!r.ok)throw new Error('HTTP '+r.status);
    const j=await r.json();sha=j.content.sha;dirty=false;loadedAt=Date.now();
    B=clone(S);ls.set('bbdl-data',B);ls.set('bbdl-sha',sha);ls.set('bbdl-loaded',loadedAt);
    $('#savemsg').textContent='Saved. Everyone sees it next time they open the app.';showUpdated();
    clearTimeout(toastT);toastT=setTimeout(()=>{if(!dirty)$('#savebar').hidden=true},3000);
  }catch(e){
    $('#saveNow').hidden=false;
    $('#savemsg').textContent=e.code==='conflict'?'The data changed somewhere else. Tap Save to overwrite it, or ↻ after discarding.':e.code==='auth'?'Your sign-in key has expired. Sign in again under Commissioner.':e.code==='perm'?'That key can\'t write to the league repo. Check it under Commissioner.':'Couldn\'t save (no connection?). Tap Save to try again.';
  }finally{saving=false}
}
$('#saveNow').onclick=save;
$('#edBtn').onclick=()=>{editing=!editing;render()};
$('#refreshBtn').onclick=()=>{checkUpdate();refresh(false)};
addEventListener('beforeunload',e=>{if(dirty){e.preventDefault()}});

function openCommish(){
  const where=REPO?`${esc(REPO.owner)}/${esc(REPO.repo)}`:'the league repo';
  $('#ov').innerHTML=`<div class="ov"><form class="dlg" id="cf"><h2>Commissioner sign-in</h2>
  ${token?`<p>You're signed in on this phone and can edit with the <b>Edit</b> button.</p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="cout">Sign out</button><button type="button" class="btn pri" id="cdone">Done</button></div>`:
  `<p class="status">Only the commissioner needs this. Everyone else can just browse.</p>
  <ol><li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub's new token page</a> in a web browser (the GitHub app doesn't have it). Name it "BBDL app" and pick the longest expiration.</li><li>Under <b>Repository access</b> choose <b>Only select repositories</b> and pick <b>${where}</b>.</li><li>Under <b>Permissions</b> set <b>Contents</b> to <b>Read and write</b>, tap <b>Generate token</b> and copy it (it starts with github_pat_).</li></ol>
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

/* ---------- The BBDL Invitational (golf) ----------
   Setup (teams, foursomes, course, hole rules) lives in data.json under "golf" and is
   edited by the commissioner. Scores are entries in the shared Firebase "golf" log:
   anyone can post a hole score, the newest entry for a match + hole wins, and nothing
   is ever erased, so a wrong score is fixed by entering it again. */
const GFMT={bestball:'Best ball',scramble:'Scramble',alternate:'Alternate shot',singles:'Singles'};
const perPlayer=f=>f==='bestball'||f==='singles';
let GS=ls.get('bbdl-golf-scores',[]),gPoll=null,gui={view:'board',match:null,hole:1};
function golfDefault(){
  return {name:'The BBDL Invitational',year:new Date().getFullYear()+1,date:'',course:'',
    teams:[{name:'Team 1',color:'#1f4fa3',text:'#ffffff',players:[]},{name:'Team 2',color:'#b3261e',text:'#ffffff',players:[]}],
    holes:Array.from({length:18},(_,i)=>({par:4,note:'',bonus:0})),matches:[]};
}
const G=()=>S&&S.golf;
const gkey=()=>String(G()?(G().key||G().year):'');
const gTeamStyle=i=>{const t=G().teams[i];return ` style="background:${esc(t.color)};color:${esc(t.text)}"`};

async function fetchGolf(){
  if(!FS||!G())return;
  try{
    const out=[];let tok='';
    do{
      const r=await fetch(`${FS}/golf?pageSize=300&key=${encodeURIComponent(FB.apiKey)}${tok?'&pageToken='+encodeURIComponent(tok):''}`,{cache:'no-store'});
      if(!r.ok)return;
      const j=await r.json();
      for(const d of j.documents||[]){const f=d.fields||{},g=k=>f[k]&&f[k].stringValue||'';
        let sc=null;try{sc=JSON.parse(g('s')||'null')}catch(e){}
        out.push({id:d.name.split('/').pop(),t:d.createTime,ev:g('ev'),m:g('m'),h:+g('h'),s:sc,by:g('by')})}
      tok=j.nextPageToken||'';
    }while(tok);
    out.sort((a,b)=>a.t<b.t?-1:a.t>b.t?1:0);
    GS=out;ls.set('bbdl-golf-scores',GS);
    if(!$('#v-golf').hidden&&!$('#ov').innerHTML)renderGolf();
  }catch(e){}
}
async function postGolf(e){
  const fields={ev:{stringValue:gkey()},m:{stringValue:e.m},h:{stringValue:String(e.h)},s:{stringValue:JSON.stringify(e.s)},by:{stringValue:e.by||''}};
  const r=await fetch(`${FS}/golf?key=${encodeURIComponent(FB.apiKey)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fields})});
  if(!r.ok)throw new Error('HTTP '+r.status);
  const d=await r.json();
  GS.push({id:d.name.split('/').pop(),t:d.createTime,ev:gkey(),m:e.m,h:e.h,s:e.s,by:e.by});ls.set('bbdl-golf-scores',GS);
}
function golfPolling(on){clearInterval(gPoll);gPoll=null;if(on&&FS){fetchGolf();gPoll=setInterval(()=>{if(document.visibilityState==='visible')fetchGolf()},15000)}}

// Latest entry for each match + hole in this year's event.
function latest(){
  // Scores for a hole are merged, so one player can post just their own score without
  // wiping anyone else's. Bonus picks are simply the newest entry.
  const L=new Map();
  for(const e of GS){if(e.ev!==gkey()||!e.s||typeof e.s!=='object')continue;const k=e.m+'|'+e.h,p=L.get(k);
    L.set(k,e.m==='bonus'||!p?{...e,s:{...e.s}}:{...e,s:{...p.s,...e.s}})}
  return L;
}
function sideScore(m,side,s){
  if(!s)return null;
  if(perPlayer(m.format)){const v=m[side].map(p=>s[p]).filter(x=>Number.isFinite(x));return v.length?Math.min(...v):null}
  return Number.isFinite(s[side])?s[side]:null;
}
function matchState(m,L){
  let diff=0,played=0,thru=0;const holes=[];
  for(let h=1;h<=18;h++){const e=L.get(m.id+'|'+h),a=sideScore(m,'a',e&&e.s),b=sideScore(m,'b',e&&e.s);
    if(a==null||b==null){holes.push(null);continue}
    played++;thru=h;const w=a<b?'a':b<a?'b':'h';if(w==='a')diff++;if(w==='b')diff--;holes.push(w)}
  const left=18-played,done=played===18||Math.abs(diff)>left;
  let pa=0,pb=0;if(done){if(diff>0)pa=m.pts;else if(diff<0)pb=m.pts;else{pa=pb=m.pts/2}}
  let label;
  if(!played)label='Not started';
  else if(done)label=diff===0?'Halved':`${Math.abs(diff)}&${left}`.replace(/&0$/,' UP');
  else label=diff===0?`All square thru ${thru}`:`${Math.abs(diff)} UP thru ${thru}`;
  if(played&&diff!==0)label=diff>0?'◀ '+label:label+' ▶';
  return {diff,played,thru,done,pa,pb,label,holes,lead:diff>0?0:diff<0?1:-1};
}
function bonusPoints(L){
  const pts=[0,0],wins=[];
  G().holes.forEach((ho,i)=>{if(!ho.bonus)return;const e=L.get('bonus|'+(i+1));if(e&&e.s&&(e.s.team===0||e.s.team===1)){pts[e.s.team]+=ho.bonus;wins.push({h:i+1,team:e.s.team,player:e.s.player||''})}});
  return {pts,wins};
}
const fmtPts=n=>Number.isInteger(n)?String(n):(Math.floor(n)?Math.floor(n):'')+'½';

function renderGolf(){
  const box=$('#golf');
  if(!G()){box.innerHTML=`<div class="con"><h1>The BBDL Invitational</h1><div class="empty"><p><strong>No tournament set up yet.</strong></p><p>${token?'Tap Edit, then Set up the tournament.':'It shows up here once the commissioner sets it up.'}</p>${editing?'<button class="btn pri" id="gSetup">Set up the tournament</button>':''}</div></div>`;
    const b=$('#gSetup');if(b)b.onclick=()=>{S.golf=golfDefault();openGolfSetup()};return}
  if(gui.view==='match'&&G().matches.some(m=>m.id===gui.match))return renderScorecard();
  const g=G(),L=latest(),states=g.matches.map(m=>({m,st:matchState(m,L)})),bon=bonusPoints(L);
  const tot=[0,0],proj=[0,0];
  for(const {m,st} of states){tot[0]+=st.pa;tot[1]+=st.pb;if(st.done){proj[0]+=st.pa;proj[1]+=st.pb}else if(st.played){if(st.lead===0)proj[0]+=m.pts;else if(st.lead===1)proj[1]+=m.pts;else{proj[0]+=m.pts/2;proj[1]+=m.pts/2}}}
  tot[0]+=bon.pts[0];tot[1]+=bon.pts[1];proj[0]+=bon.pts[0];proj[1]+=bon.pts[1];
  const avail=g.matches.reduce((a,m)=>a+m.pts,0)+g.holes.reduce((a,h)=>a+(h.bonus||0),0);
  const anyLive=states.some(x=>x.st.played&&!x.st.done);
  // individual stroke play, for formats where each player posts a score
  const ind=new Map();
  for(const m of g.matches){if(!perPlayer(m.format))continue;
    for(let h=1;h<=18;h++){const e=L.get(m.id+'|'+h);if(!e||!e.s)continue;
      for(const p of [...m.a,...m.b])if(Number.isFinite(e.s[p])){const r=ind.get(p)||{p,team:m.a.includes(p)?0:1,str:0,par:0,n:0};r.str+=e.s[p];r.par+=g.holes[h-1].par;r.n++;ind.set(p,r)}}}
  const indRows=[...ind.values()].sort((a,b)=>(a.str-a.par)-(b.str-b.par)||b.n-a.n);
  const toPar=n=>n===0?'E':n>0?'+'+n:String(n);
  box.innerHTML=`
  <div class="ghead"><h1>${esc(g.name)}</h1><p class="status">${[g.year,g.date,g.course].filter(Boolean).map(esc).join(' · ')}</p></div>
  <div class="gscore">
    ${[0,1].map(i=>`<div class="gteam"${gTeamStyle(i)}><span>${esc(g.teams[i].name)}</span><b>${fmtPts(tot[i])}</b>${anyLive?`<small>projected ${fmtPts(proj[i])}</small>`:''}</div>`).join('')}
  </div>
  <p class="status" style="text-align:center;margin:6px 0 0">${fmtPts(avail/2+0.5)} points wins it · ${fmtPts(avail)} points available${FS?' · updates every 15 seconds':''}</p>
  <h2 class="gh2">Matches</h2>
  ${states.length?states.map(({m,st})=>`<button class="gmatch" data-m="${esc(m.id)}">
    <span class="gside${st.lead===0?' lead':''}"><i${gTeamStyle(0)}></i>${m.a.map(esc).join(' & ')||'TBD'}</span>
    <span class="gst${st.done?' done':''}">${st.lead>=0&&st.played?`<i${gTeamStyle(st.lead)}>${esc(st.label)}</i>`:esc(st.label)}<small>${esc(GFMT[m.format])}${m.tee?' · '+esc(m.tee):''}${m.pts!==1?' · '+fmtPts(m.pts)+' pts':''}</small></span>
    <span class="gside r${st.lead===1?' lead':''}">${m.b.map(esc).join(' & ')||'TBD'}<i${gTeamStyle(1)}></i></span>
  </button>`).join(''):'<p class="status">No foursomes set yet.</p>'}
  ${bon.wins.length?`<h2 class="gh2">Bonus holes</h2>${bon.wins.map(w=>`<div class="gbon"><b>Hole ${w.h}</b> <span class="tn"${gTeamStyle(w.team)}>${esc(w.player||g.teams[w.team].name)}</span> <span class="status">+${fmtPts(g.holes[w.h-1].bonus)} for ${esc(g.teams[w.team].name)}</span></div>`).join('')}`:''}
  ${indRows.length?`<h2 class="gh2">Individual leaderboard</h2><div class="gind">${indRows.map((r,i)=>`<div><span class="status">${i+1}</span><span><i${gTeamStyle(r.team)}></i>${esc(r.p)}</span><b>${toPar(r.str-r.par)}</b><span class="status">thru ${r.n}</span></div>`).join('')}</div>`:''}
  <h2 class="gh2">Course and hole rules</h2>
  <div class="gholes">${g.holes.map((h,i)=>`<div class="${h.note||h.bonus?'sp':''}"><b>${i+1}</b><span>Par ${h.par}</span><span>${h.note?esc(h.note):''}${h.bonus?` <span class="tag live">+${fmtPts(h.bonus)} pt</span>`:''}</span></div>`).join('')}</div>
  <div class="edonly" style="margin:18px 0"><button class="btn pri" id="gSetup">Edit tournament setup</button></div>
  <div style="height:30px"></div>`;
  box.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>{gui.view='match';gui.match=b.dataset.m;const st=matchState(G().matches.find(m=>m.id===gui.match),L);gui.hole=Math.min(18,(st.thru||0)+1);renderGolf();scrollTo(0,0)});
  const sb=$('#gSetup');if(sb)sb.onclick=openGolfSetup;
}

function renderScorecard(){
  const g=G(),m=g.matches.find(x=>x.id===gui.match),L=latest(),st=matchState(m,L),h=gui.hole,ho=g.holes[h-1];
  const e=L.get(m.id+'|'+h),cur=e&&e.s||{},be=L.get('bonus|'+h),bs=be&&be.s||{};
  const rowsA=perPlayer(m.format)?m.a.map(p=>({k:p,label:p,t:0})):[{k:'a',label:m.a.join(' & ')||g.teams[0].name,t:0}];
  const rowsB=perPlayer(m.format)?m.b.map(p=>({k:p,label:p,t:1})):[{k:'b',label:m.b.join(' & ')||g.teams[1].name,t:1}];
  const stepper=r=>`<div class="gstep"><span class="gname"><i${gTeamStyle(r.t)}></i>${esc(r.label)}</span><button type="button" data-d="-1" data-k="${esc(r.k)}">−</button><input inputmode="numeric" data-k="${esc(r.k)}" value="${Number.isFinite(cur[r.k])?cur[r.k]:''}" placeholder="${ho.par}"><button type="button" data-d="1" data-k="${esc(r.k)}">+</button></div>`;
  const allPl=[...m.a,...m.b];
  $('#golf').innerHTML=`
  <button class="btn" id="gBack" style="margin-top:14px">‹ Leaderboard</button>
  <div class="gcardh"><span${gTeamStyle(0)}>${m.a.map(esc).join(' & ')}</span><b>${st.lead>=0&&st.played?`<i${gTeamStyle(st.lead)}>${esc(st.label)}</i>`:esc(st.label)}</b><span${gTeamStyle(1)}>${m.b.map(esc).join(' & ')}</span></div>
  <p class="status" style="text-align:center;margin:4px 0 10px">${esc(GFMT[m.format])}${perPlayer(m.format)?' · each player enters their score, the best ball counts':' · one score per side'}</p>
  <div class="gholebar">${Array.from({length:18},(_,i)=>{const w=st.holes[i];return `<button data-h="${i+1}" class="${i+1===h?'on':''}"${w==='a'?gTeamStyle(0):w==='b'?gTeamStyle(1):''}>${i+1}${w==='h'?'<small>½</small>':''}</button>`}).join('')}</div>
  <div class="card ghole">
    <div class="row2"><h2>Hole ${h}</h2><span class="status">Par ${ho.par}</span></div>
    ${ho.note?`<div class="gnote">${esc(ho.note)}${ho.bonus?` <b>+${fmtPts(ho.bonus)} point${ho.bonus===1?'':'s'} for the team.</b>`:''}</div>`:ho.bonus?`<div class="gnote">Bonus hole: <b>+${fmtPts(ho.bonus)} point${ho.bonus===1?'':'s'}</b> for the winner's team.</div>`:''}
    ${rowsA.map(stepper).join('')}${rowsB.map(stepper).join('')}
    ${ho.bonus?`<label class="f" for="gbw">Bonus winner</label><select id="gbw" style="width:100%"><option value="">Not decided / nobody</option>${allPl.map(p=>`<option${bs.player===p?' selected':''}>${esc(p)}</option>`).join('')}${g.teams.map((t,i)=>`<option value="#${i}"${!bs.player&&bs.team===i?' selected':''}>${esc(t.name)} (team)</option>`).join('')}</select><p class="status" style="margin:4px 0 0">Bonus holes are decided across all foursomes, so the last pick entered counts.</p>`:''}
    <label class="f" for="gby">Who's entering?</label><select id="gby" style="width:100%"><option value="">Choose your name</option>${[...g.teams[0].players,...g.teams[1].players].map(p=>`<option${p===ls.get('bbdl-golfer','')?' selected':''}>${esc(p)}</option>`).join('')}</select>
    <p class="status" id="gerr">${e?`Last entered by ${esc(e.by||'someone')}. Enter again to correct it.`:''}</p>
    <button class="btn pri" id="gSave" style="width:100%">Save hole ${h}${h<18?' and go to '+(h+1):''}</button>
  </div>
  <div style="height:30px"></div>`;
  $('#gBack').onclick=()=>{gui.view='board';renderGolf();scrollTo(0,0)};
  $('#golf').querySelectorAll('[data-h]').forEach(b=>b.onclick=()=>{gui.hole=+b.dataset.h;renderScorecard()});
  $('#golf').querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>{const i=$('#golf').querySelector(`input[data-k="${CSS.escape(b.dataset.k)}"]`);const v=parseInt(i.value||ho.par,10)+ +b.dataset.d;i.value=Math.max(1,Math.min(15,v))});
  $('#gSave').onclick=async()=>{
    const by=$('#gby').value;if(!by){$('#gerr').textContent='Choose your name first.';return}
    if(!FS){$('#gerr').textContent='Live scoring isn\'t connected yet.';return}
    ls.set('bbdl-golfer',by);
    const s={};let bad=false;
    $('#golf').querySelectorAll('.gstep input').forEach(i=>{if(i.value==='')return;const v=parseInt(i.value,10);if(!(v>=1&&v<=15))bad=true;else s[i.dataset.k]=v});
    if(bad){$('#gerr').textContent='Scores need to be between 1 and 15.';return}
    const btn=$('#gSave');btn.disabled=true;$('#gerr').textContent='Saving…';
    try{
      if(Object.keys(s).length)await postGolf({m:m.id,h,s,by});
      if(ho.bonus){const v=$('#gbw').value,old=JSON.stringify(bs);
        const nb=v===''?{}:v[0]==='#'?{team:+v.slice(1)}:{team:g.teams[0].players.includes(v)?0:1,player:v};
        if(JSON.stringify(nb)!==old&&!(v===''&&!be))await postGolf({m:'bonus',h,s:nb,by})}
      if(h<18)gui.hole=h+1;renderScorecard();toastBar('Hole '+h+' saved',1500);
    }catch(err){btn.disabled=false;$('#gerr').textContent='Couldn\'t save. Check your signal and try again.'}
  };
}

function openGolfSetup(){
  const g=clone(G()||golfDefault());
  const draw=()=>{
    const pl=i=>g.teams[i].players;
    $('#ov').innerHTML=`<div class="ov"><form class="dlg" id="gf"><h2>Tournament setup</h2>
    <div class="two"><div><label class="f">Name</label><input type="text" id="gName" value="${esc(g.name)}" style="width:100%"></div><div><label class="f">Year</label><input type="text" inputmode="numeric" id="gYear" value="${esc(g.year)}" style="width:100%"></div><div><label class="f">Date</label><input type="text" id="gDate" value="${esc(g.date)}" placeholder="e.g. Aug 15" style="width:100%"></div><div><label class="f">Course</label><input type="text" id="gCourse" value="${esc(g.course)}" style="width:100%"></div></div>
    <h3 class="gh3">Teams</h3><div class="two">${[0,1].map(i=>`<div><div class="bar" style="margin:4px 0"><input type="text" data-tn="${i}" value="${esc(g.teams[i].name)}" style="flex:1"><input type="color" data-tc="${i}" value="${esc(g.teams[i].color)}" aria-label="Team colour" style="width:48px;height:44px;padding:2px"></div><label class="status">Players, one per line</label><textarea data-tp="${i}" rows="6" style="width:100%">${esc(g.teams[i].players.join('\n'))}</textarea></div>`).join('')}</div>
    <h3 class="gh3">Foursomes and matches</h3><p class="status">Pick each side's players. For best ball and singles every player enters a score; for scramble and alternate shot each side enters one.</p>
    ${g.matches.map((m,mi)=>`<div class="card gmset"><div class="bar" style="margin:0 0 6px"><b>Match ${mi+1}</b><select data-mf="${mi}">${Object.entries(GFMT).map(([k,v])=>`<option value="${k}"${m.format===k?' selected':''}>${v}</option>`).join('')}</select><input type="text" data-mt="${mi}" value="${esc(m.tee||'')}" placeholder="Tee time" style="width:100px"><label class="status">Pts <input type="text" inputmode="decimal" data-mp="${mi}" value="${m.pts}" style="width:56px"></label><span class="sp"></span><button type="button" class="btn" data-mx="${mi}">Remove</button></div>
      <div class="two">${['a','b'].map((sd,ti)=>`<div><span class="tn"${gTeamStyleOf(g,ti)}>${esc(g.teams[ti].name)}</span>${pl(ti).map(p=>`<label class="ck"><input type="checkbox" data-ms="${mi}|${sd}" value="${esc(p)}"${m[sd].includes(p)?' checked':''}>${esc(p)}</label>`).join('')||'<p class="status">Add players above first.</p>'}</div>`).join('')}</div></div>`).join('')}
    <button type="button" class="btn" id="gAddM">Add a match</button>
    <h3 class="gh3">Holes</h3><p class="status">Rules show on each hole while people score. Bonus points go to whichever team wins that hole's challenge.</p>
    <div class="ghset">${g.holes.map((h,i)=>`<div><b>${i+1}</b><select data-hp="${i}" aria-label="Par">${[3,4,5].map(p=>`<option${h.par===p?' selected':''}>${p}</option>`).join('')}</select><input type="text" data-hn="${i}" value="${esc(h.note)}" placeholder="Hole rule, e.g. Long drive hole!"><select data-hb="${i}" aria-label="Bonus points">${[0,0.5,1,2].map(v=>`<option value="${v}"${h.bonus===v?' selected':''}>${v?'+'+fmtPts(v)+' pt':'No bonus'}</option>`).join('')}</select></div>`).join('')}</div>
    <label class="ck" style="margin-top:14px"><input type="checkbox" id="gFresh">Start fresh: clear the leaderboard and all scores (use this when the real tournament or a new year starts)</label><p class="status" id="gferr"></p><div class="bar"><span class="sp"></span><button type="button" class="btn" id="gfc">Cancel</button><button class="btn pri">Save setup</button></div></form></div>`;
    const f=$('#gf');
    const read=()=>{g.name=$('#gName').value.trim()||'The BBDL Invitational';g.year=parseInt($('#gYear').value,10)||g.year;g.date=$('#gDate').value.trim();g.course=$('#gCourse').value.trim();
      f.querySelectorAll('[data-tn]').forEach(x=>g.teams[x.dataset.tn].name=x.value.trim()||('Team '+(+x.dataset.tn+1)));
      f.querySelectorAll('[data-tc]').forEach(x=>{const t=g.teams[x.dataset.tc];t.color=x.value;const c=x.value.replace('#',''),lum=(parseInt(c.slice(0,2),16)*299+parseInt(c.slice(2,4),16)*587+parseInt(c.slice(4,6),16)*114)/1000;t.text=lum>150?'#111111':'#ffffff'});
      f.querySelectorAll('[data-tp]').forEach(x=>g.teams[x.dataset.tp].players=[...new Set(x.value.split(/\n|,/).map(s=>s.trim()).filter(Boolean))]);
      g.matches.forEach((m,mi)=>{const q=s=>f.querySelector(`[${s}="${mi}"]`);m.format=q('data-mf').value;m.tee=q('data-mt').value.trim();m.pts=parseFloat(q('data-mp').value)||1;
        for(const sd of ['a','b'])m[sd]=[...f.querySelectorAll(`[data-ms="${mi}|${sd}"]:checked`)].map(c=>c.value).filter(p=>g.teams[sd==='a'?0:1].players.includes(p))});
      f.querySelectorAll('[data-hp]').forEach(x=>g.holes[x.dataset.hp].par=+x.value);
      f.querySelectorAll('[data-hn]').forEach(x=>g.holes[x.dataset.hn].note=x.value.trim());
      f.querySelectorAll('[data-hb]').forEach(x=>g.holes[x.dataset.hb].bonus=+x.value);};
    f.querySelectorAll('[data-tp]').forEach(x=>x.onchange=()=>setTimeout(()=>{if(!document.body.contains(x))return;read();draw()},0));
    $('#gAddM').onclick=()=>{read();g.matches.push({id:'m'+Date.now().toString(36),format:'bestball',a:[],b:[],pts:1,tee:''});draw()};
    f.querySelectorAll('[data-mx]').forEach(b=>b.onclick=()=>{read();g.matches.splice(+b.dataset.mx,1);draw()});
    $('#gfc').onclick=()=>{$('#ov').innerHTML='';if(S.golf&&!B.golf&&!dirty)delete S.golf;renderGolf()};
    f.onsubmit=e=>{e.preventDefault();read();
      const bad=g.matches.findIndex(m=>(m.format==='singles'&&(m.a.length!==1||m.b.length!==1))||!m.a.length||!m.b.length);
      if(bad>=0){$('#gferr').textContent=`Match ${bad+1} needs players on both sides${g.matches[bad].format==='singles'?' (one each for singles)':''}.`;return}
      if(!g.key||$('#gFresh').checked)g.key=String(g.year).slice(0,4)+Math.random().toString(36).slice(2,6);
    S.golf=g;$('#ov').innerHTML='';commit('Tournament saved')};
  };
  draw();
}
function gTeamStyleOf(g,i){const t=g.teams[i];return ` style="background:${esc(t.color)};color:${esc(t.text)}"`}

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

// App updates: check for a new version on open, on ↻ and when the app comes back to the
// foreground, and reload into it as soon as it's installed (unless edits are unsaved).
let swReg=null;
const checkUpdate=()=>{if(swReg)swReg.update().catch(()=>{})};
if('serviceWorker' in navigator&&location.protocol!=='file:'){
  const hadController=!!navigator.serviceWorker.controller;let reloading=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!hadController||reloading||dirty||saving)return;reloading=true;location.reload()});
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(r=>{swReg=r;checkUpdate()}).catch(()=>{});
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')return;checkUpdate();if(Date.now()-loadedAt>60000)refresh(true)});

/* ---------- boot ---------- */
addEventListener('hashchange',()=>{ui.view=location.hash.slice(1);keep();route();scrollTo(0,0)});
if(!location.hash&&ui.view)history.replaceState(null,'','#'+ui.view);
route();
refresh(true);
}
