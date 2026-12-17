let mainRequest=null, treeGeneration=0;
function rememberDirs(pairs) {
    for(const [parent,dirs] of pairs) {
        const now=new Set(dirs.filter(navigable).map(r=>r.path));
        for(const old of state.dirs.get(parent)||[]) {
            if(!now.has(old.path)) {
                for(const k of state.dirs.keys())if(within(k,old.path))state.dirs.delete(k);
                state.expanded.delete(old.path);
            }
        }
        state.dirs.set(parent,dirs);
        for(const pin of state.favorites) {
            if(!knownSharePath(pin) || (parentOf(pin)===parent && !now.has(pin))) state.favorites.delete(pin);
        }
    }
}
function cancelTreeReads() {
    ++treeGeneration;
    for(const req of state.treeLoads.values())req.abort();
    state.treeLoads.clear();
}
async function go(path,{index=null,refresh=false,initial=false}={}) {
    closeMenu();
    if(!hiddenDialog()||state.handoff)return;
    try{parts(path);}catch(e){toast(complaint(e),true);return;}
    mainRequest?.abort();
    cancelTreeReads();
    const req=mainRequest=new AbortController();
    state.busy=true;state.message='';state.failed=false;
    frame.classList.remove('tree-visible');state.pref.info=frame.clientWidth<850?false:state.pref.info;
    drawControls();drawNotice();el.files.setAttribute('aria-busy','true');
    const beforeRows=selected();
    try {
        const r=await walk(path,{fresh:true,signal:req.signal});
        if(req!==mainRequest||req.signal.aborted)return;
        rememberDirs(r.pending);
        if(index!==null)state.at=index;
        else if(state.history[state.at]!==path) {
            state.history=state.history.slice(0,state.at+1).concat(path).slice(-80);
            state.at=state.history.length-1;
        }
        state.dir=path;state.rows=r.rows;
        for(const p of parts(path))state.expanded.add(p);
        emptySelection();
        if(!refresh) {
            state.filters={};state.page=0;
            el.files.scrollTop=el.files.scrollLeft=0;
        } else {
            const exact=new Map(beforeRows.map(row=>[row.path,signature(row)]));
            for(const row of state.rows)if(exact.get(row.path)===signature(row))state.selected.add(row.path);
            if(state.selected.size<beforeRows.length)state.message='目录已更新，已移除发生变化的选项。';
        }
        if(!context.started)state.message='阵列未启动或状态未知，仅可浏览当前可见内容。';
        else if(shares.get(sharedName(path))?.exclusive)state.message='独占共享：保留 /mnt/user 路径。此处只读。';
        if(refresh)passed('refresh');
        if(initial)passed('entry');
    }catch(e) {
        if(req!==mainRequest)return;
        if(req.signal.aborted) {state.message='已取消读取。';state.failed=state.at<0;}
        else {state.failed=true; state.message=complaint(e)+(state.at>=0?' 已保留上次视图。':'');}
        state.access=false;state.clip=null;emptySelection();
    }finally{
        if(req===mainRequest) {
            state.busy=false;mainRequest=null;
            draw();
        }
    }
}
async function expand(path) {
    if(state.busy || !knownSharePath(path))return;
    if(state.treeLoads.has(path)){state.treeLoads.get(path).abort();state.treeLoads.delete(path);drawTree();return;}
    if(state.expanded.delete(path))return drawTree();
    if(state.treeLoads.size>=2)return toast('请等待已展开的目录读取完成。');
    const gen=treeGeneration,req=new AbortController();
    state.treeLoads.set(path,req);drawTree();
    try {
        const result=await walk(path,{fresh:true,signal:req.signal});
        if(gen!==treeGeneration || req.signal.aborted)return;
        rememberDirs(result.pending);
        state.expanded.add(path);passed('expand');
    } catch(e) {
        if(!req.signal.aborted)toast(complaint(e),true);
    } finally {
        if(state.treeLoads.get(path)===req)state.treeLoads.delete(path);
        drawTree();
    }
}
function pin(path) {
    if(!knownSharePath(path) || (path!==state.dir && !state.favorites.has(path)))return;
    if(!state.favorites.delete(path)) {state.favorites.add(path);state.collapsed.delete('pins');toast('已添加到本页收藏。');}
    drawTree();drawNav();
}
function changeFilters(filters={},{editing=false}={}) {
    state.filters=filters;state.page=0;emptySelection();el.files.scrollTop=0;
    if(!state.failed)state.message='';
    if(!editing)drawNav();
    refilter();drawList();
}
function sortBy(field) {
    state.sign=state.order===field?-state.sign:1;state.order=field;
    refilter();
    if(state.focus) {
        const i=state.visible.findIndex(r=>r.path===state.focus);
        if(i>=0)state.page=Math.floor(i/LIMIT.page);
    }
    el.files.scrollTop=0;drawList();
}
function revealFocus() {
    const row=state.rows.find(r=>r.path===state.focus);
    if(row)$('.drow[data-id="'+row.id+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
function copyToClip(kind) {
    if(!state.access)return settings(true);
    const rows=selected();
    if(!movable(rows))return toast('选区含未确认的项目，或超过 '+LIMIT.handoff+' 项。请先核对设备和路径。',true);
    state.clip={kind,rows};drawControls();drawList();toast('已暂存 '+rows.length+' 项。进入目标目录后粘贴。');
}
function paste() {
    if(!state.clip)return toast('文件剪贴板为空。');
    stageDialog(state.clip.kind,state.clip.rows,state.dir);
}
const actionsTable={
    new:['新建文件夹','create','填写新名称，确认无同名后交给原生窗口。'],
    upload:['上传到此目录','upload','在原生标签页点「上传」选择文件。上传期间请保持该页面打开。'],
    rename:['重命名','edit','原生重命名可能替换同名项。请在原生确认前再次核对目标名称。'],
    copy:['复制到','copy','选择已有目标目录。不会勾选覆盖，发现同名会停止。'],
    move:['移动到','move','移动可能移除来源。请核对全部路径。跨盘任务中断可能只完成一部分。'],
    delete:['永久删除前核对','delete','只在原生页面定位并勾选，不自动点删除。请核对每个完整路径，删除可能无法恢复。'],
    owner:['更改所有者','person','原生会递归更改目录及其内容。目标用户和用户组请在原生窗口再次核对。'],
    perm:['更改权限','lock','目录及其中的内容都会受影响。原生还会处理执行权限（ugo+X），这不是简单的数字权限替换。'],
    editor:['原生编辑','edit','将在原生页面定位并勾选。点击原生文件名打开，保存前核对最新内容。'],
    viewer:['原生预览','eye','将在原生页面定位并勾选。点击文件名打开原生查看器。'],
    search:['搜索子目录','search','只带入名称模式。原生页面会显示结果和任务状态，需在原生窗口点击开始。']
};
function stageDialog(kind, rows=[], target='') {
    if(writing(kind)&&!state.access)return settings(true);
    if(!dataReady())return toast('请先重新读取目录。',true);
    const [title,icon,hint]=actionsTable[kind];
    const dir=rows.length?parentOf(rows[0].path):state.dir;
    if(!knownSharePath(dir))return toast('请先打开一个用户共享。',true);
    const transfer=kind==='copy'||kind==='move', naming=kind==='new'||kind==='rename';
    const risky=['delete','owner','perm','move','rename'].includes(kind);
    if(writing(kind) && (!group(dir) || (rows.length && !movable(rows)))) {
        return dialog('此操作需要原生核对',note('目录受保护、位置不完整、包含链接或超过单次核对上限（10 项）。请从原生页面单独核对。','caution')+nativeLink(dir),{icon:'alert'});
    }
    if(kind==='rename')target=rows[0].name;
    if(transfer && !target)target=dir;
    const choices=transfer?`<div class="stack">
       <label class="vert" for="destination">完整目标目录</label>
       <div class="picker">${ib('target-up','back','上一级目录')}<input type="text" id="destination" autocomplete="off" spellcheck="false" value="${esc(target)}">
       ${btn('target-open','读取')}</div><div id="target-tree" class="mini-list" role="region" aria-label="目标目录"></div>
       <span class="small">只能选择用户共享内的目录。可返回用户共享总览选其他共享，或从本页收藏选择。</span></div>`:'';
    const scope=rows.length?sources(rows):`<div class="box"><code>${esc(dir)}</code></div>`;
    const text=naming?field('proposal','新名称',target,'text','maxlength="255" autocomplete="off"'):
        kind==='search'?field('proposal','名称模式',target,'text','maxlength="160" autocomplete="off"'):'';
    const ownerFields=kind==='owner'?pick('new-owner','新所有者和用户组',
        Object.fromEntries([['','请选择…'],...[...allowedOwners].sort().map(x=>[x,x+' : '+(x==='root'?'root':'users')])]),''):'';
    const permissionFields=kind==='perm'?'<div class="permission-levels">'+permissionParts.map(([,key,label])=>
        pick('permission-'+key,label,permissionLevels,'')).join('')+'</div>':'';
    const confirm=risky?line('confirm-scope','我已核对全部来源和作用范围。原生页面仍需手动确认。'):'';
    const view=dialog(title,`<div class="form"><div><div class="label-line">${rows.length?'已选择 '+rows.length+' 项':'当前目录'}</div>${scope}</div>
        ${choices}${text}${ownerFields}${permissionFields}${note(hint,risky?'caution':'')}${confirm}
        <div class="small">打开新标签页后，请等自动核对完成。不会自动点击开始、入队或保存。</div></div>`,
        {icon,size:transfer?'wide':'',ok:'交给 Unraid…',red:kind==='delete',focus:naming&&!risky?'#proposal':'',
        submit:async signal=>{
            const value=kind==='owner'?$('#new-owner').value:
                kind==='perm'?permissionParts.map(([,key])=>$('#permission-'+key).value):
                transfer?$('#destination').value:$('#proposal')?.value||'';
            if(risky)insist($('#confirm-scope').checked,'confirm','请先勾选确认范围。');
            if(kind==='search')insist(value.trim() && !/[\u0000-\u001f]/.test(value),'pattern','请填写名称模式。');
            const plan={kind,dir,rows,target:value};
            checkPlan(plan);
            const body=$('#dialog .body');
            body.inert=true;
            try {
                await handoff(plan,signal);
                if(signal.aborted)return;
                if(transfer && state.clip?.rows===rows)state.clip=null;
                dismiss();
                state.message=selectOnly.has(kind)?'已交给原生页，请在原生页核对并操作。':'已准备原生对话框，尚未提交。请在原生页面核对。';
                drawControls();drawNotice();drawStatus();
            } finally {body.inert=false;}
        }});
    if(naming)$('#proposal').select();
    if(risky) {
        // A changed proposal invalidates the previous scope acknowledgement.
        for(const input of $$('#dialog input:not([type=checkbox]),#dialog select')) {
            input.addEventListener('input',()=>{const box=$('#confirm-scope');if(box)box.checked=false;});
        }
    }
    if(!transfer)return;
    let pickerSerial=0,pickerRequest=null;
    const loadPicker=async path=>{
        if(!path)return;
        const serial=++pickerSerial;
        const box=$('#target-tree');
        pickerRequest?.abort();pickerRequest=new AbortController();
        const req=pickerRequest;view.ctl.signal.addEventListener('abort',()=>req.abort(),{once:true});
        if($('#destination').value!==path && $('#confirm-scope'))$('#confirm-scope').checked=false;
        $('#destination').value=path;
        box.textContent='正在读取目录…';
        try {
            parts(path);
            const dirs=(await walk(path,{signal:req.signal,fresh:true})).rows.filter(isDir);
            if(modal!==view || serial!==pickerSerial || $('#destination').value!==path)return;
            const targets=[...new Set([...state.favorites,...treeSorted(dirs).filter(navigable).map(r=>r.path)])]
                .filter(p=>p!==path && knownSharePath(p) && !!group(p));
            box.innerHTML=targets.slice(0,200).map((p,i)=>{
                view.actions['dest'+i]=()=>loadPicker(p);
                const label=state.favorites.has(p)?p:nameOf(p);
                return `<button data-act="dest${i}" title="${esc(p)}">${ic(state.favorites.has(p)?'star':'folder')}<span class="ellipsis">${esc(label)}</span></button>`;
            }).join('')||'<span class="small">没有可选子目录。目标必须是已核实的普通用户共享目录。</span>';
        }catch(e){if(modal===view&&serial===pickerSerial)box.textContent=complaint(e);}
    };
    view.actions['target-open']=()=>loadPicker($('#destination').value);
    view.actions['target-up']=()=>loadPicker(parentOf($('#destination').value));
    $('#destination').addEventListener('input',()=>{$('#target-tree').textContent='按 Enter 或点「读取」检查目标。';});
    loadPicker(target);
}
function actionMenu(origin) {
    const a=selected(),one=a.length===1,r=a[0],ok=dataReady(), any=ok&&a.length>0;
    const m=!!(ok && a.length && group(parentOf(r.path)) && a.every(x=>!unsafe(x)) && a.length<=LIMIT.handoff);
    const read=one && !r.dir && !r.broken && !r.odd && r.link===null && !r.locked && !r.uncertain && r.locations.length===1 && transferable(r.path) && staticRoute(r.path);
    menu(origin, titleInMenu(one?r.name:a.length?'已选择 '+a.length+' 项':'当前目录')+
        (one?item('open','打开','eye','Enter',!ok):'')+
        item('properties','属性','info','',!a.length)+(one&&r.locations.length?item('loc:'+r.id,'查看位置','disk'):'')+
        item('path','查看完整路径','path','',a.length>1)+
        (one&&!r.dir?item('download','下载','download','',!read||!ok):'')+
        item('calc','计算占用空间…','calc','',!any||a.length>LIMIT.batch)+
        '<hr>'+item('clip-copy','复制','copy','⌘ C',!m)+item('clip-move','剪切','cut','⌘ X',!m)+
        item('paste','粘贴到当前目录…','paste','⌘ V',!state.clip||!group(state.dir))+
        '<hr>'+item('copy','复制到…','copy','',!m)+item('move','移动到…','move','',!m)+
        item('rename','重命名…','edit','F2',!one||!m)+
        item('owner','更改所有者…','person','',!m)+item('perm','更改权限…','lock','',!m)+
        item('delete','永久删除前核对…','delete','Del',!m,true));
}
function toolMenu(origin) {
    menu(origin,item('advanced','搜索与筛选…','search')+item('addr','输入路径','path')+
        item('pin:'+keyOf(state.dir),state.favorites.has(state.dir)?'取消收藏':'收藏当前目录','star','',!knownSharePath(state.dir))+
        item('info','详细信息','panel')+item('age','切换时间显示','clock')+
        '<hr>'+item('tasks','原生文件任务','tasks')+item('help','帮助与诊断','help')+
        item('report','导出脱敏诊断','download'));
}
function sortMenu(origin) {
    menu(origin,['name','size','kind','ts','dev','owner','perm'].map((key,i)=>
       item('sort:'+key,['名称','大小','类型','修改日期','位置','所有者','权限'][i],state.order===key?(state.sign===1?'up':'down'):'sort')).join('')+
       '<hr>'+item('advanced','筛选…','filter')+item('clear','清除筛选','close','',!filtered()));
}
