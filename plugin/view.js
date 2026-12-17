const keyOf=p=>esc(pathKey(p));
const pageRows=()=>state.visible.slice(state.page*LIMIT.page,(state.page+1)*LIMIT.page);
const dataReady=()=>compatible && !state.failed && !state.busy && !state.handoff;
const dataAttrs=p=>`data-path="${keyOf(p)}"${group(p)?` data-drop="${keyOf(p)}"`:''}`;
const treeSorted=rows=>[...rows].sort((a,b)=>collate.compare(a.name,b.name));
function drawHeader() {
    const n=state.taskData;
    const count=n ? n.queue.length+Number(!!n.active) : 0;
    el.title.innerHTML=`${ib('tree','menu','显示文件夹树','mobile-only')}${brand()}
        <span class="version">7.4.1 · Beta __BETA__</span><span class="grow"></span>
        <span class="mode">${ic(state.access?'unlock':'lock')}${state.access?'原生确认':'只读浏览'}</span>
        ${nativeLink(state.dir,'原生管理器','top-native')}
        <button class="task-button ${state.tasksOpen?'on':''}" data-act="tasks" id="taskbutton" aria-expanded="${state.tasksOpen}" aria-label="任务列表" title="原生任务快照">
        ${ic('tasks')}<span>任务列表</span><b>${count||''}</b></button>
        <span class="vline"></span>${ib('help','help','帮助与诊断')}`;
}
function treeRow(path,depth,row=null,pin=false) {
    const has=state.dirs.get(path);
    const expand=!!(state.expanded.has(path));
    const disabled=!!(row&&!navigable(row));
    const key=keyOf(path);
    const loading=state.treeLoads.has(path);
    const childList=expand && !pin && has?treeSorted(has):[];
    const icon='folder';
    const children=childList.slice(0,LIMIT.tree);
    let content=`<div class="tree-row ${state.dir===path?'sel':''}" style="--indent:${Math.min(depth,22)}" ${dataAttrs(path)}>
      ${pin||disabled?'<span class="t-exp"></span>':`<button class="t-exp" data-act="expand:${key}" aria-label="${expand?'收起':'展开'} ${esc(path)}" aria-expanded="${expand}">${loading?'…':ic(expand?'down':'right')}</button>`}
      <button class="t-open" data-act="go:${key}" title="${esc(path)}" ${disabled?'disabled':''}>${fileArt({t:icon})}<span class="ellipsis">${esc(folderLabel(path))}</span>${row?.locked?ic('lock'):row?.link?ic('link'):''}</button>
      ${pin?ib('pin:'+key,'close','移出收藏','unpin'):''}</div>`;
    for(const child of children)content+=treeRow(child.path,depth+1,child);
    if(children.length<childList.length)content+='<div class="tree-empty">其余目录请在列表中查看</div>';
    if(!pin && expand && has && !has.length)content+='<div class="tree-empty">没有子目录</div>';
    return content;
}
function drawTree() {
    const keep=el.tree.scrollTop;
    const block=(key,icon,label,content)=>{
        const open=!state.collapsed.has(key);
        return `<div class="tree-block"><button class="tree-label" data-act="section:${key}" aria-expanded="${open}">${ic(open?'down':'right')}${ic(icon)}${label}</button>${open?content:''}</div>`;
    };
    const pins=[...state.favorites].filter(knownSharePath).map(p=>treeRow(p,0,null,true)).join('');
    const dirs=treeSorted(state.dirs.get(USER_ROOT)||[]).filter(r=>knownSharePath(r.path));
    const contents=dirs.slice(0,LIMIT.tree).map(r=>treeRow(r.path,0,r)).join('')+
        (dirs.length>LIMIT.tree?'<div class="tree-empty">其余共享请在右侧列表查看</div>':'');
    el.tree.innerHTML=block('pins','star','我的收藏',pins||'<div class="tree-empty">点路径栏的星标收藏目录</div>')+
        block('shares','folder','用户共享',contents||('<div class="tree-empty">'+(state.busy?'正在读取共享…':state.failed?'共享列表未能读取':'暂无已核实的共享')+'</div>'));
    el.tree.scrollTop=keep;
    $('#treefoot').innerHTML=`${ic('server')}<span class="ellipsis">${context?.started?'阵列已启动':'阵列状态待核对'}</span><span class="grow"></span>${ib('refresh','refresh','刷新目录')}`;
}
function drawNav() {
    const trail=parts(state.dir).map(p=>`<button data-act="go:${keyOf(p)}" data-crumb="${keyOf(p)}" ${dataAttrs(p)} title="${esc(p)}">${esc(folderLabel(p))}</button>`).join(ic('right'));
    const pin=state.favorites.has(state.dir);
    el.nav.innerHTML=`<div class="nav-arrows">${ib('back','left','后退','',state.at<=0)}${ib('forward','right','前进','',state.at>=state.history.length-1)}${ib('up','back','上一级','',!parentOf(state.dir))}${ib('refresh','refresh','刷新当前目录')}</div>
      <div id="address"><div class="crumbs" title="点空白处输入路径 · 右键查看完整路径">${trail}</div>${ib('addr','edit','输入路径','hide-small')}${knownSharePath(state.dir)?ib('pin:'+keyOf(state.dir),'star',pin?'取消收藏':'收藏此目录','pin '+(pin?'active':'')):''}</div>
      <div id="searchbar"><span class="searchglass">${ic('search')}</span><input aria-label="搜索文件名" autocomplete="off" id="search" maxlength="160" type="text" placeholder="搜索当前文件夹" value="${esc(state.filters.q)}">
      <button class="icon" id="clearsearch" title="清除搜索" aria-label="清除搜索" data-act="clear" ${!filtered()?'hidden':''}>${ic('close')}</button>${ib('advanced','down','高级搜索',filtered()?'on':'')}</div>`;
    $('.crumbs').scrollLeft=$('.crumbs').scrollWidth;
}
function addressEdit() {
    $('#address').innerHTML=`<input id="pathbox" aria-label="输入绝对路径" autocomplete="off" spellcheck="false" value="${esc(state.dir)}">${ib('path-apply','right','打开路径')}${ib('path-cancel','close','放弃输入')}`;
    $('#pathbox').select();
}
function drawControls() {
    const locked=!dataReady() || !group(state.dir);
    el.toolbar.innerHTML=`${btn('new','新增','',locked)}${btn('upload','上传','',locked)}
      ${dropBtn('actions','操作')}${dropBtn('tools','工具')}
      <button class="action file-settings" data-act="prefs" aria-label="文件浏览器设置" title="文件浏览器设置">${ic('settings')}设置</button><div class="grow"></div>
      ${state.clip?ib('paste','paste','粘贴到此目录','on mobile-optional',locked):''}
      <div class="segment">${ib('list','list','列表视图',!state.pref.grid?'on':'')}${ib('grid','grid','图标视图',state.pref.grid?'on':'')}</div>
      ${ib('switchview',state.pref.grid?'list':'grid','切换视图','mobile-only mobile-view')}
      <span class="vline"></span>${ib('sort','sort','排序和筛选')}${ib('info','panel','详细信息',state.pref.info?'on':'')}`;
}
function drawNotice() {
    if($('#clearsearch'))$('#clearsearch').hidden=!filtered();
    el.line.hidden=!(state.message||filtered()||state.busy);
    el.line.classList.toggle('problem',state.failed);
    if(el.line.hidden)return;
    const f=state.filters;
    const filters=['当前目录',f.q&&'“'+f.q+'”',f.ext&&'扩展名 '+f.ext,f.type&&kinds[f.type],f.date&&'自 '+f.date,f.size&&'≥ '+f.size+' MB'].filter(Boolean);
    if(state.busy) {
        el.line.innerHTML=ic('refresh')+'<span class="grow ellipsis">正在核对并读取目录…</span>'+btn('cancel-read','取消');
    } else if(state.message) {
        el.line.innerHTML=ic(state.failed?'alert':'info')+`<span role="status" class="grow ellipsis" title="${esc(state.message)}">${esc(state.message)}</span>`+
            (state.failed?btn('refresh','重读'):ib('dismiss-msg','close','关闭通知'));
    } else {
        el.line.innerHTML=ic('filter')+'<span class="grow ellipsis">'+esc(filters.join(' · '))+'</span><span>'+state.visible.length+' 项</span>'+ib('clear','close','清除筛选');
    }
}
function locationBadge(row) {
    if(!row.locations.length)return row.uncertain?'未核实':'—';
    const [d,...others]=row.locations;
    return `<button data-act="loc:${row.id}" title="${esc('查看位置：'+row.locations.map(x=>x.name).join(', '))}">
      ${ic(row.locked?'lock':d.state==='open'?'unlock':'disk')}<span class="ellipsis">${esc(d.name)}</span>${others.length?`<span class="more">+${others.length}</span>`:''}</button>`;
}
function drawList() {
    const rows=pageRows(), visible=new Set(rows.map(r=>r.path));
    for(const p of state.selected)if(!visible.has(p))state.selected.delete(p);
    if(!visible.has(state.anchor))state.anchor=null;
    if(!visible.has(state.focus))state.focus=null;
    const heads=[['name','名称'],['size','大小'],['kind','类型'],['ts',state.pref.age?'距上次修改':'修改日期'],['dev','位置'],['owner','所有者'],['perm','权限']];
    const hd=`<div class="line thead"><div class="check"><input type="checkbox" id="all" aria-label="全选本页可见项目" ${rows.length?'':'disabled'}></div>${heads.map(([key,n])=>`<button class="${key===state.order?'sorted':''}" data-act="sort:${key}" data-key="${key==='ts'?'time':key}" title="按${n}排序">${n}${key===state.order?ic(state.sign===1?'up':'down'):''}</button>`).join('')}<span></span></div>`;
    el.files.classList.toggle('grid',state.pref.grid);
    el.files.setAttribute('aria-busy',String(state.busy));
    const cut=new Set(state.clip?.kind==='move'?state.clip.rows.map(r=>r.path):[]);
    const content=rows.map(r=>`<div class="line drow ${state.selected.has(r.path)?'sel':''} ${r.path===state.focus?'current':''} ${r.locations.length>1&&!r.dir?'warn':''} ${cut.has(r.path)?'cut':''}"
      role="option" aria-selected="${state.selected.has(r.path)}" aria-label="${esc(r.name)}" data-id="${r.id}" ${r.dir&&navigable(r)?dataAttrs(r.path):''} draggable="${movable([r])}">
      <div class="check"><input type="checkbox" aria-label="选择 ${esc(r.name)}" ${checked(state.selected.has(r.path))} tabindex="-1"></div>
      <div class="name" title="${esc(r.path)}">${fileArt(r)}<span class="file-label"><span class="ellipsis">${esc(visibleName(r.name))}</span></span>
      ${r.link!==null||r.broken?'<span class="badge-link '+(r.broken?'broken':'')+'">'+ic(r.broken?'alert':'link')+'</span>':''}${r.exclusive?'<span class="small">独占</span>':''}${r.locked?ic('lock'):''}</div>
      <div class="num" title="${r.dir?'':r.size+' bytes'}">${r.dir?'—':formatSize(r.size)}</div><div class="kind">${esc(kind(r))}</div>
      <div class="time" title="${esc(r.modified)}">${esc(state.pref.age?r.age:r.modified)}</div>
      <div class="dev">${locationBadge(r)}</div><div class="owner">${esc(r.owner)}</div><div class="perm">${esc(r.perm)}</div>
      <div class="opt">${ib('rowmenu:'+r.id,'more','更多操作：'+r.name)}</div></div>`).join('');
    let empty='';
    if (!rows.length) {
        const label=state.busy?'正在读取目录…':state.failed?'当前目录尚未核实':filtered()?'找不到匹配项':state.dir===USER_ROOT?'暂无已核实的共享':'未列出项目';
        empty=`<div class="empty state-card">${fileArt({t:'folder'})}<h3>${label}</h3>${state.failed?'<p>'+esc(state.message)+'</p>'+nativeLink(state.dir):!state.busy&&filtered()?btn('clear','清除筛选'):''}</div>`;
    }
    el.files.innerHTML='<div class="rows" role="listbox" aria-multiselectable="true" aria-label="当前目录">'+hd+content+'</div>'+empty;
    updateSelection();drawNotice();
}
function drawStatus() {
    const a=state.visible,b=selected(),dirs=a.filter(isDir).length;
    const msg=b.length?'已选择 '+b.length+' 项 · '+formatSize(sum(b)):'共 '+a.length+' 项 · '+dirs+' 个文件夹，'+(a.length-dirs)+' 个文件';
    const pages=Math.ceil(a.length/LIMIT.page);
    el.status.innerHTML=`<span class="ellipsis" title="${esc(msg)}">${esc(msg)}</span><span class="grow"></span>
      ${pages>1?`<div class="paging">${ib('prev','left','上一页','',state.page===0)}<span>${state.page+1}/${pages}</span>${ib('next','right','下一页','',state.page>=pages-1)}</div>`:''}
      ${state.clip?`<button class="clip" data-act="paste" title="粘贴到当前目录">${ic('paste')}<span class="ellipsis">待${state.clip.kind==='move'?'移动':'复制'} ${state.clip.rows.length} 项</span></button>${ib('clip-clear','close','清空剪贴板')}`:''}
      <span class="hide-small">文件合计 ${formatSize(sum(a))}</span><span class="vline"></span>
      ${ib('age','clock',state.pref.age?'显示具体时间':'显示相对时间',state.pref.age?'on':'')}${ib('refresh','refresh','刷新列表')}`;
}
function describe(r) {
    return desc([['路径',r.path,'mono'],['类型',kind(r)],['大小',r.dir?'未计算':formatSize(r.size)+' · '+r.size+' 字节'],
        ['修改日期',r.modified],['所有者',r.owner],['权限',r.perm,'mono'],
        ['位置',r.locations.map(x=>x.name).join('、')||'未提供'],
        ...(r.link!==null?[['链接目标','File Station 不进入符号链接']]:[]),
        ...(r.exclusive?[['访问方式','独占共享，保留 /mnt/user 路径']]:[]),
        ...(r.locked?[['状态','包含锁定位置']]:[])]);
}
function drawInfo() {
    el.info.hidden=!state.pref.info;
    if(el.info.hidden)return;
    const a=selected(),n=a[0],one=a.length===1;
    el.info.innerHTML=`<div class="heading"><b>详细信息</b>${ib('info','close','关闭详细信息')}</div>
      <div class="feature">${fileArt(one?n:{t:'folder'})}</div>
      <h3>${esc(one?n.name:a.length?a.length+' 个项目':folderLabel(state.dir))}</h3>
      ${one?describe(n):a.length?desc([['文件夹',a.filter(isDir).length],['文件',a.filter(x=>!x.dir).length],['已选文件合计',formatSize(sum(a))]]):desc([['当前目录',state.dir,'mono'],['已列出',state.rows.length+' 项']])}
      <div class="folder-actions">${a.length?btn('calc','计算大小','',!dataReady()):btn('path','查看路径')}${one&&n.locations.length?btn('loc:'+n.id,'查看位置'):''}</div>`;
}
function updateSelection() {
    for(const row of $$('.drow')) {
        const n=rowById(row.dataset.id),has=state.selected.has(n.path);
        row.classList.toggle('sel',has);row.classList.toggle('current',n.path===state.focus);
        row.setAttribute('aria-selected',String(has));row.querySelector('input').checked=has;
    }
    const all=$('#all');if(all){all.checked=state.selected.size>0 && state.selected.size===pageRows().length;all.indeterminate=state.selected.size>0&&!all.checked;}
    drawInfo();drawStatus();
}
function draw() {
    frame.classList.toggle('compact',state.pref.compact);
    refilter();drawHeader();drawTree();drawNav();drawControls();drawList();
}
