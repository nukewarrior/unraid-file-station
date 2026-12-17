// No host selectors, global handlers or copied WebGUI shell. All styles live here.
const shadow=root.attachShadow({mode:'open'});
const frame=document.createElement('div');
frame.id='frame';
frame.lang='zh-CN';
frame.dir='ltr';
frame.hidden=true;
frame.dataset.theme='unraid';
try {
    if(localStorage.getItem(ufsThemeKey)==='synology')frame.dataset.theme='synology';
} catch { /* Private browsing can disable storage. */ }
frame.innerHTML=`<section id="app" aria-label="File Station 文件浏览器">
 <header id="title"></header>
 <div id="layout">
  <aside id="sidebar" aria-label="文件夹导航"><div id="tree"></div><div class="side-foot" id="treefoot"></div><div id="split" role="separator" aria-label="拖动调整侧栏宽度"></div></aside>
  <div id="backdrop" data-act="tree-hide"></div>
  <section id="main" aria-label="文件浏览器工作区"><div id="nav"></div><div id="toolbar"></div><div id="filterline" hidden></div>
   <div id="workspace"><div tabindex="0" id="files" aria-label="文件列表"></div><aside id="info" hidden></aside></div>
   <footer id="status"></footer>
  </section>
  <section id="tasks" aria-label="任务列表" hidden></section>
 </div>
   </section>
<div id="popup" hidden></div>
<div id="veil" hidden><section id="dialog" role="dialog" aria-modal="true" aria-labelledby="dialogtitle" tabindex="-1"></section></div>
<div id="toast" role="status" aria-live="polite" hidden></div>`;
const stylesheet=document.createElement('link');
stylesheet.rel='stylesheet';
stylesheet.href=new URL('/plugins/unraid-file-station/__ASSETS__/station.css?v=__VERSION__',ORIGIN).href;
const fallback=document.createElement('div');
fallback.innerHTML='正在载入 File Station… <a href="/Tools/Browse?dir=%2Fmnt%2Fuser">打开原生文件管理器</a>';
stylesheet.addEventListener('error',()=>{fallback.firstChild.data='工作区样式未加载，请重新安装或使用原生管理器。';});
stylesheet.addEventListener('load',()=>{fallback.remove();frame.hidden=false;fit();});
shadow.append(stylesheet,fallback,frame);
const $=s=>frame.querySelector(s), $$=s=>Array.from(frame.querySelectorAll(s));
const full=n=>n.path;
const visibleName=s=>s.replaceAll('\n','⏎').replaceAll('\t','⇥');
function esc(v){return String(v??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]))}
const icons={
 left:'M14.5 5L7.5 12l7 7',right:'M9 5l7 7-7 7',down:'M5 8.5l7 7 7-7',up:'M5 15l7-7 7 7',
 back:'M12 20V4m-7 7 7-7 7 7',refresh:'M20 4v6h-6M4 20v-6h6M5 9a7.5 7.5 0 0 1 13-3l2 4M4 14l2 4a7.5 7.5 0 0 0 13-3',
 star:'m12 2.8 2.85 5.8 6.4.93-4.62 4.51 1.08 6.36L12 17.4l-5.71 3 1.08-6.36-4.62-4.51 6.4-.93Z',
 search:'M20.5 20.5 16 16m1.8-6a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Z',close:'M6 6l12 12M18 6 6 18',
 list:'M8 5h13M8 12h13M8 19h13M3 5h.4M3 12h.4M3 19h.4',grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 panel:'M3 4h18v16H3zM14 4v16',info:'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0ZM12 11v5m0-9v.4',
 help:'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0ZM9.4 9a2.65 2.65 0 1 1 4.1 2.25C12.2 12 12 12.6 12 13.5m0 3v.1',
 tasks:'M8 3h8v4H8zM7.5 5H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2M8 12l2.6 2.6L16 10',
 reset:'M3 4v6h6M3.5 10a8.6 8.6 0 1 1 .8 6M12 7v5l3 2',max:'M3 9V4h6m6 0h6v5m0 6v5h-6m-6 0H3v-5',min:'M9 4v5H3m18 0h-6V4m0 16v-5h6M3 15h6v5',
 disk:'M2 15l3-10h14l3 10v4H2zM2.8 14h18.4M6 16.5h.2M9 16.5h.2',server:'M3 3h18v7H3zM3 14h18v7H3zM6.5 6.5h.2M6.5 17.5h.2M15 6.5h3m-3 11h3',
 share:'M2 6h8l2 2h10v10H2zM12 18v3m-4 0h8',folder:'M2 5h8l2 2h10v12H2z',create:'M2 6h8l2 2h10v12H2zM12 11v6m-3-3h6',
 menu:'M4 6h16M4 12h16M4 18h16',more:'M4.5 12a.85.85 0 1 0 .1 0m7.4 0a.85.85 0 1 0 .1 0m7.4 0a.85.85 0 1 0 .1 0',
 filter:'M3 4h18l-7 8v7l-4 2v-9z',cloudOff:'M4 4l16 16M9 5a6 6 0 0 1 9 5 4 4 0 0 1 2.2 6.8M7 8a5 5 0 0 0 0 10h8',
 lock:'M6 10h12v10H6zM8 10V7a4 4 0 0 1 8 0v3M12 14v2',unlock:'M6 10h12v10H6zM8 10V7a4 4 0 0 1 7.8-1M12 14v2',
 copy:'M9 8h12v13H9zM15 8V3H3v13h6',cut:'M10 8 21 19M10 16 21 5M9 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm0 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
 paste:'M8 3h8v4H8zM8 5H4v16h16V5h-4M8 12h8M8 16h6',move:'M3 5h7l2 2h9v11H3zM8 13h8m-3-3 3 3-3 3',
 download:'M12 3v12M7 10l5 5 5-5M4 15v5h16v-5',upload:'M12 15V3M7 8l5-5 5 5M4 15v5h16v-5',
 delete:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
 edit:'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4M13 20h8',calc:'M5 2h14v20H5zM8 6h8v3H8zM8 13h.1M12 13h.1M16 13h.1M8 17h.1M12 17h.1M16 17h.1',
 person:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a8 6 0 0 1 16 0v2Z',terminal:'M2 4h20v16H2zM6 9l3 3-3 3m6 0h5',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3.5 2',check:'M4 12l5 5L20 6',
 eye:'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',path:'M8 4H3v16h5M14 4h7v16h-7M9 17l6-10',
 link:'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 1 0-7-7l-2 2m3 4a5 5 0 0 0-7 0l-3 3a5 5 0 1 0 7 7l2-2',
 alert:'M12 3 2 21h20zM12 9v5m0 3v.2',doc:'M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h6',sort:'M4 6h16M4 12h10M4 18h5',stop:'M5 5h14v14H5z',
 expand:'M5 19 19 5M10 5h9v9M5 10v9h9',settings:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4h4v4H7zm6 6h4v4h-4zm-6 6h4v4H7z'
};
function ic(s){return '<svg aria-hidden="true" class="ico" viewBox="0 0 24 24"><path d="'+(icons[s]||icons.doc)+'"/></svg>'}
const fileArt=(n)=>{const type=n.t||'folder',dir=type==='folder',dev=type==='disk'||type==='drive',isApp=type==='app';
let body='';
if (dir||isApp)body='<path fill="#e79408" d="M2 8q0-3 3-3h8l3 3h12q2 0 2 2v15H2Z"/><path fill="#ffd56b" d="M2 8h12l3 2h12v14H2Z"/><path fill="'+(isApp?'#5aace7':'#fffbf1')+'" d="M4 11h24v8H4Z"/><path fill="#eba01d" d="M1.4 13.8q0-1.3 1.6-1.3h26q1.6 0 1.6 1.3l-.9 11.7q-.15 1.9-2.3 1.9H4.6q-2.15 0-2.3-1.9Z"/><path fill="#ffbb2e" d="M1.3 14q0-1.3 1.6-1.3h26.2q1.6 0 1.6 1.3l-1 10.3q-.2 2-2.4 2H4.7q-2.2 0-2.4-2Z"/><path fill="#ffcf56" d="M1.7 14h28.6l-.1 1H1.8Z"/>'+(isApp?'<path fill="#fff" d="M12 18h11v2H12zm0 4h8v1.5h-8z"/>':'');
else if(dev)body='<path d="M2 20 6 7q.4-1 2-1h16q1.5 0 2 1l4 13v6H2z" fill="#8c9fb6"/><path d="M3 19 7 7h18l4 12z" fill="#dce5ed"/><rect x="2" y="19" width="28" height="7" rx="1.5" fill="#667c97"/><path stroke="#a6b6c8" stroke-width="1.5" d="M6 22.5h10"/><circle cx="25" cy="22.5" r="1.4" fill="#a1f8c6"/>';
else {let color=({image:'#30a878',video:'#8161ce',pdf:'#de5848',sound:'#df6792',zip:'#ad8553',text:'#3a8fe3',cfg:'#6b879c',other:'#8a9bad'})[type]||'#8098b2';
let art=({image:'<circle fill="white" cx="19.5" cy="13" r="2.2"/><path fill="white" d="M7 23l6-8 4 5 3-3 5 6Z"/>',video:'<path fill="white" d="M13 11v13l10-6.5Z"/>',sound:'<path fill="white" d="M13 11v9a3.5 2.7 0 1 0 2 2.4v-8l6-1V18a3.5 2.7 0 1 0 2 2V9Z"/>',zip:'<path stroke="white" stroke-dasharray="2.7 1.4" stroke-width="4" d="M15 4v15"/><rect x="12" y="18" rx="1" width="6" height="6" fill="none" stroke="white" stroke-width="1.5"/>',pdf:'<path d="M8 23Q21 20 15 10Q12 11 20 21Q29 19 18 17Q13 17 8 23" fill="none" stroke="white" stroke-width="1.7" stroke-linecap="round"/>'})[type]||'<path stroke="white" stroke-width="1.9" d="M10 13h12M10 17h12M10 21h8"/>';
body='<path d="M7 2h12l8 8v18q0 2-2 2H7q-2 0-2-2V4q0-2 2-2" fill="'+color+'"/><path fill="#fff" opacity=".45" d="M19 2v6q0 2 2 2h6Z"/>'+art}
return '<svg aria-hidden="true" class="fileico" viewBox="0 0 32 32">'+body+'</svg>'};
const el={app:$('#app'),tree:$('#tree'),files:$('#files'),info:$('#info'),toolbar:$('#toolbar'),nav:$('#nav'),title:$('#title'),status:$('#status'),line:$('#filterline'),tasks:$('#tasks'),popup:$('#popup'),dialog:$('#dialog'),veil:$('#veil'),toast:$('#toast')};
function ib(act,icon,title,cls='',disabled=false){return `<button class="icon ${cls}" data-act="${act}" title="${esc(title)}" aria-label="${esc(title)}" ${disabled?'disabled':''}>${ic(icon)}</button>`}
function btn(act,label,cls='',disabled=false,icon=''){return `<button class="action ${cls}" data-act="${act}" ${disabled?'disabled':''}>${icon?ic(icon):''}${esc(label)}</button>`}
function dropBtn(act,label,disabled=false){return `<button class="action" aria-haspopup="menu" data-act="${act}" ${disabled?'disabled':''}>${label}${ic('down')}</button>`}
const kinds={folder:'文件夹',drive:'设备',disk:'磁盘',link:'链接',text:'文本文件',video:'视频',image:'图像',sound:'音频',pdf:'PDF 文档',cfg:'配置文件',zip:'压缩文件',other:'文件'};
function item(act,label,icon='',hint='',off=false,danger=false){
 return `<button class="menuitem ${danger?'danger':''}" data-act="${act}" ${off?'disabled':''} role="menuitem">${ic(icon||'right')}<span>${esc(label)}</span>${hint?'<small>'+esc(hint)+'</small>':''}</button>`
}
const titleInMenu=s=>'<div class="menutitle">'+esc(s)+'</div>';
const checked=b=>b?'checked':'';
const disabled=b=>b?'disabled':'';
const note=(s,cls='')=>'<div class="notice '+cls+'">'+esc(s)+'</div>';
const line=(id,label,state=false,lock=false)=>`<label class="checkline"><input id="${id}" type="checkbox" ${checked(state)} ${disabled(lock)}>${esc(label)}</label>`;
const entries=(o,v)=>Object.entries(o).map(([key,t])=>`<option value="${esc(key)}" ${v===key?'selected':''}>${esc(t)}</option>`).join('');
const field=(id,label,value='',type='text',attr='')=>`<label class="vert">${esc(label)}<input id="${id}" type="${type}" value="${esc(value)}" ${attr}></label>`;
const pick=(id,label,obj,v='')=>`<label class="vert">${esc(label)}<select id="${id}">${entries(obj,v)}</select></label>`;
const desc=list=>'<dl class="labels">'+list.map(([k,v,cls])=>`<dt>${esc(k)}</dt><dd class="${cls||''}">${esc(v)}</dd>`).join('')+'</dl>';
const sources=list=>'<div class="box src-list">'+list.map(n=>`<div>${fileArt(n)}<code>${esc(full(n))}</code></div>`).join('')+'</div>';
const summary=n=>`<div class="prop-row">${fileArt(n)}<div class="grow"><div class="detail-name">${esc(n.name)}</div><span class="small">${esc(kind(n))}${isDir(n)?'':' · '+formatSize(n.size)}</span></div></div>`;
const palettes={
 unraid:{label:'Unraid 橙灰（默认）',hint:'中性灰 · 橙色高亮',preview:['#494949','#f3f3f3','#ffd9ba','#fff']},
 synology:{label:'群晖蓝',hint:'群晖风格 · 蓝白配色',preview:['#cde4f6','#f3faff','#cfe7fc','#fff']}
};
const currentTheme=()=>frame.dataset.theme==='synology'?'synology':'unraid';
function applyTheme(id){
 if(!Object.hasOwn(palettes,id))return;
 frame.dataset.theme=id;
 try { window.localStorage.setItem(ufsThemeKey,id); }
 catch { /* This view still switches when local storage is unavailable. */ }
}
function themeFields(){
 const active=currentTheme();
 return `<fieldset class="theme-area"><legend>文件浏览器主题</legend><div class="themes-grid">${Object.entries(palettes).map(([id,p])=>`<label class="choice theme-option"><input type="radio" name="file-theme" value="${id}" ${checked(id===active)}><span><b>${p.label}</b><small class="small">${p.hint}</small></span><i class="palette-preview" style="--pre-top:${p.preview[0]};--pre-side:${p.preview[1]};--pre-row:${p.preview[2]};--pre-rest:${p.preview[3]}" aria-hidden="true"></i></label>`).join('')}</div><span class="small">仅更改 File Station 工作区，不改变 Unraid 顶栏、导航和全局设置。</span></fieldset>`
}

