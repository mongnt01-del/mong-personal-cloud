(()=>{'use strict';
const $=id=>document.getElementById(id);
const COVER_KEY='mong_personal_cloud_album_covers_v1';
const photoList=$('photoList');
let treeCache=null,treeCacheAt=0,treePromise=null,galleryRefresh=null,activeAlbum=null,moveDialog=null,queuedMoveKeys=[],albumCovers={},galleryVideoObserver=null;
try{
 const saved=JSON.parse(localStorage.getItem(COVER_KEY)||'{}');
 if(saved&&typeof saved==='object'&&!Array.isArray(saved))albumCovers=saved;
}catch(error){
 console.error('Không thể đọc ảnh đại diện album đã lưu:',error);
 window.mongToast?.('Không thể đọc cài đặt ảnh đại diện album.');
}
const toast=message=>window.mongToast?.(message);
async function syncAlbumCoversFromCloud(){
 try{
  const session=await window.mongSupabase?.auth.getSession();
  const user=session?.data?.session?.user;
  if(!user||!window.mongSupabase) return;
  const {data,error}=await window.mongSupabase.from('album_covers').select('album_key,file_key').eq('user_id',user.id);
  if(error) throw error;
  const remote={};
  for(const row of data||[])remote[row.album_key]=row.file_key;
  albumCovers={...albumCovers,...remote};
  localStorage.setItem(COVER_KEY,JSON.stringify(albumCovers));
  const localEntries=Object.entries(albumCovers);
  if(localEntries.length){
   const rows=localEntries.map(([album_key,file_key])=>({user_id:user.id,album_key,file_key,updated_at:new Date().toISOString()}));
   const {error:upsertError}=await window.mongSupabase.from('album_covers').upsert(rows,{onConflict:'user_id,album_key'});
   if(upsertError) throw upsertError;
  }
  if(treeCache&&(!$('photos').classList.contains('hidden')))renderGallery(treeCache);
 }catch(error){
  console.error('Không thể đồng bộ ảnh đại diện album:',error);
 }
}
async function saveAlbumCover(folder,fileKey){
 localStorage.setItem(COVER_KEY,JSON.stringify(albumCovers));
 try{
  const session=await window.mongSupabase?.auth.getSession();
  const user=session?.data?.session?.user;
  if(!user||!window.mongSupabase)return true;
  const {error}=await window.mongSupabase.from('album_covers').upsert({user_id:user.id,album_key:folder,file_key:fileKey,updated_at:new Date().toISOString()}, {onConflict:'user_id,album_key'});
  if(error)throw error;
  return true;
 }catch(error){
  console.error('Không thể lưu ảnh đại diện album lên tài khoản:',error);
  toast('Đã lưu ảnh đại diện trên thiết bị; không thể đồng bộ tài khoản.');
  return false;
 }
}
syncAlbumCoversFromCloud();
const keyName=key=>{const clean=String(key||'').replace(/\/+$/,'');return clean.includes('/')?clean.slice(clean.lastIndexOf('/')+1):clean};
const fullKey=(prefix,key)=>{const value=String(key||'');return prefix&&!value.startsWith(prefix)?prefix+value:value};
const parentPrefix=key=>{const clean=String(key||'').replace(/\/+$/,''),slash=clean.lastIndexOf('/');return slash<0?'':clean.slice(0,slash+1)};
const isImage=file=>String(file.type||'').toLowerCase().startsWith('image/')||/\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(keyName(file.key||file.name));
const isVideo=file=>String(file.type||'').toLowerCase().startsWith('video/')||/\.(mov|mp4|m4v|webm|mkv|avi)$/i.test(keyName(file.key||file.name));
function style(){
 const css=document.createElement('style');
 css.textContent='.photo-album-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px}.photo-album-card{display:block;width:100%;padding:0;overflow:hidden;text-align:left;border:1px solid #e1e8f0;border-radius:14px;background:#fff;color:#17233e}.photo-album-card:hover{border-color:#7184e8;box-shadow:0 6px 20px #17233e14}.photo-album-cover{height:150px;display:grid;place-items:center;overflow:hidden;background:#eef2f8;color:#718096;font-size:42px}.photo-album-cover img{width:100%;height:100%;object-fit:cover}.photo-album-info{display:grid;gap:4px;padding:12px}.photo-album-info small,.photo-media-name{color:#718096;overflow-wrap:anywhere}.photo-album-detail{display:grid;gap:14px}.photo-album-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.photo-album-heading h3{margin:0}.photo-media-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px}.photo-media-card{display:grid;gap:10px;padding:10px;border:1px solid #e1e8f0;border-radius:13px;background:#fff}.photo-media-preview{height:145px;display:grid;place-items:center;overflow:hidden;border-radius:9px;background:#eef2f8;color:#718096;font-size:40px}.photo-media-preview img{width:100%;height:100%;object-fit:cover}.photo-media-actions{display:flex;gap:8px;flex-wrap:wrap}.photo-media-actions button{border:0;border-radius:8px;padding:8px 10px;background:#eef2ff;color:#3849a4}.photo-media-actions button:disabled{opacity:.65;cursor:default}.move-file-dialog{border:0;border-radius:16px;padding:24px;width:min(460px,calc(100% - 24px));box-shadow:0 22px 90px #0d183d44}.move-file-dialog::backdrop{background:#0b153780}.move-file-dialog form{display:grid;gap:14px}.move-file-dialog label{display:grid;gap:6px;font-size:13px;font-weight:700}.move-file-dialog select{width:100%;padding:11px;border:1px solid #dbe2ef;border-radius:9px;background:white;color:#17233e}.move-file-dialog .row{justify-content:flex-end}.move-file-dialog .move-file-name{overflow-wrap:anywhere;color:#64748b;font-size:13px}@media(max-width:560px){.photo-album-grid,.photo-media-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.photo-album-cover{height:120px}.photo-media-preview{height:110px}}@media(prefers-color-scheme:dark){.photo-album-card,.photo-media-card{background:#1e293b;color:#e5eaf5;border-color:#334155}.photo-album-cover,.photo-media-preview{background:#26334a}.move-file-dialog{background:#1e293b;color:#e5eaf5}.move-file-dialog select{background:#172033;color:#fff;border-color:#475569}}';
 css.textContent+='.photo-media-card{position:relative}.photo-media-preview{width:100%;padding:0;border:0;cursor:pointer}.photo-media-preview:focus-visible{outline:3px solid #a5b4fc;outline-offset:2px}.photo-media-title{display:flex;align-items:center;justify-content:space-between;gap:8px}.photo-media-cover-badge{flex:0 0 auto;padding:4px 7px;border-radius:8px;background:#e8efff;color:#465cc0;font-size:11px}.photo-media-menu-trigger{position:absolute;top:14px;right:14px;z-index:2;width:36px;height:36px;display:grid;place-items:center;border:0;border-radius:50%;background:#fff;color:#26344f;font-size:23px;line-height:1;box-shadow:0 2px 8px #0003}.photo-media-menu{position:absolute;top:54px;right:14px;z-index:3;min-width:205px;padding:5px;border:1px solid #dbe2ef;border-radius:10px;background:#fff;box-shadow:0 8px 24px #17233e24}.photo-media-menu[hidden]{display:none}.photo-media-menu button{width:100%;padding:10px;text-align:left;border:0;border-radius:7px;background:transparent;color:#26344f}.photo-media-menu button:hover{background:#eef2ff}@media(prefers-color-scheme:dark){.photo-media-cover-badge{background:#30415e;color:#dce6ff}.photo-media-menu-trigger{background:#30415e;color:#fff}.photo-media-menu{background:#1e293b;border-color:#475569}.photo-media-menu button{color:#e5eaf5}.photo-media-menu button:hover{background:#30415e}}';
 css.textContent+='.photo-media-menu button[data-danger]{color:#ad2929}.photo-media-menu button[data-danger]:hover{background:#fee2e2}@media(prefers-color-scheme:dark){.photo-media-menu button[data-danger]{color:#fca5a5}.photo-media-menu button[data-danger]:hover{background:#4b2730}}';
 css.textContent+='.photo-gallery-loading{min-height:220px;display:grid;place-items:center;color:#718096}.photo-gallery-loading-state{display:flex;align-items:center;gap:10px;padding:20px;text-align:center}.photo-gallery-spinner{width:20px;height:20px;border:3px solid #d5deeb;border-top-color:#4259d4;border-radius:50%;animation:photo-gallery-spin .8s linear infinite}@keyframes photo-gallery-spin{to{transform:rotate(360deg)}}@media(prefers-color-scheme:dark){.photo-gallery-spinner{border-color:#475569;border-top-color:#a5b4fc}}';
 css.textContent+='.photo-video-preview-image[hidden]{display:none!important}';
 document.head.append(css);
}
async function loadTree(force){
 if(treePromise)return treePromise;
 if(!force&&treeCache&&Date.now()-treeCacheAt<60000)return treeCache;
 if(!window.mongDrive?.api)throw Error('My Drive chưa sẵn sàng.');
 const run=(async()=>{
  const pending=[''],visited=new Set(),folders=new Set(['']),files=[],seenFiles=new Set();
  while(pending.length){
   const current=pending.shift();
   if(visited.has(current))continue;
   visited.add(current);
   const data=await window.mongDrive.api('/api/drive/list?prefix='+encodeURIComponent(current));
   for(const file of Array.isArray(data.files)?data.files:[]){
    const key=fullKey(current,file.key||file.name);
    if(!key||seenFiles.has(key))continue;
    seenFiles.add(key);
    files.push({...file,key});
    const parent=parentPrefix(key);
    if(parent)folders.add(parent);
   }
   for(const folder of Array.isArray(data.folders)?data.folders:[]){
    let child=fullKey(current,folder);
    if(child&&!child.endsWith('/'))child+='/';
    if(child&&child!==current){
     folders.add(child);
     if(!visited.has(child))pending.push(child);
    }
   }
  }
  treeCache={files,folders:[...folders].sort((a,b)=>a.localeCompare(b))};treeCacheAt=Date.now();
  return treeCache;
 })();
 treePromise=run;
 try{return await run}finally{treePromise=null}
}
function getCoreCachedTree(allowStale=false){
 const drive=window.mongDrive,files=drive?.allFiles;
 if(!drive?.libraryScannedAt||(!allowStale&&Date.now()-drive.libraryScannedAt>60000)||!Array.isArray(files))return null;
 const folders=new Set(['']);
 for(const file of files){const parent=parentPrefix(file.key||file.name);if(parent)folders.add(parent)}
 return{files,folders:[...folders].sort((a,b)=>a.localeCompare(b)),scannedAt:drive.libraryScannedAt};
}
function getGalleryCache(){
 const core=getCoreCachedTree(true);
 if(treeCache&&(!core||treeCacheAt>=core.scannedAt))return{tree:treeCache,stale:Date.now()-treeCacheAt>=60000};
 return core?{tree:core,stale:Date.now()-core.scannedAt>=60000}:null;
}
function showCachedGallery(cache){
 treeCache=cache.tree;
 if(cache.tree.scannedAt)treeCacheAt=cache.tree.scannedAt;
 else if(!treeCacheAt)treeCacheAt=Date.now();
 renderGallery(cache.tree);
 if(cache.stale)refreshGalleryInBackground();
}
function refreshGalleryInBackground(){
 if(galleryRefresh)return galleryRefresh;
 const run=(async()=>{
  try{
   await window.mongDrive.syncLibrary(true);
   const tree=getCoreCachedTree();
   if(tree){treeCache=tree;treeCacheAt=tree.scannedAt;if(!$('photos').classList.contains('hidden'))renderGallery(tree)}
  }catch(error){console.error('Không thể làm mới thư viện ảnh:',error)}
 })();
 galleryRefresh=run.finally(()=>{galleryRefresh=null});
 return galleryRefresh;
}
async function loadCoreTree(){
 await window.mongDrive.syncLibrary();
 const tree=getCoreCachedTree();
 if(!tree)throw Error('Thư viện chưa đồng bộ xong.');
 return tree;
}
function renderGalleryLoading(){
 const subtitle=document.querySelector('#photos .panel>.muted');
 if(subtitle)subtitle.textContent='Đang đồng bộ ảnh và video từ My Drive…';
 photoList.className='photo-gallery-loading';
 const state=document.createElement('div');state.className='photo-gallery-loading-state';state.dataset.photoAlbumContent='';
 const spinner=document.createElement('span');spinner.className='photo-gallery-spinner';spinner.setAttribute('aria-hidden','true');
 const label=document.createElement('span');label.textContent='Đang tải thư viện ảnh…';
 state.append(spinner,label);photoList.replaceChildren(state);
}
function renderGalleryError(error){
 const empty=document.createElement('div');empty.className='drive-empty';empty.dataset.photoAlbumContent='';empty.textContent='Không thể tải thư viện: '+error.message;photoList.replaceChildren(empty);
}
function mediaByAlbum(tree){
 const albums=new Map();
 for(const file of tree.files){
  if(!isImage(file)&&!isVideo(file))continue;
  const folder=parentPrefix(file.key);
  if(!albums.has(folder))albums.set(folder,[]);
  albums.get(folder).push(file);
 }
 for(const files of albums.values())files.sort((a,b)=>keyName(a.key).localeCompare(keyName(b.key)));
 return albums;
}
function albumLabel(key){return key?keyName(key):'Thư mục gốc'}
function loadThumbnail(file,image,observed=false){
 if(!window.mongDrive?.getThumbnail)return;
 if(isVideo(file)&&!observed&&'IntersectionObserver' in window){
  if(!galleryVideoObserver)galleryVideoObserver=new IntersectionObserver(entries=>{
   for(const entry of entries){
    if(!entry.isIntersecting)continue;
    galleryVideoObserver.unobserve(entry.target);
    loadThumbnail({key:entry.target.dataset.thumbnailKey},entry.target,true);
   }
  },{rootMargin:'240px'});
  image.dataset.thumbnailKey=file.key;
  galleryVideoObserver.observe(image);
  return;
 }
 const maxDimension=isVideo(file)?480:720,quality=isVideo(file)?0.78:0.9;
 window.mongDrive.getThumbnail(file.key,maxDimension,quality).then(url=>{
  if(!image.isConnected)return;
  image.src=url;
  image.hidden=false;
 }).catch(error=>{
  if(image.isConnected){
   image.title='Không thể tải ảnh xem trước';
  }
  console.error('Không thể tải ảnh xem trước album:',error);
 });
}
function renderAlbumCards(tree){
 activeAlbum=null;
 photoList.className='photo-album-grid';
 const albums=mediaByAlbum(tree),entries=[...albums.entries()];
 if(!entries.length){
  const empty=document.createElement('div');empty.className='drive-empty';empty.dataset.photoAlbumContent='';empty.textContent='Chưa có ảnh hoặc video. Tạo thư mục trong My Drive để làm album rồi chuyển media vào đó.';photoList.replaceChildren(empty);return;
 }
 photoList.replaceChildren(...entries.map(([folder,files])=>{
  const card=document.createElement('button');card.type='button';card.className='photo-album-card';
  card.dataset.photoAlbumContent='';
  const coverKey=albumCovers[folder],cover=files.find(file=>file.key===coverKey&&isImage(file));
  const preview=document.createElement('div');preview.className='photo-album-cover';
  if(cover){const image=document.createElement('img');image.alt='Ảnh đại diện album '+albumLabel(folder);preview.append(image);loadThumbnail(cover,image)}
  else{preview.textContent=files.some(isImage)?'🖼️':'🎬'}
  const info=document.createElement('span');info.className='photo-album-info';
  const title=document.createElement('b');title.textContent=albumLabel(folder);
  const count=document.createElement('small');count.textContent=files.length+' ảnh/video'+(cover?' · Có ảnh đại diện':' · Chưa chọn ảnh đại diện');
  info.append(title,count);card.append(preview,info);card.onclick=()=>renderAlbum(folder,tree);return card;
 }));
}
function renderAlbum(folder,tree){
 activeAlbum=folder;
 const files=mediaByAlbum(tree).get(folder)||[];
 photoList.className='photo-album-detail';
 const heading=document.createElement('div');heading.className='photo-album-heading';
 heading.dataset.photoAlbumContent='';
 const back=document.createElement('button');back.type='button';back.className='btn ghost';back.textContent='← Tất cả album';back.onclick=()=>renderAlbumCards(tree);
 const title=document.createElement('h3');title.textContent=albumLabel(folder);
 heading.append(back,title);
 const grid=document.createElement('div');grid.className='photo-media-grid';
 for(const file of files){
  const card=document.createElement('article');card.className='photo-media-card';
  const preview=document.createElement('button');preview.type='button';preview.className='photo-media-preview';preview.setAttribute('aria-label','Xem '+keyName(file.key));preview.onclick=()=>window.mongDrive.viewFile(file.key,keyName(file.key),String(file.type||''));
  if(isImage(file)){const image=document.createElement('img');image.alt=keyName(file.key);preview.append(image);loadThumbnail(file,image)}
  else{const image=document.createElement('img');image.className='photo-video-preview-image';image.alt='Ảnh xem trước video '+keyName(file.key);image.hidden=true;preview.append(image);loadThumbnail(file,image)}
  const title=document.createElement('div');title.className='photo-media-title';
  const name=document.createElement('strong');name.className='photo-media-name';name.textContent=keyName(file.key);title.append(name);
  const isCover=isImage(file)&&albumCovers[folder]===file.key;
  if(isCover){const badge=document.createElement('span');badge.className='photo-media-cover-badge';badge.textContent='Ảnh đại diện';title.append(badge)}
  const menuButton=document.createElement('button');menuButton.type='button';menuButton.className='photo-media-menu-trigger';menuButton.textContent='⋮';menuButton.setAttribute('aria-label','Tùy chọn '+keyName(file.key));menuButton.setAttribute('aria-haspopup','menu');menuButton.setAttribute('aria-expanded','false');
  const menu=document.createElement('div');menu.className='photo-media-menu';menu.setAttribute('role','menu');menu.hidden=true;
  let coverAction=null;
  if(isImage(file)){
   coverAction=document.createElement('button');coverAction.type='button';coverAction.setAttribute('role','menuitem');coverAction.textContent=isCover?'Ảnh đại diện hiện tại':'Đặt làm ảnh đại diện album';coverAction.disabled=isCover;
   coverAction.onclick=()=>{const previous=albumCovers[folder];albumCovers[folder]=file.key;saveAlbumCover(folder,file.key).then(saved=>{toast(saved?'Đã cập nhật ảnh đại diện album và đồng bộ tài khoản':'Đã cập nhật ảnh đại diện album trên thiết bị');renderGallery(tree)}).catch(error=>{if(previous===undefined)delete albumCovers[folder];else albumCovers[folder]=previous;toast('Không thể lưu ảnh đại diện: '+error.message)})};
  }
  const download=document.createElement('button');download.type='button';download.setAttribute('role','menuitem');download.textContent='Tải xuống';download.onclick=()=>{menu.hidden=true;menuButton.setAttribute('aria-expanded','false');window.mongDrive.download(file.key,keyName(file.key),null)};
  const remove=document.createElement('button');remove.type='button';remove.setAttribute('role','menuitem');remove.dataset.danger='';remove.textContent='Xóa';remove.onclick=()=>{menu.hidden=true;menuButton.setAttribute('aria-expanded','false');window.mongDrive.deleteObject(file.key)};
  menu.append(download,remove);
  if(coverAction)menu.prepend(coverAction);
  menuButton.onclick=event=>{event.stopPropagation();const wasOpen=!menu.hidden;document.querySelectorAll('.photo-media-menu').forEach(other=>{other.hidden=true;other.previousElementSibling?.setAttribute('aria-expanded','false')});menu.hidden=wasOpen;menuButton.setAttribute('aria-expanded',String(!wasOpen))};
  card.append(menuButton,menu);
  card.append(preview,title);grid.append(card);
 }
 photoList.replaceChildren(heading,grid);
}
function renderGallery(tree){
 if(!tree)return;
 const subtitle=document.querySelector('#photos .panel>.muted');
 if(subtitle)subtitle.textContent='Album được nhóm theo thư mục My Drive. Chọn ảnh trong album để đặt ảnh đại diện.';
 if(activeAlbum!==null&&mediaByAlbum(tree).has(activeAlbum))renderAlbum(activeAlbum,tree);
 else renderAlbumCards(tree);
}
function makeMoveDialog(){
 moveDialog=document.createElement('dialog');moveDialog.className='move-file-dialog';
 moveDialog.innerHTML='<form><h2>Di chuyển tệp</h2><p class="move-file-name"></p><label>Thư mục đích<select required></select></label><div class="row"><button type="button" class="btn ghost" data-cancel>Hủy</button><button type="submit" class="btn" data-submit>Di chuyển</button></div></form>';
 const form=moveDialog.querySelector('form');
 moveDialog.querySelector('[data-cancel]').onclick=()=>moveDialog.close();
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const fromKeys=queuedMoveKeys.slice(),selectedDestination=moveDialog.querySelector('select').value,destination=selectedDestination==='__root__'?'':selectedDestination,submit=moveDialog.querySelector('[data-submit]');
  const moves=fromKeys.map(from=>({from,to:(destination?destination.replace(/\/?$/,'/'):'')+keyName(from)}));
  if(moves.some(move=>move.from===move.to)){toast('Tệp đang nằm trong thư mục đã chọn.');return}
  submit.disabled=true;
  try{
   const tree=await loadTree();
   const sources=new Set(fromKeys),moved=[],errors=[];
   for(let i=0;i<moves.length;i++){
    const move=moves[i];
    moveDialog.querySelector('.move-file-name').textContent='Đang di chuyển '+(i+1)+'/'+moves.length+': '+keyName(move.from);
    if(tree.files.some(file=>file.key===move.to&&!sources.has(file.key))){errors.push(keyName(move.from)+': thư mục đích đã có tệp cùng tên.');continue}
    try{
     await window.mongDrive.api('/api/drive/rename',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({from:move.from,to:move.to,folder:false})});
     moved.push(move.from);
    }catch(error){errors.push(keyName(move.from)+': '+error.message)}
   }
   moveDialog.close();
   const destinationName=destination?albumLabel(destination):'Thư mục gốc';
   if(moved.length){toast('Đã di chuyển '+moved.length+'/'+moves.length+' tệp đến '+destinationName+'.');treeCache=null;treeCacheAt=0}
   if(errors.length){$('driveBulkStatus').textContent='Di chuyển '+moved.length+'/'+moves.length+' tệp. Lỗi: '+errors.join(' | ');toast('Một số tệp chưa di chuyển được; xem chi tiết trong thanh thao tác.')}
   if(moved.length){
    try{await window.mongDrive.refresh();renderGallery(await loadTree(true))}
    catch(error){console.error('Tệp đã di chuyển nhưng không thể làm mới thư viện:',error);toast('Đã di chuyển tệp nhưng không thể làm mới danh sách: '+error.message)}
   }
  }catch(error){toast('Không thể di chuyển tệp: '+error.message)}
  finally{submit.disabled=false}
 });
 document.body.append(moveDialog);
}
async function openMoveDialog(keys,names){
 try{
  const tree=await loadTree(true);
  const select=moveDialog.querySelector('select');select.replaceChildren();
  const current=parentPrefix(keys[0]),folders=new Set(tree.folders);
  folders.add('');for(const file of tree.files){const parent=parentPrefix(file.key);if(parent)folders.add(parent)}
  for(const folder of [...folders].sort((a,b)=>a.localeCompare(b))){
   const option=document.createElement('option');option.value=folder||'__root__';option.textContent=folder?folder.slice(0,-1):'Thư mục gốc';option.disabled=folder===current;select.append(option);
  }
  const first=[...select.options].find(option=>!option.disabled);
  if(!first){toast('Không có thư mục đích khác để di chuyển tệp này.');return}
  queuedMoveKeys=keys.slice();select.value=first.value;moveDialog.querySelector('.move-file-name').textContent=keys.length===1?names[0]:'Di chuyển '+keys.length+' tệp đã chọn';
  moveDialog.showModal();
 }catch(error){toast('Không thể tải danh sách thư mục: '+error.message)}
}
function addMoveButtons(){
 for(const row of document.querySelectorAll('#fileList .drive-entry')){
  const checkbox=row.querySelector('[data-select-file]'),actions=row.querySelector('.drive-entry-actions');
  if(!checkbox||!actions||actions.querySelector('[data-move-file]'))continue;
  const button=document.createElement('button');button.type='button';button.dataset.moveFile='';button.textContent='Di chuyển';
  button.onclick=()=>openMoveDialog([checkbox.dataset.fileKey],[row.querySelector('.drive-entry-body b')?.textContent||keyName(checkbox.dataset.fileKey)]);
  const rename=actions.querySelector('[data-rename]');actions.insertBefore(button,rename||null);
 }
}
function installBulkMove(){
 const actions=$('driveBulkActions'),buttons=actions?.querySelector('.drive-bulk-buttons');
 if(!buttons)return;
 const move=document.createElement('button');move.type='button';move.className='btn ghost';move.id='moveSelectedBtn';move.textContent='Di chuyển đã chọn';move.disabled=true;
 const deleteButton=$('deleteSelectedBtn');buttons.insertBefore(move,deleteButton||null);
 const update=()=>{
  const selected=[...document.querySelectorAll('#fileList [data-select-file]:checked')];
  move.disabled=!selected.length||$('downloadSelectedBtn').disabled;
 };
 move.onclick=()=>{
  const selected=[...document.querySelectorAll('#fileList [data-select-file]:checked')];
  if(!selected.length)return;
  const keys=selected.map(box=>box.dataset.fileKey).filter(Boolean);
  const names=selected.map(box=>box.closest('.drive-entry')?.querySelector('.drive-entry-body b')?.textContent||keyName(box.dataset.fileKey));
  openMoveDialog(keys,names);
 };
 $('fileList').addEventListener('change',update);
 $('selectAllFiles').addEventListener('change',update);
 new MutationObserver(update).observe($('fileList'),{childList:true,subtree:true});
 update();
}
function observeDriveFiles(){
 const fileList=$('fileList');if(!fileList)return;
 new MutationObserver(addMoveButtons).observe(fileList,{childList:true,subtree:true});
 addMoveButtons();
}
function installPhotoNavigation(){
 const button=document.querySelector('#nav [data-page="photos"]');
 button?.addEventListener('click',async()=>{
  const cached=getGalleryCache();
  if(cached){showCachedGallery(cached);return}
  renderGalleryLoading();
  try{const tree=await loadCoreTree();treeCache=tree;treeCacheAt=Date.now();renderGallery(tree)}
  catch(error){renderGalleryError(error)}
 });
 new MutationObserver(()=>{
  if($('photos').classList.contains('hidden')||photoList.querySelector('[data-photo-album-content]'))return;
  const cached=getGalleryCache();
  if(cached){showCachedGallery(cached);return}
  renderGalleryLoading();treeCache=null;treeCacheAt=0;
  loadCoreTree().then(tree=>{treeCache=tree;treeCacheAt=Date.now();renderGallery(tree)}).catch(renderGalleryError);
 }).observe(photoList,{childList:true});
}
style();
makeMoveDialog();
observeDriveFiles();
installBulkMove();
installPhotoNavigation();
})();
