// A one-shot hand-off to a fresh, same-origin stock Browse tab. It can select
// freshly matched rows or prepare a dialog. It never starts a job, queues a job,
// confirms a dialog, removes a source, edits native code or changes native styles.
const prepActions = new Map([['new',0],['rename',2],['copy',3],['move',4],['owner',11],['perm',12],['search',15]]);
const selectOnly = new Set(['delete','editor','upload','viewer']);
const writing = kind => !['search','viewer'].includes(kind);
function checkPlan(plan) {
    const {kind,rows,dir,target}=plan;
    insist(prepActions.has(kind)||selectOnly.has(kind),'plan','未识别的原生操作。');
    insist(!state.failed && !state.busy && transferable(dir) && depthOK(dir) && dir!==USER_ROOT,'context','请先重新读取当前目录。');
    insist(rows.length<=LIMIT.handoff,'batch','一次最多核对 '+LIMIT.handoff+' 项，以确保原生确认窗口可显示全部来源。');
    insist(rows.every(r=>parentOf(r.path)===dir && !unsafe(r)),
        'identity','来源不在同一目录，或存在链接、锁定及位置不明确的项目。');
    if (writing(kind)) {
        insist(state.access && !!group(dir),'disabled','只允许在已确认的普通用户共享准备操作。');
    }
    if (['new','upload'].includes(kind)) insist(!rows.length,'scope','不能夹带文件选区。');
    else if(kind!=='search') insist(rows.length>0,'scope','请先选择文件。');
    if (['rename','editor','viewer'].includes(kind)) insist(rows.length===1,'scope','只能操作一项。');
    if (kind==='search') insist(rows.every(isDir),'scope','递归搜索只能指定目录。');
    if (kind==='copy'||kind==='move') transferTarget(rows,target);
    if (kind==='rename'||kind==='new') validName(target);
    if (kind==='owner') insist(allowedOwners.has(target),'owner','请选择原生界面已有的用户。');
    if (kind==='perm') insist(Array.isArray(target) && target.length===3 && target.every(
        v=>v && Object.hasOwn(permissionLevels,v)), 'permission','请分别指定所有者、用户组和其他人的权限。');
}
async function inspectPlan(plan,signal) {
    checkPlan(plan);
    const {kind,dir,target,rows}=plan;
    const strict=writing(kind);
    const local=new Map();
    const live=rows.length ? await recheck(rows,{strict,local,signal})
        : await walk(dir,{fresh:true,strict,local,signal});
    if (['new','rename'].includes(kind)) {
        insist(!live.rows.some(r=>compareName(r.name)===compareName(target)),'conflict','同名项目已存在，未打开写入对话框。');
    }
    if (kind==='copy'||kind==='move') {
        const to=await walk(target,{strict:true,fresh:true,local,signal});
        const names=new Set(to.rows.map(r=>compareName(r.name)));
        const conflicts=rows.filter(r=>names.has(compareName(r.name)));
        insist(!conflicts.length,'conflict','有 '+conflicts.length+' 个同名项目，已停止。请换目录或在原生页面单独核对。');
    }
    if(['search','copy','move','owner','perm','delete'].includes(kind)) {
        await verifyScope((rows.length?rows:[{path:dir,dir:true}]).map(r=>[r.path,r.dir?'tree':'file']),signal);
    }
    await idleCheck(signal);
    passed('checks');
}
function liveNative(win, url) {
    try {
        return !win.closed && win.location.origin===ORIGIN && win.location.href===url;
    } catch { return false; }
}
function waitForNative(win,url,dir,signal,interrupted) {
    return new Promise((resolve,reject)=>{
        const started=Date.now();
        let observed=null;
        const stop=()=>{clearInterval(timer);signal.removeEventListener('abort',abort);};
        const abort=()=>{stop();reject(new Guard('abort','已停止接力，未提交操作。'));};
        signal.addEventListener('abort',abort,{once:true});
        const timer=setInterval(()=>{
            try {
                insist(!win.closed,'closed','原生标签页已关闭。');
                insist(Date.now()-started<30000,'timeout','原生页面未能及时就绪，请手动核对。');
                if(win.location.href==='about:blank')return;
                insist(liveNative(win,url),'native-page','原生页面地址已变更，请重新登录或在原生页面核对。');
                const doc=win.document;
                if (!observed) {
                    observed=doc;
                    for(const type of ['pointerdown','keydown']) {
                        doc.addEventListener(type,interrupted,{once:true,capture:true,signal});
                    }
                }
                insist(observed===doc,'native-page','原生页面已刷新，已停止接力。');
                if(doc.readyState!=='complete')return;
                insist(win.csrf_token===window.csrf_token && win.dir===dir && typeof win.selectOne==='function' &&
                    typeof win.doActions==='function' && doc.querySelector('#dfm_dialogWindow'),
                    'native-format','未找到受支持的原生文件管理器，未执行操作。');
                const table=doc.querySelector('table.indexer');
                if(!table?.tFoot)return;
                stop();
                resolve({doc,table});
            } catch(e) { stop();reject(e); }
        },100);
    });
}
function prepareNative(win,url,plan,doc,table) {
    const {dir,rows,kind,target}=plan;
    const exact=()=>liveNative(win,url)&&win.document===doc&&win.csrf_token===window.csrf_token&&win.dir===dir&&table.isConnected;
    const busy=()=>!doc.querySelector('#buttons .dfm_control.basic:enabled')||
        !!doc.querySelector('.ui-dfm .ui-dialog-buttonset');
    const checks=()=>Array.from(doc.querySelectorAll('i[id^="check_"].fa-check-square-o'));
    insist(exact() && !busy() && !checks().length,
        'native-busy','原生页面已有选择、任务或其他操作。未更改它。');
    const actual=parseTable(table,dir,{native:true});
    const wanted=rows.map(r=>{
        const found=actual.find(f=>f.path===r.path);
        insist(found && signature(found)===signature(r),'stale',staleMsg);
        return 'check_'+found.rowId;
    });
    insist(new Set(wanted).size===rows.length,'selection','不能唯一匹配选区。');
    for(const id of wanted) {
        insist(table.querySelector('#'+id+'.fa-square-o'),'selection','选区已改变，接力停止。');
        win.selectOne(id);
    }
    insist(exact() && !busy() && checks().length===wanted.length &&
        checks().every(i=>wanted.includes(i.id)), 'selection','原生选区未能完整匹配，未打开操作窗口。');
    if(selectOnly.has(kind)) {
        const item=wanted.length?doc.getElementById(wanted[0]):doc.getElementById('dfm_uploadButton');
        item?.scrollIntoView({block:'center'});
        return;
    }
    const action=prepActions.get(kind);
    const button=Array.from(doc.querySelectorAll('#buttons input.dfm_control:enabled'))
        .find(b=>b.getAttribute('onclick')==='doActions('+action+',this.value)');
    insist(button && exact(),'native-control','原生功能不可用。未填写操作。');
    const fields=kind==='owner'?[['dfm_target',target]]:
        kind==='perm'?permissionParts.map(([key,id],i)=>['dfm_'+id,key+target[i]]):[];
    const validOption=(panel,id,value)=>{
        const select=panel?.querySelector('select#'+id);
        return select && !select.disabled && [...select.options].some(o=>!o.disabled && o.value===value);
    };
    const template=doc.querySelector(kind==='owner'?'#dfm_templateChangeOwner':'#dfm_templateChangePermission');
    insist(fields.every(([id,value])=>validOption(template,id,value)),
        'native-control','原生账户或权限选项已变化。请重新打开 File Station 核对。');
    // These operation codes only open stock forms in 7.4.1; the final decision
    // always belongs to the user. Never dispatch click, Enter, Start or Queue.
    win.doActions(action,button.value);
    const dialog=doc.querySelector('#dfm_dialogWindow');
    if(kind!=='new') {
        const sources=Array.from(dialog?.querySelectorAll('#dfm_source option')||[],o=>o.textContent);
        const expected=kind==='rename'?[rows[0].name]:(rows.length?rows.map(r=>r.path):[dir]);
        const actualSet=new Set(sources);
        insist(sources.length===expected.length && expected.every(p=>actualSet.has(p)),
            'selection','原生窗口显示的来源不同。请取消原生窗口并重新选择。');
    }
    if(fields.length) {
        insist(exact() && fields.every(([id,value])=>validOption(dialog,id,value)),
            'native-control','未识别原生权限窗口。请取消并重新核对。');
        for(const [id,value] of fields) {
            const field=dialog.querySelector('select#'+id);
            field.value=value;
            insist(field.value===value,'native-control','未能核实权限选项。请取消原生窗口。');
        }
        return;
    }
    const input=dialog?.querySelector('input#dfm_target');
    const overwrite=dialog?.querySelector('#dfm_exist');
    insist(input && !input.disabled && exact(),'native-control','无法填写原生目标，请手动核对。');
    if(kind==='copy'||kind==='move') {
        insist(overwrite && !overwrite.checked && !overwrite.value, 'overwrite','未核实原生防覆盖选项，不填写目标。');
        input.value=target+'/';
    } else input.value=target||'';
}
async function handoff(plan,signal) {
    checkPlan(plan);
    const url=nativeURL(plan.dir);
    insist(!state.handoff,'pending','已有操作在核对中。');
    const win=window.open('about:blank','_blank');
    insist(win && !win.closed,'popup','浏览器阻止了新标签页。可允许本站弹出窗口，或直接打开原生页面。');
    state.handoff=true;
    let ready=false;
    const relay=new AbortController();
    const cancel=()=>relay.abort();
    signal.addEventListener('abort',cancel,{once:true});
    try {
        win.opener=null;
        win.document.title='File Station · 核对中';
        const status=win.document.createElement('p');
        status.textContent='正在重新核对真实目录和任务状态，不会自动提交。请稍候…';
        win.document.body.appendChild(status);
        await inspectPlan(plan,signal);
        insist(!signal.aborted && !win.closed && win.location.href==='about:blank' && status.isConnected,
            'abort','接力已取消，未提交操作。');
        win.location.replace(url);
        const {doc,table}=await waitForNative(win,url,plan.dir,relay.signal,cancel);
        ready=true;
        // Re-check after navigation, not just while opening the tab.
        await inspectPlan(plan,relay.signal);
        insist(!relay.signal.aborted,'abort','原生页面已有操作，接力已取消。');
        prepareNative(win,url,plan,doc,table);
        passed('nativeDialog');
        state.handedOff=true;
    } catch(e) {
        try {
            if (!ready && !win.closed && win.location.href==='about:blank') win.close();
        } catch { /* Do not touch a tab the user navigated away from. */ }
        throw e;
    } finally {
        signal.removeEventListener('abort',cancel);
        relay.abort();
        state.handoff=false;
    }
}
