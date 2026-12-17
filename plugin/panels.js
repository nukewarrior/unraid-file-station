function settings(prompt=false) {
    dialog('文件浏览器设置',`<div class="form">${themeFields()}<hr>
        ${line('foldersFirst','文件夹排在前面',state.pref.first)}
        ${line('compact','使用紧凑行距',state.pref.compact)}
        ${line('agePref','显示相对时间',state.pref.age)}
        <hr>${line('handoffPref','允许准备文件操作（仅本页）',state.access,!compatible||!context?.started)}
        ${note('默认只读。开启后可以在这里选来源和目标，再到新标签页用 Unraid 原生对话框确认。插件不会自动开始、入队或删除文件。刷新后恢复只读。',prompt?'caution':'')}
        <span class="small">仅主题会保存在本浏览器。目录、收藏、剪贴板和其他设置仅在当前页有效。</span></div>`,
        {icon:'settings',size:'wide',ok:'应用',focus:prompt?'#handoffPref':'',submit:()=>{
            applyTheme($('input[name=file-theme]:checked').value);
            state.pref.first=$('#foldersFirst').checked;
            state.pref.compact=$('#compact').checked;state.pref.age=$('#agePref').checked;
            state.access=!!(compatible && context.started && $('#handoffPref').checked);
            if(!state.access)state.clip=null;
            dismiss();draw();
            if(prompt)toast(state.access?'已开启原生接力，请重新选择所需操作。':'保持只读浏览。');
        }});
}
// The desktop operator can collect an installation report without sharing
// the directory listing or any session-specific information.
async function selfCheck() {
    if(!modal || modal.busy)return;
    const view=modal,signal=view.ctl.signal;
    view.busy=true;
    const log=$('#self-check');
    const controls=$$('#dialog [data-act=check],#dialog [data-act=report]');
    for(const b of controls)b.disabled=true;
    log.hidden=false;
    log.textContent='核对版本、会话、当前目录和任务快照…';
    const checks={};
    const test=async (key,fn)=>{
        try {await fn();checks[key]='ok';}
        catch(e) {checks[key]=e instanceof Guard?e.code:'unknown';}
    };
    try {
        await test('session',checkSession);
        if(checks.session==='ok') {
            await test('directory',()=>walk(state.dir,{fresh:true,signal}));
            if(signal.aborted)return;
            if(checks.directory==='ok')await test('taskRead',()=>snapshot(signal));
        }
        if(signal.aborted || view!==modal)return;
        diagnostics.latest=checks;
        const result=k=>checks[k]==='ok'?'通过':checks[k]?'未通过':'未检查';
        log.textContent='版本与会话：'+result('session')+' ｜ 当前目录：'+result('directory')+
            ' ｜ 任务快照：'+result('taskRead')+'。未测试文件写入。已向浏览器请求下载。';
        exportReport();
    } finally {
        view.busy=false;
        for(const b of controls)b.disabled=false;
        if(modal===view)$('#dialog footer [data-act=dismiss]')?.focus({preventScroll:true});
    }
}
function help() {
    dialog('File Station · 帮助与诊断',`<div class="help">
      <p><b>${VERSION}</b> · 适用于 Unraid OS 7.4.1</p>
      <p>左侧单击目录，右侧双击进入。选中后用右键或行末菜单。目录按需读取，不预扫整盘。每页最多 ${LIMIT.page} 项，全选仅限当前页。</p>
      <h3>整理文件</h3>
      <p>先进入隔离的测试共享核对文件、位置和权限。需要写操作时，点「设置 → 允许准备文件操作」。拖放默认复制；开始拖动后按住 Shift 再放下可准备移动。单次最多 10 项。同名、混用共享和盘、锁定或歧义时停止。</p>
      <p>接力会打开新的原生标签页。确认路径和防覆盖后，才在原生窗口点开始。所有者和权限需要明确选择后再到原生窗口确认。删除和编辑只帮你选中，不会点原生动作。上传请在原生窗口选文件。任务面板只查看快照，不是历史记录。</p>
      <h3>快捷键</h3><div class="keyrows"><span>⌘ / Ctrl + A</span><span>选择本页</span><span>⌘ / Ctrl + C、X、V</span><span>暂存复制、剪切、粘贴</span>
      <span>Shift + 单击</span><span>连续多选</span><span>F2 / Delete</span><span>重命名 / 删除前核对</span><span>⌘ / Ctrl + F</span><span>搜索当前目录</span>
      <span>Alt + ←、→、↑</span><span>后退、前进、上一级</span></div>
      <h3>检查安装</h3><p>只读自检会重新读取当前目录及上级目录、活动任务和队列，然后下载脱敏报告。不含主机、账号、时间、路径、令牌或文件内容，不会自动发送。</p>
      ${btn('check','只读自检并下载报告','',false,'tasks')}
      <p id="self-check" role="status" hidden></p>
      </div>`,{icon:'help',size:'wide',extra:btn('report','导出脱敏诊断','',false,'download'),actions:{report:exportReport,check:selfCheck}});
}
function showPath(path) {
    dialog('完整路径',`<div class="form"><textarea class="path-field mono" readonly id="path-value">${esc(path)}</textarea>
        <span class="small">选择文字后可按 ⌘ / Ctrl + C 复制。</span></div>`,{icon:'path',focus:'#path-value'});
    $('#path-value').select();
}
function properties(rows=selected()) {
    if(!rows.length)return showPath(state.dir);
    const one=rows.length===1,r=rows[0];
    const body=one?summary(r)+describe(r):sources(rows)+desc([['选中项',rows.length+' 项'],['文件合计',formatSize(sum(rows))]]);
    dialog('属性',body+(one&&r.locations.length>1&&!r.dir?note('同名文件存在于不同设备。请先核对位置。','caution'):''),
       {icon:'info',extra:btn('calc','计算大小','',!dataReady())+(one&&r.locations.length?btn('where','查看位置'):''),
        actions:{calc:()=>sizePanel(rows),where:()=>locations(r)}});
}
function locations(row) {
    const items=row.locations;
    const actions={};
    const places=items.map((d,i)=>{
        const allowed=d.state!=='locked' && d.state!=='unknown' && !row.uncertain && pathReadable(d.path)
            && readableMount(d.path) && !row.broken && row.link===null;
        actions['locate'+i]=()=>resolvePlace(row,d);
        return `<div class="place-row">${ic(d.state==='locked'?'lock':d.state==='open'?'unlock':'disk')}
          <div><b>${esc(d.name)}</b> · <span class="small">${esc(d.label||'状态未知')}</span><code>${esc(d.path)}</code></div>
          ${btn('locate'+i,'定位到此项','',!allowed||!dataReady())}</div>`;
    }).join('');
    dialog('设备位置',`<div class="stack">${summary(row)}${places||note('原生目录未返回可核对的位置，不能推测物理路径。','caution')}
        ${note('先定位并核对具体设备上的同名项，再从列表操作。不会把单盘选择扩大到用户共享。')}</div>`,
        {icon:'disk',size:'wide',actions});
}
async function resolvePlace(row,device) {
    const view=modal;
    if(view.busy)return;
    view.busy=true;
    try {
        const signal=view.ctl.signal;
        await recheck([row],{signal});
        const physical=await walk(parentOf(device.path),{fresh:true,signal});
        const match=physical.rows.find(r=>r.path===device.path);
        insist(match && !match.uncertain && !match.odd && !match.locked && !match.broken && match.link===null && match.dir===row.dir,
            'location','没有在目标盘核实该项。已停止，没有改到父目录或其他位置。');
        if(view!==modal)return;
        passed('location');
        dismiss();
        await go(parentOf(device.path),{mark:match});
    } catch(e) {if(view===modal)modalError(e);}
    finally {view.busy=false;}
}
function sizePanel(rows) {
    if(!rows.length)return toast('请先选择要计算的项目。',true);
    dialog('计算占用空间',`<div class="stack">${sources(rows)}${note('将调用原生计算，可能需要唤醒磁盘和扫描子目录。统计值不等于单独的物理占用。关闭本窗口只能停止等待。','caution')}</div>`,
        {icon:'calc',ok:'开始计算',submit:async signal=>{
            $('#err').textContent='正在等待原生计算…';
            const result=await calculate(rows,signal);
            if(!signal.aborted)dialog('原生计算结果',`<pre class="text-preview">${esc(result)}</pre>`,{icon:'calc'});
        }});
}
function advancedSearch() {
    const f=state.filters;
    dialog('搜索与筛选',`<div class="form">
      ${field('pattern','名称（支持 * 和 ?）',f.q,'text','maxlength="160"')}
      <div class="hgroup">${field('ext','扩展名，例如 mkv, mp4',f.ext,'text','maxlength="160"')}
        ${pick('ftype','类型',{'':'全部',folder:'文件夹',text:'文本',cfg:'配置',image:'图像',pdf:'PDF',video:'视频',sound:'音频',zip:'压缩包',other:'其他'},f.type)}</div>
      <div class="hgroup">${field('from','修改日期不早于',f.date,'date')}${field('minsize','最小大小（MB）',f.size,'number','min="0" step="any"')}</div>
      ${note('以上筛选作用于当前文件夹。搜索子目录请使用原生搜索，可事先选中多个目录；只带入名称模式。')}</div>`,
        {icon:'search',ok:'筛选当前层',focus:'#pattern',extra:btn('recursive','原生递归搜索…','',!dataReady()),
         submit:()=>{
             insist($('#minsize').checkValidity(),'size','最小大小必须是非负数。');
             const filters={q:$('#pattern').value,ext:$('#ext').value,type:$('#ftype').value,date:$('#from').value,size:$('#minsize').value};
             dismiss();changeFilters(filters);
         },actions:{recursive:()=>stageDialog('search',selected().filter(isDir),$('#pattern').value)}});
}
function textActions(row, allowEditor) {
    return {
        icon:'eye',size:'extra',expand:true,extra:btn('download','下载','',!staticRoute(row.path))+(allowEditor?btn('editor','原生编辑…'):''),
        actions:{
            download:()=>download(row),
            editor:()=>{if(!state.access)settings(true);else stageDialog('editor',[row]);}
        }
    };
}
async function openRow(row) {
    if(!dataReady())return;
    if(row.dir && navigable(row))return go(row.path);
    if(row.dir || row.broken || row.link!==null || row.locked || row.odd || within(row.path,'/boot'))return properties([row]);
    if(row.uncertain || row.locations.length>1)return locations(row);
    if(row.t==='zip')return download(row);
    if(!['text','cfg','image'].includes(row.t)) {
        return dialog(row.name,summary(row)+describe(row),{
            icon:'doc',extra:btn('get','下载')+(row.t==='pdf'?btn('viewer','原生预览…'):''),
            actions:{get:()=>download(row),viewer:()=>stageDialog('viewer',[row])}});
    }
    const view=dialog(row.name,'正在核对文件并读取预览…',{icon:'eye'});
    try {
        const result=await preview(row,view.ctl.signal);
        if(view!==modal)return;
        if(result.blob) {
            const url=URL.createObjectURL(result.blob);
            dialog(row.name,`<img class="picture" alt="${esc(row.name)}" src="${esc(url)}">`,{...textActions(row,false),url});
            $('.picture').addEventListener('error',()=>modalError(new Guard('image','浏览器无法解码图片。')));
        } else {
            dialog(row.name,`<div class="label-line">只读 · UTF-8</div><pre class="text-preview">${esc(result.text)}</pre>`,
                textActions(row,!!group(parentOf(row.path)) && !unsafe(row)));
        }
    } catch(e) {
        if(view===modal)dialog(row.name,note(complaint(e),'caution')+nativeLink(parentOf(row.path)),{icon:'alert',extra:btn('get','下载'),actions:{get:()=>download(row)}});
    }
}
async function download(row) {
    const view=modal;
    try {
        insist(dataReady(),'context','请先刷新目录。');
        const url=fileURL(row);
        const signal=view?.ctl.signal;
        await recheck([row],{signal});
        const headers=await request(url,{head:true,signal});
        const length=headers.get('content-length');
        insist(length!==null && Number(length)===row.size,'download','无法确认下载长度。请刷新或从原生文件管理器下载。');
        if(modal!==view || signal?.aborted)return;
        const a=document.createElement('a');
        a.download=row.name;a.href=url;a.rel='noopener noreferrer';
        frame.appendChild(a);a.click();a.remove();
        passed('downloadRequest');
        toast('已向浏览器发起下载请求，请查看下载列表。');
    } catch(e) {if(modal===view) {if(view)modalError(e);else toast(complaint(e),true);}}
}
let taskTimer=null,taskRead=null;
function showTasks(open) {
    state.tasksOpen=open;el.tasks.hidden=!open;
    if(!open)state.taskData=null;
    drawHeader();
    clearTimeout(taskTimer);taskRead?.abort();taskRead=null;
    if(open) {
        el.tasks.innerHTML='<div class="task-note">正在读取原生任务…</div>';
        readTasks();
    }
}
async function readTasks() {
    if(!state.tasksOpen || document.hidden)return;
    clearTimeout(taskTimer);taskRead?.abort();
    const req=taskRead=new AbortController();
    let body='',footer='';
    try {
        const value=await snapshot(req.signal);
        if(req!==taskRead)return;
        state.taskData=value;
        const running=value.active;
        const entry=(name,status,source,target,detail='')=>`<div class="job"><div class="line1">
          <b class="ellipsis">${esc(name)}</b><span class="grow"></span><span class="act-status">${esc(status)}</span></div>
          <div class="content"><code>${esc(source)}</code>${detail?esc(detail):''}${target?'<code>→ '+esc(target)+'</code>':''}</div></div>`;
        body=running?entry(running.title,'活动记录',running.source.split('\r').join('\n'),running.target):'';
        body+=value.queue.map(j=>entry(j.task,'排队中',j.source,j.target,j.more)).join('');
        if(!body)body='<div class="job">当前没有读到活动或排队任务。</div>';
        footer=esc(value.at.toLocaleTimeString())+' · 快照，不代表任务结果';
    } catch(e) {
        if(req!==taskRead)return;
        state.taskData=null;
        body=note(complaint(e),'caution');
        footer='状态未知，未尝试重放任务';
    }
    if(req!==taskRead)return;
    const keep=$('#tasklist')?.scrollTop||0;
    el.tasks.innerHTML=`<header>${ic('tasks')}<h3>原生文件任务</h3><span class="grow"></span>
       ${ib('task-refresh','refresh','更新任务快照')}${ib('tasks','close','收起任务')}</header>
       <div class="task-note">${footer}</div><div id="tasklist">${body}</div>
       <footer>${nativeLink(state.dir,'在原生页管理')}<span class="small">启动、停止与进度以原生页为准</span></footer>`;
    $('#tasklist').scrollTop=keep;
    drawHeader();
    if(state.tasksOpen && state.taskData)taskTimer=setTimeout(readTasks,5000);
}
