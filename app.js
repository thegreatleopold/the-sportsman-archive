/* Hunt History v1.1 — Google-authenticated, family-scoped Firestore + protected Firebase Storage. */
'use strict';
import {firebaseConfig} from './firebase-config.js';
import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,signInWithRedirect,getRedirectResult,onAuthStateChanged,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,collection,collectionGroup,getDoc,getDocs,setDoc,addDoc,deleteDoc,updateDoc,writeBatch,runTransaction,serverTimestamp,Timestamp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {getStorage,ref,uploadBytes,getBlob,deleteObject} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-storage.js';

const $=id=>document.getElementById(id);
const safe=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const lines=s=>safe(s).replace(/\n/g,'<br>');
const stamp=()=>new Date().toISOString();
const safeURL=s=>{try{const url=new URL(s);return url.protocol==='https:'&&url.hostname.includes('.')}catch{return false}};
const typeName=t=>({harvest:'Harvest',trip:'Hunting trip',memory:'Hunting memory'})[t]||'Memory';
const image=s=>`assets/${['deer','elk','duck','goose','pheasant'].includes(String(s).toLowerCase())?String(s).toLowerCase():'elk'}.webp`;
const empty=(title,detail)=>`<div class="empty-state"><strong>${safe(title)}</strong><p>${safe(detail)}</p></div>`;
const opts=(select,values,preserve)=>{select.innerHTML=values.map(v=>`<option value="${safe(v.value)}">${safe(v.label)}</option>`).join('');if(values.some(v=>v.value===preserve))select.value=preserve};
const yearsort=rows=>[...rows].sort((a,b)=>b.year-a.year||b.month-a.month||b.day-a.day);
const labelDate=e=>`${e.month?new Date(2020,e.month-1,1).toLocaleString('en',{month:'long'})+' ':''}${e.day?e.day+', ':''}${e.year}`;
const id=()=>crypto.randomUUID();
let app,auth,db,storage;
let account=null,groups=[],families=[],entries=[],hunters=[],identities={},family='all',view='home',selectedHunter=null,selectedEntry=null,editing=null,mediaUrls=[],busy=false;
const group=fid=>groups.find(g=>g.id===fid);
const member=fid=>!!group(fid);
const admin=fid=>group(fid)?.role==='admin';
const canEdit=e=>e.uploader===account?.uid||admin(e.familyId);
const hunterName=e=>hunters.find(h=>h.id===e.hunter&&h.familyId===e.familyId)?.name||'Unknown hunter';
const readable=uid=>uid===account?.uid?account.displayName||account.email:identities[uid]||'Family member';
const scoped=()=>entries.filter(e=>!e.deleted&&(family==='all'||e.familyId===family));
const shownHunters=()=>hunters.filter(h=>(family==='all'||h.familyId===family));
const speciesList=()=>[...new Set(families.filter(f=>family==='all'||f.id===family).flatMap(f=>f.species||[]))];
const hKey=h=>`${h.familyId}/${h.id}`;
const tell=t=>{const box=$('toast');box.textContent=t;box.classList.add('show');setTimeout(()=>box.classList.remove('show'),4500)};
const errorMsg=e=>({ 'auth/popup-blocked':'Your browser blocked the sign-in popup. Trying redirect sign-in.','auth/unauthorized-domain':'Add this website domain to Firebase Authentication authorized domains.','permission-denied':'Access denied. Check your family membership and deployed Firebase security rules.','storage/unauthorized':'Cloud album access denied by family privacy rules.' })[e.code]||e.message||String(e);
const respond=e=>{console.error(e);tell(errorMsg(e))};
function busyRun(fn){if(busy)return;busy=true;Promise.resolve().then(fn).catch(respond).finally(()=>busy=false)}
function setView(next){view=next;document.querySelectorAll('.view').forEach(node=>node.classList.toggle('hidden',node.id!==next+'View'));document.querySelectorAll('.nav-btn').forEach(b=>b.classList.toggle('active',b.dataset.view===next));render();document.querySelector('.context-bar').scrollIntoView({behavior:'smooth',block:'start'})}
function closeDialogs(){document.querySelectorAll('dialog[open]').forEach(d=>d.close())}
async function reload(){
  if(!account)return;
  // User-owned references are only an index: never treat them as proof of membership.
  const refs=await getDocs(collection(db,'users',account.uid,'familyRefs'));
  const next=[];
  for(const row of refs.docs){
    try{
      const membership=await getDoc(doc(db,'families',row.id,'members',account.uid));
      if(!membership.exists())continue;
      const familyDoc=await getDoc(doc(db,'families',row.id));
      if(familyDoc.exists())next.push({id:row.id,...familyDoc.data(),role:membership.data().role});
    }catch(e){console.warn('Inaccessible or revoked family',row.id,e.code)}
  }
  groups=next;families=next.map(({role,...f})=>f);
  if(family!=='all'&&!member(family))family=groups.length===1?groups[0].id:'all';
  if(family==='all'&&groups.length===1)family=groups[0].id;
  const perFamily=await Promise.all(groups.map(async g=>{
    const [e,h,m]=await Promise.all([getDocs(collection(db,'families',g.id,'events')),getDocs(collection(db,'families',g.id,'hunters')),getDocs(collection(db,'families',g.id,'members'))]);
    return {e:e.docs.map(d=>({id:d.id,...d.data()})),h:h.docs.map(d=>({id:d.id,familyId:g.id,...d.data()})),m:m.docs.map(d=>({uid:d.id,...d.data()}))};
  }));
  entries=perFamily.flatMap(x=>x.e);hunters=perFamily.flatMap(x=>x.h);identities=Object.fromEntries(perFamily.flatMap(x=>x.m).map(m=>[m.uid,m.email]));
  render();
}
function render(){
  const fChoices=[...(groups.length>1?[{value:'all',label:'All my families'}]:[]),...groups.map(g=>({value:g.id,label:g.name}))];
  opts($('familySelect'),fChoices,family);
  const scope=family==='all'?'your families':group(family)?.name||'your family archive';
  $('contextHeading').textContent=`Welcome to ${scope}.`;
  $('contextSub').textContent=groups.length?'Only events from families you belong to are shown.':'Create a family or join with an invitation to begin.';
  $('sessionName').textContent=account?.displayName||account?.email||'SIGN IN REQUIRED';
  $('addTop').disabled=!groups.length;
  $('addSpecies').classList.toggle('hidden',family==='all'||!admin(family));
  renderHome();renderFilters();renderTimeline();renderHunters();
}
function card(e){return `<article class="entry-card"><button class="entry-photo" data-open="${safe(e.id)}" aria-label="Open ${safe(e.title)}"><img src="${image(e.species)}" alt="${safe(e.species)} artwork" loading="lazy"><span class="photo-label">${safe(typeName(e.type))}</span></button><div class="entry-card-body"><span class="entry-meta">${safe(labelDate(e))} · ${safe(group(e.familyId)?.name)}</span><h3>${safe(e.title)}</h3><p>${safe(hunterName(e))} · ${safe(e.species)}</p><div class="entry-bottom"><span>${safe(typeName(e.type))}</span><button class="text-link" data-open="${safe(e.id)}">Open memory & album ↗</button></div></div></article>`}
function renderHome(){
  const all=scoped(),species=speciesList();
  $('speciesGrid').innerHTML=species.map(s=>`<button class="species-card" data-species="${safe(s)}"><img alt="${safe(s)}" loading="lazy" src="${image(s)}"><span class="species-card-content"><strong>${safe(s)}</strong><small>${all.filter(e=>e.species===s).length} memories</small><b>↗</b></span></button>`).join('')||empty('No animal timelines','Create a family to begin.');
  $('homeEntries').innerHTML=yearsort(all).slice(0,3).map(card).join('')||empty('A story starts here','Add a family and your first hunting memory.');
  const distinct=[...new Set(all.map(e=>e.familyId+'/'+e.hunter))];
  $('statsBlock').innerHTML=[[all.length,'Memories'],[distinct.length,'Hunters'],[species.length,'Animal timelines'],[all.length?Math.min(...all.map(e=>e.year)):'—','Earliest year']].map(([val,key])=>`<div class="stat"><strong>${safe(val)}</strong><small>${safe(key)}</small></div>`).join('');
  $('miniHunters').innerHTML=shownHunters().filter(h=>all.some(e=>e.familyId===h.familyId&&e.hunter===h.id)).slice(0,5).map(h=>`<button class="mini-hunter" data-hunter="${safe(hKey(h))}"><span class="hunter-avatar">${safe(h.name.slice(0,1))}</span><span><strong>${safe(h.name)}</strong><small>${safe(group(h.familyId)?.name)}</small></span><i>↗</i></button>`).join('')||'<p class="historical-note">Your family hunters will appear here.</p>';
}
function renderFilters(){
  const h=$('hunterFilter').value,s=$('speciesFilter').value;
  opts($('speciesFilter'),[{value:'all',label:'All animals'},...speciesList().map(x=>({value:x,label:x}))],s);
  opts($('hunterFilter'),[{value:'all',label:'All hunters'},...shownHunters().map(x=>({value:hKey(x),label:`${x.name} · ${group(x.familyId)?.name}`}))],h);
}
function renderTimeline(){
  const s=$('speciesFilter').value,h=$('hunterFilter').value,t=$('typeFilter').value,y=$('yearFilter').value.trim();
  const all=yearsort(scoped().filter(e=>(s==='all'||e.species===s)&&(h==='all'||`${e.familyId}/${e.hunter}`===h)&&(t==='all'||e.type===t)&&(!y||String(e.year)===y)));
  $('resultsCount').textContent=`${all.length} ${all.length===1?'memory':'memories'} in this view`;
  let last; $('timelineEntries').innerHTML=all.map(e=>{const mark=e.year!==last?`<div class="year-divider">${e.year}</div>`:'';last=e.year;return mark+card(e)}).join('')||empty('No memories match','Try another hunter, species, or year.');
}
function renderHunters(){
  const hs=shownHunters();
  $('hunterGrid').innerHTML=hs.map(h=>`<button class="hunter-card" data-hunter="${safe(hKey(h))}"><span class="hunter-avatar">${safe(h.name.slice(0,1))}</span><span><strong>${safe(h.name)}</strong><small>${safe(group(h.familyId)?.name)} · ${scoped().filter(e=>e.familyId===h.familyId&&e.hunter===h.id).length} memories</small></span><span class="tile-arrow">↗</span></button>`).join('')||empty('No hunters yet','Add a historical hunter to a memory.');
  const h=hs.find(x=>hKey(x)===selectedHunter),panel=$('hunterHistory');
  if(!h){panel.classList.add('hidden');return}
  const all=yearsort(scoped().filter(e=>e.familyId===h.familyId&&e.hunter===h.id));panel.classList.remove('hidden');
  panel.innerHTML=`<span class="eyebrow">HUNTER HISTORY · ALL SPECIES</span><h2>${safe(h.name)}'s hunting history</h2><p class="historical-note">${safe(group(h.familyId)?.name)} · This hunter does not need a sign-in account.</p><div class="detail-tools"><button class="btn btn-outline" id="hunterAll">All hunting history</button><button class="btn btn-outline" id="hunterHarvests">Harvests only</button></div><div class="entry-list" id="hunterEntryList">${all.map(card).join('')||empty('No entries','Add a memory to begin this history.')}</div>`;
}
function chooseFamily(fid){if(fid!=='all'&&!member(fid))return;family=fid;selectedHunter=null;render()}
async function renderFamilies(){
  $('familyRoster').innerHTML=groups.length?`<p class="historical-note">Your private family groups:</p>${groups.map(g=>`<div class="correction"><strong>${safe(g.name)}</strong><small> · ${safe(g.role)}</small><p>${safe((g.species||[]).join(', ')||'No animal timelines yet')}</p></div>`).join('')}`:empty('No families yet','Create a group or use a private invitation code.');
  const own=groups.filter(g=>admin(g.id));$('inviteSection').classList.toggle('hidden',!own.length);
  opts($('inviteFamily'),own.map(g=>({value:g.id,label:g.name})),$('inviteFamily').value);
  const members=await Promise.all(groups.map(async g=>{
    const list=await getDocs(collection(db,'families',g.id,'members'));
    return `<section class="detail-section"><h3>${safe(g.name)} · Members</h3>${list.docs.map(m=>`<div class="correction"><strong>${safe(m.data().email)}</strong> · ${safe(m.data().role)}${admin(g.id)&&m.id!==g.ownerUid?` <button type="button" class="text-link" data-remove-member="${safe(g.id)}/${safe(m.id)}">Remove membership</button>`:''}</div>`).join('')}${admin(g.id)?`<button type="button" class="text-link" data-restore="${safe(g.id)}">Restore a deleted record</button>`:''}</section>`;
  }));
  $('familyRoster').insertAdjacentHTML('beforeend',members.join(''));
}
async function makeFamily(ev){
  ev.preventDefault();const name=$('newFamilyName').value.trim();if(!name)return;
  const f=doc(collection(db,'families'));const batch=writeBatch(db);
  batch.set(f,{name,ownerUid:account.uid,species:['Deer'],createdAt:serverTimestamp()});
  batch.set(doc(db,'families',f.id,'members',account.uid),{uid:account.uid,email:account.email.toLowerCase(),role:'admin',joinedAt:serverTimestamp(),inviteCode:''});
  batch.set(doc(db,'users',account.uid,'familyRefs',f.id),{familyId:f.id});
  await batch.commit();$('newFamilyName').value='';await reload();await renderFamilies();tell(`${name} is ready. You're its administrator.`);
}
async function invite(ev){
  ev.preventDefault();const fid=$('inviteFamily').value,email=$('inviteEmail').value.trim().toLowerCase();if(!admin(fid)||!email)throw Error('Select one of your administered families and a Google email.');
  const secret=`HH-${id()}-${id()}`;
  await setDoc(doc(db,'invitations',secret),{familyId:fid,email,issuedBy:account.uid,createdAt:serverTimestamp(),expiresAt:Timestamp.fromDate(new Date(Date.now()+7*24*60*60*1000)),claimedBy:null,claimedAt:null});
  $('newInvitation').textContent=`Invitation for ${email}: ${secret} — give this code to your relative privately. It expires in 7 days.`;
  $('inviteEmail').value='';tell('Invitation generated. Share the code privately.');
}
async function joinFamily(ev){
  ev.preventDefault();const code=$('inviteCode').value.trim();if(!code)return;
  const inviteRef=doc(db,'invitations',code);
  await runTransaction(db,async tx=>{
    const inviteDoc=await tx.get(inviteRef);
    if(!inviteDoc.exists())throw Error('No invitation is available to this signed-in email.');
    const invite=inviteDoc.data();
    if(invite.email!==account.email.toLowerCase()||invite.claimedBy||invite.expiresAt.toMillis()<=Date.now())throw Error('Invitation expired, used, or assigned to another Google email.');
    if(member(invite.familyId))throw Error('You are already part of that family.');
    tx.update(inviteRef,{claimedBy:account.uid,claimedAt:serverTimestamp()});
    tx.set(doc(db,'families',invite.familyId,'members',account.uid),{uid:account.uid,email:account.email.toLowerCase(),role:'member',joinedAt:serverTimestamp(),inviteCode:code});
    tx.set(doc(db,'users',account.uid,'familyRefs',invite.familyId),{familyId:invite.familyId});
  });
  $('inviteCode').value='';await reload();await renderFamilies();tell('Welcome to your family archive.');
}
async function addSpecies(){
  if(!admin(family))return;
  const name=prompt(`Add an animal timeline to ${group(family).name}:`)?.trim().slice(0,40);if(!name)return;
  const g=group(family),s=g.species||[];if(s.some(x=>x.toLowerCase()===name.toLowerCase())){tell('That animal timeline already exists.');return}
  if(s.length>=30){tell('Each family supports up to 30 animal timelines.');return}
  await updateDoc(doc(db,'families',family),{species:[...s,name]});await reload();tell('Animal timeline added.');
}
function formSpecies(preserve=''){const g=group($('entryFamily').value);opts($('entrySpecies'),[{value:'',label:'Choose an animal…'},...(g?.species||[]).map(s=>({value:s,label:s}))],preserve);formHunters()}
function formHunters(preserve=''){const fid=$('entryFamily').value;opts($('entryHunter'),[{value:'',label:'Choose a hunter…'},...hunters.filter(h=>h.familyId===fid).map(h=>({value:h.id,label:h.name})),...(fid?[{value:'__new__',label:'＋ Add a historical hunter…'}]:[])],preserve)}
function openForm(editId){
  const e=editId?entries.find(x=>x.id===editId):null;
  if(e&&!canEdit(e)){tell('Only the uploader or a family administrator can edit the original record.');return}
  if(!groups.length){$('familyDialog').showModal();busyRun(renderFamilies);return}
  editing=e?.id||null;$('entryForm').reset();$('formTitle').textContent=e?'Edit hunting record':'A new hunting memory';$('submitEntry').textContent=e?'Save corrections':'Save to family archive';
  opts($('entryFamily'),[{value:'',label:'Choose a family…'},...groups.map(g=>({value:g.id,label:g.name}))],e?.familyId||(groups.length===1?groups[0].id:''));
  $('entryFamily').disabled=!!e;formSpecies(e?.species);formHunters(e?.hunter);
  if(e){for(const [key,v] of Object.entries({Type:e.type,Title:e.title,Year:e.year,Month:e.month||'',Day:e.day||'',Location:e.location,Time:e.time,Score:e.score,Others:(e.otherHunters||[]).join(', '),Story:e.story,Links:(e.links||[]).join('\n')}))$('entry'+key).value=v}
  $('mediaStatus').textContent='Uploads are stored in your private family album; existing attachments remain unchanged.';$('entryDialog').showModal();
}
const validDate=(year,month,day)=>!day||!!month&&new Date(year,month-1,day).getFullYear()===year&&new Date(year,month-1,day).getMonth()===month-1&&new Date(year,month-1,day).getDate()===day;
function validateFiles(files){const fs=[...files];if(fs.length>12||fs.some(f=>f.size>104857600||f.size===0||!(f.type.startsWith('image/')||f.type.startsWith('video/'))))throw Error('Choose up to 12 images/videos at once, each between 1 byte and 100 MB.');return fs}
async function addMedia(e,files){
  for(const file of validateFiles(files)){
    const mediaId=id(),path=`families/${e.familyId}/events/${e.id}/${mediaId}`;
    try{
      await uploadBytes(ref(storage,path),file,{contentType:file.type,customMetadata:{ownerUid:account.uid}});
      await setDoc(doc(db,'families',e.familyId,'events',e.id,'media',mediaId),{by:account.uid,name:file.name.slice(0,180),type:file.type,size:file.size,at:serverTimestamp()});
    }catch(err){try{await deleteObject(ref(storage,path))}catch{}throw err}
  }
}
async function saveEntry(ev){
  ev.preventDefault();const fid=$('entryFamily').value,species=$('entrySpecies').value,hunter=$('entryHunter').value;
  if(!member(fid)||!group(fid).species.includes(species)||!hunters.some(h=>h.id===hunter&&h.familyId===fid))throw Error('Choose a valid family, species, and hunter.');
  const year=Number($('entryYear').value),month=Number($('entryMonth').value||0),day=Number($('entryDay').value||0);
  if(year<1800||year>2100||!validDate(year,month,day))throw Error('Use a valid historical date (day requires a month).');
  const links=$('entryLinks').value.split(/\n/).map(s=>s.trim()).filter(Boolean);
  if(links.length>20||links.some(s=>!safeURL(s)))throw Error('Use up to 20 valid HTTPS video links.');
  const files=validateFiles($('entryMedia').files);
  const fields={familyId:fid,species,type:$('entryType').value,hunter,title:$('entryTitle').value.trim(),year,month,day,location:$('entryLocation').value.trim(),time:$('entryTime').value,score:$('entryScore').value.trim(),otherHunters:$('entryOthers').value.split(',').map(s=>s.trim()).filter(Boolean).slice(0,15),story:$('entryStory').value.trim(),links,updatedAt:serverTimestamp()};
  if(!fields.title)throw Error('A title is required.');
  let e=editing?entries.find(e=>e.id===editing):null;
  if(e){
    if(!canEdit(e)||e.familyId!==fid)throw Error('The family of an existing memory cannot change.');
    const batch=writeBatch(db);batch.set(doc(collection(db,'families',fid,'events',e.id,'revisions')),{by:account.uid,at:serverTimestamp(),old:{title:e.title,year:e.year,month:e.month,day:e.day,story:e.story}});batch.update(doc(db,'families',fid,'events',e.id),fields);await batch.commit();
  }else{
    const eventRef=doc(collection(db,'families',fid,'events'));e={id:eventRef.id,...fields};await setDoc(eventRef,{...fields,uploader:account.uid,createdAt:serverTimestamp(),deleted:false});
  }
  $('mediaStatus').textContent=files.length?'Uploading private media…':'Saving…';
  let uploadError=null;try{await addMedia(e,files)}catch(err){uploadError=err}
  editing=null;$('entryDialog').close();await reload();await openDetail(e.id);
  tell(uploadError?'Record saved, but some media did not upload: '+errorMsg(uploadError):'Hunting record saved to its private family.');
}
async function addHunter(){
  const fid=$('entryFamily').value;if(!member(fid))return;
  const name=prompt('Historical hunter name (no sign-in required):')?.trim().slice(0,75);
  if(!name){formHunters();return}
  const row=await addDoc(collection(db,'families',fid,'hunters'),{name,createdBy:account.uid,createdAt:serverTimestamp()});
  // Reload refreshes the library while preserving the in-progress modal.
  await reload();formHunters(row.id);tell('Historical hunter added.');
}
const eventRef=e=>doc(db,'families',e.familyId,'events',e.id);
async function detailData(e){
  const base=doc(db,'families',e.familyId,'events',e.id);
  const [comments,media,corrections]=await Promise.all(['comments','media','corrections'].map(c=>getDocs(collection(base,c))));
  return {comments:comments.docs.map(x=>({id:x.id,...x.data()})),media:media.docs.map(x=>({id:x.id,...x.data()})),corrections:corrections.docs.map(x=>({id:x.id,...x.data()}))};
}
function when(d){if(!d)return '';if(typeof d==='string')return d.slice(0,10);return d.toDate?.().toLocaleDateString()||''}
async function openDetail(eid){
  const e=entries.find(e=>e.id===eid&&!e.deleted);if(!e||!member(e.familyId)){tell('This record is unavailable to your family.');return}
  selectedEntry=eid;releaseMedia();const dialog=$('detailDialog');$('detailEyebrow').textContent=`${group(e.familyId).name} · ${e.species} · ${labelDate(e)}`;$('detailTitle').textContent=e.title;
  const d=await detailData(e),editable=canEdit(e);
  if(selectedEntry!==eid)return;
  const links=(e.links||[]).filter(safeURL);
  $('detailBody').innerHTML=`<img class="detail-hero" src="${image(e.species)}" alt="Traditional ${safe(e.species)} illustration"><div class="detail-meta"><span>✳ ${safe(hunterName(e))}</span><span>${safe(typeName(e.type))}</span><span>${safe(e.location||'Location not recorded')}</span>${e.score?`<span>${safe(e.score)}</span>`:''}${e.time?`<span>${safe(e.time)}</span>`:''}</div>${(e.otherHunters||[]).length?`<p class="historical-note">Also present: ${safe(e.otherHunters.join(', '))}</p>`:''}<section class="detail-section"><span class="eyebrow">ORIGINAL STORY</span><h3>The memory</h3><p>${lines(e.story||'This story has not been recorded yet.')}</p><span class="historical-note">Added by ${safe(readable(e.uploader))}. ${editable?'You can edit the original record.':'Suggest a correction for historical details.'}</span></section><section class="detail-section"><span class="eyebrow">THE HUNT ALBUM</span><h3>Photos & videos</h3><div id="detailGallery" class="media-gallery"><p class="historical-note">Loading private album…</p></div>${links.length?`<p class="historical-note">External video links (may be visible to anyone with access on the external site):</p>${links.map(link=>`<p><a target="_blank" rel="noopener noreferrer" href="${safe(link)}">${safe(link)} ↗</a></p>`).join('')}`:''}<div class="detail-tools"><button class="btn btn-outline" id="addAlbumMedia">＋ Contribute photos / videos</button></div></section><section class="detail-section"><span class="eyebrow">SHARED RECOLLECTIONS</span><h3>Family memories</h3>${d.comments.map(c=>`<div class="comment"><strong>${safe(readable(c.by))}</strong><small>${safe(when(c.at))}</small><p>${lines(c.text)}</p>${c.by===account.uid||admin(e.familyId)?`<button class="text-link" data-edit-comment="${safe(c.id)}">Edit recollection</button> <button class="text-link" data-remove-comment="${safe(c.id)}">Remove contribution</button>`:''}</div>`).join('')||'<p class="historical-note">No family memories added yet.</p>'}<form class="detail-form" id="commentForm"><label for="newComment">Add a memory or recollection</label><textarea id="newComment" required maxlength="1800" rows="2"></textarea><button type="submit" class="btn btn-forest">Add family memory</button></form></section><section class="detail-section"><span class="eyebrow">KEEPING THE RECORD ACCURATE</span><h3>Record details</h3><div class="detail-tools">${editable?`<button class="btn btn-outline" id="editDetail">Edit original record</button><button class="btn btn-outline" id="deleteDetail">Move to family trash</button>`:`<button class="btn btn-outline" id="suggestCorrection">Suggest a correction</button>`}</div>${d.corrections.map(c=>`<div class="correction"><strong>${safe(readable(c.by))}</strong><small>${safe(when(c.at))}</small><p>${lines(c.text)}</p>${editable&&!c.reviewed?`<button class="text-link" data-review="${safe(c.id)}">Mark reviewed</button>`:c.reviewed?'<small>Reviewed</small>':''}</div>`).join('')}</section>`;
  if(!dialog.open)dialog.showModal();
  const box=$('detailGallery');box.innerHTML='';
  for(const m of d.media){
    if(selectedEntry!==eid||!dialog.open)break;
    const wrapper=document.createElement('div');wrapper.className='media-item';
    try{
      // getBlob is an authenticated Firebase Storage fetch. NEVER call getDownloadURL: its token links are publicly reusable.
      const blob=await getBlob(ref(storage,`families/${e.familyId}/events/${e.id}/${m.id}`));if(selectedEntry!==eid||!dialog.open)return;const url=URL.createObjectURL(blob);mediaUrls.push(url);
      const tag=document.createElement(m.type.startsWith('image/')?'img':'video');tag.src=url;if(tag.tagName==='VIDEO'){tag.controls=true;tag.preload='metadata'}else tag.alt=m.name;wrapper.append(tag);
    }catch{const note=document.createElement('p');note.textContent='Private file unavailable';wrapper.append(note)}
    const credit=document.createElement('span');credit.className='media-credit';credit.textContent=`Added by ${readable(m.by)} · ${m.name}`;wrapper.append(credit);
    if(m.by===account.uid||admin(e.familyId)){const remove=document.createElement('button');remove.className='media-remove';remove.dataset.removeMedia=m.id;remove.textContent='×';remove.setAttribute('aria-label','Remove media');wrapper.append(remove)}box.append(wrapper);
  }
  if(!d.media.length)box.innerHTML='<p class="historical-note">No uploaded media yet. Add the first photo or video.</p>';
}
function releaseMedia(){for(const url of mediaUrls)URL.revokeObjectURL(url);mediaUrls=[]}
async function onDetailClick(ev){
  const e=entries.find(x=>x.id===selectedEntry);if(!e||!member(e.familyId))return;
  const btn=ev.target.closest('[data-remove-media],[data-remove-comment],[data-edit-comment],[data-review],#addAlbumMedia,#editDetail,#deleteDetail,#suggestCorrection');if(!btn)return;
  const base=doc(db,'families',e.familyId,'events',e.id);
  if(btn.dataset.removeMedia){
    const m=await getDoc(doc(base,'media',btn.dataset.removeMedia));if(!m.exists()||!(m.data().by===account.uid||admin(e.familyId)))return;
    if(!confirm('Remove this photo/video from the family album?'))return;
    await deleteObject(ref(storage,`families/${e.familyId}/events/${e.id}/${btn.dataset.removeMedia}`));await deleteDoc(doc(base,'media',btn.dataset.removeMedia));await openDetail(e.id);
  }else if(btn.dataset.editComment){
    const c=await getDoc(doc(base,'comments',btn.dataset.editComment));if(!c.exists()||!(c.data().by===account.uid||admin(e.familyId)))return;
    const text=prompt('Edit the family recollection:',c.data().text)?.trim().slice(0,1800);if(!text)return;
    await updateDoc(c.ref,{text});await openDetail(e.id);
  }else if(btn.dataset.removeComment){
    const c=await getDoc(doc(base,'comments',btn.dataset.removeComment));if(c.exists()&&(c.data().by===account.uid||admin(e.familyId))&&confirm('Remove this recollection?')){await deleteDoc(c.ref);await openDetail(e.id)}
  }else if(btn.dataset.review&&canEdit(e)){await updateDoc(doc(base,'corrections',btn.dataset.review),{reviewed:true});await openDetail(e.id)}
  else if(btn.id==='addAlbumMedia'){
    const input=document.createElement('input');input.type='file';input.accept='image/*,video/*';input.multiple=true;
    input.onchange=()=>busyRun(async()=>{await addMedia(e,input.files);await openDetail(e.id);tell('Family album updated.')});input.click();
  }else if(btn.id==='editDetail'&&canEdit(e)){$('detailDialog').close();openForm(e.id)}
  else if(btn.id==='deleteDetail'&&canEdit(e)&&confirm('Move this record to trash? It will be hidden, but can be recovered later by a family administrator.')){await updateDoc(eventRef(e),{deleted:true,deletedAt:serverTimestamp(),deletedBy:account.uid});$('detailDialog').close();await reload();tell('Moved to family trash.')}
  else if(btn.id==='suggestCorrection'){
    const text=prompt('What detail should the uploader or administrator correct?')?.trim().slice(0,1200);
    if(text){await addDoc(collection(base,'corrections'),{by:account.uid,text,at:serverTimestamp(),reviewed:false});await openDetail(e.id)}
  }
}
async function addComment(ev){
  if(ev.target.id!=='commentForm')return;ev.preventDefault();const e=entries.find(x=>x.id===selectedEntry);if(!e||!member(e.familyId))return;
  const text=$('newComment').value.trim();if(!text)return;
  await addDoc(collection(db,'families',e.familyId,'events',e.id,'comments'),{by:account.uid,text,at:serverTimestamp()});await openDetail(e.id);tell('Your recollection has been saved.');
}
async function restoreTrash(fid){
  if(!admin(fid))return;
  const lost=entries.filter(e=>e.familyId===fid&&e.deleted);if(!lost.length){tell('The family trash is empty.');return}
  const choice=prompt(`Enter the number to restore:\n${lost.map((e,i)=>`${i+1}. ${e.title} (${e.year})`).join('\n')}`);const i=Number(choice)-1;
  if(!Number.isInteger(i)||!lost[i])return;
  await updateDoc(eventRef(lost[i]),{deleted:false,updatedAt:serverTimestamp()});await reload();tell('Record restored.');
}
function hooks(){
  for(let m=1;m<=12;m++)$('entryMonth').add(new Option(new Date(2020,m-1,1).toLocaleString('en',{month:'long'}),String(m)));
  const nav={'homeBtn':()=>setView('home'),'exploreHero':()=>setView('timeline'),'tileFamilies':()=>setView('timeline'),'tileAnimals':()=>setView('timeline'),'tileHunters':()=>setView('hunters'),'allTimelines':()=>setView('timeline'),'allEntries':()=>setView('timeline'),'allHunters':()=>setView('hunters')};
  for(const [key,fn] of Object.entries(nav))$(key).addEventListener('click',fn);
  $('familySelect').addEventListener('change',e=>chooseFamily(e.target.value));$('manageFamilies').addEventListener('click',()=>{$('familyDialog').showModal();busyRun(renderFamilies)});$('addTop').addEventListener('click',()=>openForm());$('addSpecies').addEventListener('click',()=>busyRun(addSpecies));$('aboutBtn').addEventListener('click',()=>$('aboutDialog').showModal());
  $('familyRoster').addEventListener('click',e=>busyRun(async()=>{const remove=e.target.closest('[data-remove-member]'),restore=e.target.closest('[data-restore]');if(remove){const [fid,uid]=remove.dataset.removeMember.split('/');if(!admin(fid)||!confirm('Revoke this relative\'s access to the family archive?'))return;await deleteDoc(doc(db,'families',fid,'members',uid));await renderFamilies();tell('Membership revoked.')}else if(restore)await restoreTrash(restore.dataset.restore)}));
  $('createFamilyForm').addEventListener('submit',e=>busyRun(()=>makeFamily(e)));$('inviteFamilyForm').addEventListener('submit',e=>busyRun(()=>invite(e)));$('joinFamilyForm').addEventListener('submit',e=>busyRun(()=>joinFamily(e)));
  $('entryFamily').addEventListener('change',()=>formSpecies());$('entryHunter').addEventListener('change',()=>{if($('entryHunter').value==='__new__')busyRun(addHunter)});$('entryForm').addEventListener('submit',e=>busyRun(()=>saveEntry(e)));
  ['speciesFilter','hunterFilter','typeFilter'].forEach(k=>$(k).addEventListener('change',renderTimeline));$('yearFilter').addEventListener('input',renderTimeline);$('clearFilters').addEventListener('click',()=>{$('speciesFilter').value='all';$('hunterFilter').value='all';$('typeFilter').value='all';$('yearFilter').value='';renderTimeline()});
  $('detailDialog').addEventListener('click',e=>busyRun(()=>onDetailClick(e)));$('detailBody').addEventListener('submit',e=>busyRun(()=>addComment(e)));
  $('detailDialog').addEventListener('close',()=>{selectedEntry=null;releaseMedia()});
  document.querySelectorAll('.close-dialog').forEach(btn=>btn.addEventListener('click',()=>btn.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(d=>d.addEventListener('click',ev=>{if(ev.target===d)d.close()}));
  document.addEventListener('click',ev=>{
    const el=ev.target.closest('[data-view],[data-open],[data-species],[data-hunter]');if(!el)return;
    if(el.dataset.view)setView(el.dataset.view);
    else if(el.dataset.open)busyRun(()=>openDetail(el.dataset.open));
    else if(el.dataset.species){setView('timeline');$('speciesFilter').value=el.dataset.species;renderTimeline()}
    else if(el.dataset.hunter){selectedHunter=el.dataset.hunter;setView('hunters');$('hunterHistory').scrollIntoView({behavior:'smooth'})}
  });
  $('hunterHistory').addEventListener('click',e=>{if(!['hunterAll','hunterHarvests'].includes(e.target.id))return;const all=yearsort(scoped().filter(x=>`${x.familyId}/${x.hunter}`===selectedHunter));$('hunterEntryList').innerHTML=(e.target.id==='hunterHarvests'?all.filter(x=>x.type==='harvest'):all).map(card).join('')||empty('No entries','No records in this view.')});
  $('signOut').addEventListener('click',()=>busyRun(async()=>{closeDialogs();await signOut(auth)}));
  $('signIn').addEventListener('click',()=>busyRun(async()=>{try{await signInWithPopup(auth,new GoogleAuthProvider())}catch(e){if(['auth/popup-blocked','auth/operation-not-supported-in-this-environment'].includes(e.code)){await signInWithRedirect(auth,new GoogleAuthProvider())}else throw e}}));
}
async function start(){
  hooks();$('authGate').classList.remove('hidden');
  if(firebaseConfig.apiKey.startsWith('REPLACE_')){$('authStatus').textContent='This beta is not connected yet. Set the Firebase project configuration and deploy its security rules first.';$('signIn').disabled=true;return}
  app=initializeApp(firebaseConfig);auth=getAuth(app);db=getFirestore(app);storage=getStorage(app);
  getRedirectResult(auth).catch(e=>{$('authStatus').textContent=errorMsg(e)});
  onAuthStateChanged(auth,async u=>{
    closeDialogs();account=null;groups=[];families=[];entries=[];hunters=[];identities={};render();
    if(!u){$('authGate').classList.remove('hidden');return}
    if(!u.emailVerified){$('authStatus').textContent='Your Google account must have a verified email address.';await signOut(auth);return}
    account={uid:u.uid,email:u.email,displayName:u.displayName};
    try{await reload();$('authGate').classList.add('hidden');if(!groups.length){$('familyDialog').showModal();await renderFamilies()}}
    catch(e){$('authStatus').textContent=errorMsg(e);$('authGate').classList.remove('hidden')}
  });
}
start().catch(respond);