function brand(){return `<div class="brand"><svg class="unraid-mark" aria-hidden="true" viewBox="0 0 28 28"><rect x="1" y="1" width="26" height="26" rx="5" fill="#3b302a" stroke="#a75630"/><path d="M5.5 10.5h4.8l1.8 2h10.4v7.4a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5z" fill="#ff8c2f"/><path d="M8.2 15.9h5.3m-5.3 2.8h8" stroke="#633016" stroke-width="1.15" stroke-linecap="round"/></svg>${fileArt({t:'app'})}File Station</div>`}
const nativeLink=(p, text='原生管理器', extra='')=>{
    const good=transferable(p) && depthOK(p) && (p===USER_ROOT || (!state.failed && state.dir===p));
    return `<a class="native-link ${extra}" href="${esc(good?nativeURL(p):new URL(defaultNative,ORIGIN).href)}" target="_blank" rel="noopener noreferrer" title="${esc(good?'打开原生文件管理器：'+p:'从原生用户共享入口打开')}" aria-label="${esc(text)}">${ic('expand')}<span>${esc(good?text:text)}</span></a>`;
};
let popupOrigin=null, toastTimer, modal=null, previousFocus=null;
const hiddenDialog=()=>el.veil.hidden;
function toast(message,bad=false) {
    clearTimeout(toastTimer);
    el.toast.classList.toggle('bad',bad);
    el.toast.innerHTML=ic(bad?'alert':'info')+'<span>'+esc(message)+'</span>';
    el.toast.hidden=false;
    toastTimer=setTimeout(()=>{el.toast.hidden=true;},bad?6000:2800);
}
function fit() {
    if(frame.hidden)return;
    const before=root.getBoundingClientRect().top;
    const height=Math.max(340,window.innerHeight-Math.max(0,before)-57);
    frame.style.setProperty('--ufs-height',Math.floor(height)+'px');
}
function closeMenu(restore=false) {
    el.popup.hidden=true;el.popup.replaceChildren();
    if(popupOrigin?.isConnected) {
        popupOrigin.setAttribute('aria-expanded','false');
        if(restore)popupOrigin.focus({preventScroll:true});
    }
    popupOrigin=null;
}
function menu(origin,html) {
    const same=popupOrigin===origin && !el.popup.hidden;
    closeMenu();
    if(same)return;
    popupOrigin=origin instanceof Element?origin:null;
    popupOrigin?.setAttribute('aria-expanded','true');
    const host=frame.getBoundingClientRect();
    const rect=popupOrigin?origin.getBoundingClientRect():{left:origin.x,top:origin.y,bottom:origin.y};
    el.popup.innerHTML=html;
    el.popup.setAttribute('role','menu');el.popup.hidden=false;
    el.popup.style.left='7px';el.popup.style.top='7px';el.popup.scrollTop=0;
    const width=el.popup.offsetWidth, height=el.popup.offsetHeight;
    let y=rect.bottom-host.top+3;
    if(y+height>host.height-7) y=Math.max(7,Math.min(rect.top-host.top-height-3,host.height-height-7));
    el.popup.style.left=Math.max(7,Math.min(rect.left-host.left,host.width-width-7))+'px';
    el.popup.style.top=y+'px';
    el.popup.querySelector('button:enabled')?.focus({preventScroll:true});
}
function disposeDialog() {
    modal?.ctl.abort();
    if(modal?.url)URL.revokeObjectURL(modal.url);
    modal=null;
}
function dismiss() {
    disposeDialog();el.dialog.replaceChildren();el.veil.hidden=true;el.app.inert=false;
    if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
    else el.files.focus({preventScroll:true});
    previousFocus=null;
}
function dialog(heading,inside,{icon='folder',size='',ok='',red=false,extra='',submit=null,actions={},expand=false,
    url=null,focus=''}={}) {
    if(hiddenDialog())previousFocus=popupOrigin||shadow.activeElement;
    closeMenu();disposeDialog();
    el.toast.hidden=true;
    modal={ctl:new AbortController(),submit,actions,url,busy:false};
    el.dialog.className=size;
    el.dialog.innerHTML=`<header>${ic(icon)}<h2 id="dialogtitle" class="ellipsis">${esc(heading)}</h2>${expand?ib('dlg-max','max','切换窗口大小'):''}${ib('dismiss','close','关闭窗口')}</header>
      <div class="body">${inside}<div role="alert" id="err" class="msg-error"></div></div>
      <footer>${extra}${btn('dismiss',ok?'取消':'关闭')}${ok?btn('accept',ok,red?'red':'primary'):''}</footer>`;
    el.veil.hidden=false;el.app.inert=true;
    const first=(focus && $(focus)) || $('#dialog footer [data-act=dismiss]')||el.dialog;
    first.focus({preventScroll:true});
    return modal;
}
function modalError(err) {
    if($('#err')) {
        $('#err').textContent=complaint(err);
        $('#err').scrollIntoView({block:'nearest'});
    }
}
async function submitDialog() {
    const here=modal;
    if(!here?.submit || here.busy)return;
    here.busy=true;const ok=$('#dialog [data-act=accept]');
    if(ok)ok.disabled=true;
    $('#err').textContent='';
    try {await here.submit(here.ctl.signal);}
    catch(e) {if(here===modal)modalError(e);}
    finally {
        if(here===modal) {
            here.busy=false;
            if(ok)ok.disabled=false;
            if(!shadow.activeElement || !el.dialog.contains(shadow.activeElement)) {
                $('#dialog footer [data-act=dismiss]')?.focus({preventScroll:true});
            }
        }
    }
}
function downloadBlob(blob,name) {
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download=name;
    frame.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function exportReport() {
    // Only counters with internal, predefined codes. No path, name, host, user,
    // location, server content, token, timestamp, clipboard or raw messages.
    downloadBlob(new Blob([JSON.stringify(diagnostics,null,2)],{type:'application/json'}),'file-station-checks.json');
}
