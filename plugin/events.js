function execute(action,origin) {
    if(!hiddenDialog()) {
        if(action==='dismiss')return dismiss();
        if(action==='dlg-max')return el.dialog.classList.toggle('max');
        if(action==='accept')return submitDialog();
        if(!modal.busy && Object.hasOwn(modal.actions,action))return modal.actions[action]();
        return;
    }
    const [cmd,arg]=action.split(':');
    const a=selected();
    if(!['actions','tools','sort','rowmenu'].includes(cmd)||arg)closeMenu();
    switch(cmd) {
        case 'go':return go(decodeURIComponent(arg));
        case 'expand':return expand(decodeURIComponent(arg));
        case 'section':
            if(!state.collapsed.delete(arg))state.collapsed.add(arg);
            return drawTree();
        case 'pin':return pin(decodeURIComponent(arg));
        case 'back':if(state.at>0)return go(state.history[state.at-1],{index:state.at-1});return;
        case 'forward':if(state.at+1<state.history.length)return go(state.history[state.at+1],{index:state.at+1});return;
        case 'up':if(parentOf(state.dir))return go(parentOf(state.dir));return;
        case 'addr':return addressEdit();
        case 'path-apply':return go($('#pathbox').value);
        case 'path-cancel':return drawNav();
        case 'refresh':return go(state.dir,{refresh:true});
        case 'cancel-read':return mainRequest?.abort();
        case 'dismiss-msg':state.message='';return drawNotice();
        case 'tree':frame.classList.toggle('tree-visible');return;
        case 'tree-hide':frame.classList.remove('tree-visible');return;
        case 'info':state.pref.info=!state.pref.info;drawControls();return drawInfo();
        case 'age':state.pref.age=!state.pref.age;return drawList();
        case 'list':case 'grid':case 'switchview':
            state.pref.grid=cmd==='switchview'?!state.pref.grid:cmd==='grid';
            el.files.scrollTop=0;drawControls();return drawList();
        case 'prev':case 'next':
            state.page+=cmd==='next'?1:-1;emptySelection();el.files.scrollTop=0;return drawList();
        case 'sort':return arg?sortBy(arg):sortMenu(origin);
        case 'prefs':return settings();
        case 'clear':return changeFilters();
        case 'advanced':return advancedSearch();
        case 'open':return a.length===1?openRow(a[0]):undefined;
        case 'new':case 'upload':return stageDialog(cmd);
        case 'rename':if(a.length!==1)return;return stageDialog(cmd,a);
        case 'copy':case 'move':case 'perm':case 'owner':case 'delete':
            if(!a.length)return;
            return stageDialog(cmd,a);
        case 'clip-copy':return copyToClip('copy');
        case 'clip-move':return copyToClip('move');
        case 'paste':return paste();
        case 'clip-clear':state.clip=null;drawControls();return drawList();
        case 'loc':return locations(rowById(arg));
        case 'path':return showPath(a.length===1?a[0].path:state.dir);
        case 'properties':return properties(a);
        case 'download':if(a.length===1)return download(a[0]);return;
        case 'calc':return sizePanel(a);
        case 'help':return help();
        case 'report':return exportReport();
        case 'task-refresh':return readTasks();
        case 'tasks':return showTasks(!state.tasksOpen);
        case 'rowmenu':
            if(!state.selected.has(rowById(arg).path)){choose(rowById(arg));updateSelection();}
            return actionMenu(origin);
        case 'actions':return actionMenu(origin);
        case 'tools':return toolMenu(origin);
    }
}
function handle(action,origin) {
    Promise.resolve().then(()=>execute(action,origin)).catch(e=>{
        if(modal)modalError(e);else toast(complaint(e),true);
    });
}
function selectPage(on=true) {
    emptySelection();
    if(on) {
        for(const r of pageRows())state.selected.add(r.path);
        state.anchor=state.focus=pageRows()[0]?.path||null;
    }
    updateSelection();
}
let touch=false;
frame.addEventListener('pointerdown',e=>{
    touch=e.pointerType==='touch';
    if(!e.target.closest('#popup') && !popupOrigin?.contains(e.target))closeMenu();
    if(state.tasksOpen && !e.target.closest('#tasks,#taskbutton'))showTasks(false);
});
frame.addEventListener('click',e=>{
    const button=e.target.closest('[data-act]');
    if(button && !button.disabled) {
        e.preventDefault();
        return handle(button.dataset.act,button);
    }
    if(!hiddenDialog())return;
    if(e.target.closest('.crumbs'))return addressEdit();
    if(!el.files.contains(e.target) || !dataReady())return;
    if(e.target.id==='all')return selectPage(e.target.checked);
    const node=e.target.closest('.drow');
    if(!node) {
        if(!e.target.closest('.thead')){emptySelection();updateSelection();}
        return;
    }
    const row=rowById(node.dataset.id), check=!!e.target.closest('.check');
    if(touch && !check && state.selected.size===1 && state.selected.has(row.path))return openRow(row);
    choose(row,{range:e.shiftKey,toggle:e.ctrlKey||e.metaKey||check});
    updateSelection();el.files.focus({preventScroll:true});
});
el.files.addEventListener('dblclick',e=>{
    if(touch || e.target.closest('button,input,.check'))return;
    const node=e.target.closest('.drow');
    if(node && dataReady())openRow(rowById(node.dataset.id));
});
frame.addEventListener('contextmenu',e=>{
    if(!hiddenDialog() || e.target.closest('input,textarea,select'))return;
    const crumb=e.target.closest('[data-crumb]');
    if(crumb) {
        e.preventDefault();showPath(decodeURIComponent(crumb.dataset.crumb));return;
    }
    if(!el.files.contains(e.target) || !dataReady())return;
    e.preventDefault();
    const node=e.target.closest('.drow');
    if(node) {
        const row=rowById(node.dataset.id);
        if(!state.selected.has(row.path))choose(row);
    } else emptySelection();
    updateSelection();actionMenu({x:e.clientX,y:e.clientY});
});
const searchChange=()=>changeFilters({...state.filters,q:$('#search').value},{editing:true});
frame.addEventListener('input',e=>{if(e.target.id==='search'&&!e.isComposing)searchChange();});
frame.addEventListener('compositionend',e=>{if(e.target.id==='search')searchChange();});
function limitFocus(e) {
    const focusable=$$('#dialog button:enabled,#dialog input:enabled,#dialog textarea,#dialog select,#dialog a[href],#dialog summary')
        .filter(n=>n.getClientRects().length && !n.closest('[inert]'));
    const i=focusable.indexOf(shadow.activeElement);
    if(!focusable.length)return;
    if(i===-1 || (e.shiftKey && i===0) || (!e.shiftKey&&i===focusable.length-1)) {
        e.preventDefault();focusable[e.shiftKey?focusable.length-1:0]?.focus();
    }
}
frame.addEventListener('keydown',e=>{
    if(e.isComposing || e.keyCode===229)return;
    const k=e.key, ctrl=e.metaKey||e.ctrlKey;
    const stop=()=>{e.preventDefault();e.stopPropagation();};
    if(!hiddenDialog()) {
        if(k==='Escape'){stop();dismiss();}
        else if(k==='Tab')limitFocus(e);
        else if(k==='Enter'&&e.target.id==='destination') {stop();handle('target-open');}
        return;
    }
    if(!el.popup.hidden) {
        if(k==='Escape') {stop();closeMenu(true);return;}
        if(k==='ArrowUp'||k==='ArrowDown') {
            stop();const items=$$('#popup button:enabled'),i=items.indexOf(shadow.activeElement);
            items[(i+(k==='ArrowUp'?-1:1)+items.length)%items.length]?.focus();
        }
        return;
    }
    if(e.target.closest('input,textarea,select,[contenteditable]')) {
        if(e.target.id==='pathbox' && ['Enter','Escape'].includes(k)) {stop();handle(k==='Enter'?'path-apply':'path-cancel');}
        if(e.target.id==='search' && k==='Escape'){stop();changeFilters();el.files.focus();}
        return;
    }
    if(k==='Escape') {
        stop();
        if(state.tasksOpen)showTasks(false);
        else if(frame.classList.contains('tree-visible'))frame.classList.remove('tree-visible');
        else if($('#pathbox'))drawNav();
        else {emptySelection();updateSelection();}
        return;
    }
    if(ctrl && k.toLowerCase()==='f') {stop();$('#search')?.focus();return;}
    if(e.altKey && ['ArrowUp','ArrowLeft','ArrowRight'].includes(k)){
        stop();handle(({ArrowUp:'up',ArrowLeft:'back',ArrowRight:'forward'})[k]);return;
    }
    if(!el.files.contains(e.target)||e.target.closest('button')||!dataReady())return;
    if(ctrl) {
        const cmd=({a:'all',c:'clip-copy',x:'clip-move',v:'paste'})[k.toLowerCase()];
        if(cmd){stop();if(cmd==='all')selectPage();else handle(cmd);}
        return;
    }
    if(k==='ArrowUp'||k==='ArrowDown') {
        stop();const rows=pageRows();if(!rows.length)return;
        const i=rows.findIndex(r=>r.path===state.focus);
        const next=i<0?0:Math.min(rows.length-1,Math.max(0,i+(k==='ArrowDown'?1:-1)));
        choose(rows[next],{range:e.shiftKey});updateSelection();revealFocus();return;
    }
    if(k==='Enter'||k==='F2'||k==='Delete') {
        stop();handle(({Enter:'open',F2:'rename',Delete:'delete'})[k]);
    }
});
el.files.addEventListener('dragstart',e=>{
    const node=e.target.closest('.drow');
    if(!node || e.target.closest('button,input')||!e.dataTransfer)return e.preventDefault();
    const row=rowById(node.dataset.id);
    if(!state.selected.has(row.path)) {choose(row);updateSelection();}
    const rows=selected();
    if(!movable(rows))return e.preventDefault();
    state.drag=rows;
    e.dataTransfer.effectAllowed='copyMove';
    e.dataTransfer.setData('application/x-ufs-selection','selection');
});
function clearHover() {for(const node of $$('.dragover'))node.classList.remove('dragover');}
frame.addEventListener('dragover',e=>{
    if(!state.drag) {
        if(e.dataTransfer?.types?.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='none';}
        return;
    }
    const node=e.target.closest('[data-drop]');
    if(!node)return;
    e.preventDefault();e.dataTransfer.dropEffect=e.shiftKey?'move':'copy';
    if(!node.classList.contains('dragover')){clearHover();node.classList.add('dragover');}
});
frame.addEventListener('dragleave',e=>{
    if(!frame.contains(e.relatedTarget))clearHover();
});
frame.addEventListener('dragend',()=>{state.drag=null;clearHover();});
frame.addEventListener('drop',e=>{
    e.preventDefault();clearHover();
    const rows=state.drag;state.drag=null;
    if(!rows)return toast('本机文件请使用「上传」，在原生窗口选择文件。');
    const node=e.target.closest('[data-drop]');
    if(node)stageDialog(e.shiftKey?'move':'copy',rows,decodeURIComponent(node.dataset.drop));
});
const split=$('#split');
split.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    e.preventDefault();split.setPointerCapture(e.pointerId);
});
split.addEventListener('pointermove',e=>{
    if(!split.hasPointerCapture(e.pointerId))return;
    const width=Math.max(160,Math.min(420,frame.clientWidth*0.4,e.clientX-frame.getBoundingClientRect().left));
    frame.style.setProperty('--side',Math.round(width)+'px');
});
split.addEventListener('pointerup',e=>{if(split.hasPointerCapture(e.pointerId))split.releasePointerCapture(e.pointerId);});
function returned() {
    if(document.hidden)return;
    if(state.tasksOpen)readTasks();
    if(state.handedOff && hiddenDialog() && !state.busy) {
        state.handedOff=false;
        go(state.dir,{refresh:true});
    }
}
function resizeStation() {closeMenu();fit();}
window.addEventListener('resize',resizeStation);
const observedSize=new ResizeObserver(()=>{if(frame.clientWidth!==state.width){state.width=frame.clientWidth;resizeStation();}});
observedSize.observe(root);
document.addEventListener('visibilitychange',returned);
window.addEventListener('focus',returned);
window.addEventListener('pagehide',()=>{
    mainRequest?.abort();cancelTreeReads();showTasks(false);closeMenu();disposeDialog();
    for(const req of activeRequests)req.abort();
    state.access=false;state.clip=null;state.drag=null;state.favorites.clear();state.selected.clear();
    observedSize.disconnect();clearTimeout(toastTimer);
});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
draw();
if(compatible) {
    go(USER_ROOT,{initial:true}).then(()=>{
        const links=new URL(location.href).searchParams.getAll('dir');
        if (links.length===1 && knownSharePath(links[0]) && !state.failed &&
            state.dir===USER_ROOT && !mainRequest) go(links[0]);
    });
} else {state.failed=true;state.message='此测试版只支持 Unraid 7.4.1，未发出文件请求。';draw();}
