// The production adapter can only read. No file/queue mutations are implemented here.
const CONTROL = '/webGui/include/Control.php';
const BROWSE = '/webGui/include/Browse.php';
const SCOPE = '/plugins/unraid-file-station/__ASSETS__/scope.php';
const activeRequests = new Set();
const viaNative = '请在原生文件管理器中核对。';
const defaultNative = '/Tools/Browse?dir=%2Fmnt%2Fuser';
const staleMsg = '文件、权限或位置已变化。请刷新并重新选择。';
const parseMsg = '目录响应与 Unraid 7.4.1 不符。未将异常当成空目录。';
const shape = ok => insist(ok,'format',parseMsg);
function checkSession() {
    insist(compatible,'release','此测试版只支持 Unraid 7.4.1，请使用原生文件管理器。');
    insist(typeof window.csrf_token==='string' && !!window.csrf_token.trim(),
        'session','未识别当前 WebGUI 会话，请重新登录后刷新。');
}
async function request(url, {body, limit=1024*1024, timeout=30000, signal, binary=false, head=false}={}) {
    checkSession();
    const target = new URL(url, ORIGIN);
    insist(target.origin===ORIGIN && (!body || [CONTROL,SCOPE].includes(target.pathname)), 'origin','只允许访问当前服务器。');
    const ctl = new AbortController();
    activeRequests.add(ctl);
    const cancel = () => ctl.abort();
    const alarm = setTimeout(cancel,timeout);
    if (signal?.aborted) ctl.abort();
    signal?.addEventListener('abort',cancel,{once:true});
    try {
        const response=await fetch(target.href, {
            credentials:'same-origin', mode:'same-origin', cache:'no-store', redirect:'error',
            referrerPolicy:'no-referrer', signal:ctl.signal, method:body?'POST':head?'HEAD':'GET', body
        });
        insist(response.status!==401 && response.status!==403, 'session','会话已失效或权限不足。请重新登录后刷新。');
        insist(response.ok && response.status===200 && !response.redirected, 'http','原生请求未成功，HTTP '+response.status+'。'+viaNative);
        if(head)return response.headers;
        const length=Number(response.headers.get('content-length')||0);
        const tooBig='响应超出本页安全上限。'+viaNative;
        insist(length<=limit,'limit',tooBig);
        const chunks=[];
        let count=0;
        if (response.body) {
            const reader=response.body.getReader();
            while (true) {
                const {done,value}=await reader.read();
                if (done) break;
                count+=value.length;
                if (count>limit) {ctl.abort(); throw new Guard('limit',tooBig);}
                chunks.push(value);
            }
        } else {
            const bytes=await response.arrayBuffer();
            insist(bytes.byteLength<=limit,'limit',tooBig);
            chunks.push(bytes);
        }
        const blob=new Blob(chunks,{type:response.headers.get('content-type')||''});
        if (binary) return blob;
        const text=await blob.text();
        if (/^\s*<(?:!doctype\s+html|html\b|head\b|body\b|form\b)/i.test(text)) {
            throw new Guard('session','返回了登录页或完整网页。请重新登录、确认版本后刷新。');
        }
        return text;
    } catch(e) {
        if(e instanceof Guard) throw e;
        if(signal?.aborted) throw new Guard('cancelled','已取消读取。');
        throw new Guard(ctl.signal.aborted?'timeout':'network',
            ctl.signal.aborted?'读取超时。没有自动重试。':'无法读取数据。请检查连接和登录状态，手动刷新。');
    } finally {
        clearTimeout(alarm);signal?.removeEventListener('abort',cancel);activeRequests.delete(ctl);
    }
}
async function scope(op,fields={},signal) {
    checkSession();
    const body=new URLSearchParams({...fields,op,csrf_token:window.csrf_token});
    const text=await request(SCOPE,{body,signal,limit:op==='shares'?6291456:1024});
    let result;
    try{result=JSON.parse(text);}catch{throw new Guard('scope','无法确认用户共享的范围，未继续读取。');}
    insist(result?.ok===true,'scope',result?.reason==='offline'?
        '用户共享尚不可用。请确认阵列已启动、用户共享已启用，再刷新。':
        result?.reason==='catalog'?'无法核实用户共享清单。这不表示没有共享。请核对原生用户共享页。':
        '路径不是已核实的用户共享，或含符号链接、额外挂载或已失效。未继续读取。');
    passed('scope');
    return result;
}
async function verifyScope(items,signal) {
    for(const [p] of items)parts(p);
    return scope('verify',{items:JSON.stringify(items)},signal);
}
function shareRows(items) {
    shape(Array.isArray(items) && items.length<=LIMIT.rows);
    const found=new Map(), rows=[];
    for(const record of items) {
        shape(Array.isArray(record) && record.length===4);
        const [name,exclusive,ts,mode]=record;
        shape(typeof name==='string' && !name.includes('/') && pathReadable(USER_ROOT+'/'+name) &&
            typeof exclusive==='boolean' && Number.isSafeInteger(ts) && /^[0-7]{1,4}$/.test(mode) && !found.has(name));
        found.set(name,{exclusive,available:true});
        const n=parseInt(mode,8);
        const perm='d'+[8,5,2].map((b,i)=>{
            const s=[2048,1024,512][i],x=(n&(1<<(b-2)))!==0;
            return (n&(1<<b)?'r':'-')+(n&(1<<(b-1))?'w':'-')+(n&s?(i===2?(x?'t':'T'):(x?'s':'S')):(x?'x':'-'));
        }).join('');
        const date=new Date(ts*1000);
        rows.push({id:rows.length,path:USER_ROOT+'/'+name,name,dir:true,owner:'—',perm,size:0,ts,
            modified:date.toLocaleString(),age:date.toLocaleDateString(),t:'folder',locations:[],
            uncertain:false,locked:false,exclusive,link:null,broken:false,odd:false,shareRoot:true});
    }
    shares.clear();
    for(const [key,value] of found)shares.set(key,value);
    return rows;
}
function control(mode, params={}, options={}) {
    checkSession();
    insist(['read','jobs','edit','calc'].includes(mode), 'mode','不支持该操作。');
    const body=new URLSearchParams({...params, mode, csrf_token:window.csrf_token});
    return request(CONTROL,{...options,body});
}
// Parse a disconnected template only. Never adopt upstream markup, scripts or handlers.
function inert(text) {
    const t=document.createElement('template');
    t.innerHTML=text;
    return t.content;
}
function parseLocation(cell, path, directory) {
    const prefix = directory ? 'deviceFolderContextMenu' : 'deviceFileContextMenu';
    const locations=[], seen=new Set();
    let uncertain=false;
    for (const box of cell.querySelectorAll('.dfm_device')) {
        const action=box.querySelector('.hand')?.getAttribute('onclick')||'';
        // Extract only the JSON string and decimal position from the native location.
        const m=action.match(/^([A-Za-z]+)\(("(?:\\.|[^"\\])*"),(\d+)\)$/);
        if (!m || m[1]!==prefix || Number(m[3])!==locations.length) {uncertain=true;continue;}
        let physical;
        try{physical=JSON.parse(m[2]);}catch{uncertain=true;continue;}
        if(!pathForm(physical)) {uncertain=true;continue;}
        const name=physical.split('/')[2];
        if (!devices.has(name) || physical!=='/mnt/'+name+path.slice(USER_ROOT.length)) {uncertain=true;continue;}
        if (seen.has(physical)) {uncertain=true;continue;}
        seen.add(physical);
        const icon=box.querySelector('i.lock')?.classList;
        const state=icon?.contains('fa-lock')?'locked':icon?.contains('fa-unlock-alt')?
             (icon.contains('green-text')?'open':icon.contains('grey-text')?'plain':'unknown'):'unknown';
        const label=box.querySelector('a.info span')?.textContent||'';
        if (state==='unknown' || devices.get(name)?.status!=='Mounted') uncertain=true;
        locations.push({path:physical,name,state,label});
    }
    if (locations.length===0) uncertain=true;
    return {locations,uncertain};
}
function parseRow(tr, parent, id) {
    const cells=tr.cells;
    shape(cells.length===9);
    const attr=cells[8].querySelector('i[id^=row_][data][type]');
    const type=attr?.getAttribute('type');
    const path=attr?.getAttribute('data');
    shape((type==='f'||type==='d') && typeof path==='string' && fsParent(path)===parent && !!nameOf(path));
    const rowId=attr.id.slice(4);
    shape(/^[1-9]\d*$/.test(rowId) && cells[3].id==='owner_'+rowId && cells[4].id==='perm_'+rowId);
    const dir=type==='d', name=nameOf(path);
    const link=cells[2].querySelector('a.info span')?.textContent??null;
    const broken=!!cells[1].querySelector('.fa-chain-broken');
    const perm=cells[4].textContent;
    const owner=cells[3].textContent;
    shape(/^[?dlbcps-][rwxstST-]{9}$/.test(perm));
    const odd=dir ? perm[0]!=='d' : perm[0]!=='-';
    const rawSize=cells[5].getAttribute('data'), time=cells[6].getAttribute('data');
    const size=Number(rawSize),ts=Number(time);
    shape(/^\d+$/.test(rawSize) && /^-?\d+$/.test(time) && Number.isFinite(size) && Number.isSafeInteger(ts));
    const modified=cells[6].querySelector('.my_time')?.textContent;
    const age=cells[6].querySelector('.my_age')?.textContent;
    shape(typeof modified==='string' && typeof age==='string' && cells[7].classList.contains('loc'));
    const {locations,uncertain}=parseLocation(cells[7],path,dir);
    const locked=locations.some(x=>x.state==='locked'||!readableMount(x.path));
    const exclusive=false;
    const t=dir?'folder':typeFrom(name);
    return {id,path,name,dir,owner,perm,size,ts,modified,age,t,locations,uncertain,locked,exclusive,link,
        broken,odd,rowId};
}
function parseTable(table,p,{native=false}={}) {
    shape(table && table.tFoot?.rows.length===1);
    const parents=Array.from(table.tBodies).filter(x=>x.classList.contains('tablesorter-infoOnly'));
    shape(parents.length===1);
    if (parents.length) {
        const href=parents[0].querySelector('a')?.getAttribute('href');
        shape(href && href.startsWith('/Tools/Browse?dir='));
        const u=new URL(href,ORIGIN);
        shape(u.origin===ORIGIN && u.pathname==='/Tools/Browse' && u.searchParams.get('dir')===fsParent(p));
    }
    const rows=[], seen=new Set();
    for(const body of table.tBodies) {
        if (parents.includes(body)) continue;
        for(const tr of body.rows) {
            const row=parseRow(tr,p,rows.length);
            shape(!seen.has(row.path));
            seen.add(row.path);
            if(native) shape(tr.querySelector('#check_'+row.rowId));
            rows.push(row);
            insist(rows.length<=LIMIT.rows,'limit','此目录项目太多，请使用原生文件管理器。');
        }
    }
    const total=table.tFoot.textContent.trim().match(/^(\d+)\s/);
    shape(!!total && Number(total[1])===rows.length);
    return rows.filter(row=>pathReadable(row.path) && depthOK(row.path));
}
async function list(p,signal) {
    parts(p);checkSession();
    if(p===USER_ROOT) {
        const rows=shareRows((await scope('shares',{},signal)).rows);
        passed('directory');
        return rows;
    }
    await verifyScope([[p,'dir']],signal);
    // Stock loadList() uses one encodeURIComponent inside form-url encoding.
    const params=new URLSearchParams({dir:encodeURIComponent(p),path:'Tools/Browse'});
    const text=await request(BROWSE+'?'+params,{limit:LIMIT.listing,signal,timeout:45000});
    insist(/^\s*<(?:tbody|tfoot)\b/i.test(text) && /<\/tfoot>\s*$/i.test(text),
        'directory','路径不存在、无权访问或响应不完整。'+viaNative);
    const doc=inert('<table>'+text+'</table>');
    shape(doc.childElementCount===1 && doc.firstElementChild.tagName==='TABLE');
    const rows=parseTable(doc.firstElementChild,p);
    passed('directory');
    return rows;
}
function navigable(row) {
    return isDir(row) && !row.broken && !row.locked && !row.odd && row.link===null &&
        pathReadable(row.path) && depthOK(row.path);
}
async function walk(path,{fresh=false,signal,local=new Map(),strict=false}={}) {
    const chain=parts(path);
    const pending=[];
    let row=null,rows;
    for (const [index,dir] of chain.entries()) {
        if(index>0) {
            row=rows.find(r=>r.path===dir);
            insist(row && navigable(row),'trail','目录不存在、链接不可核实或位置已锁定。'+viaNative);
            if (strict) {
                insist(row.link===null && !row.exclusive && !row.uncertain && !row.locked,
                    'ambiguous','此路径包含未确认的位置、链接或独占共享。'+viaNative);
            }
        }
        const last=index===chain.length-1;
        rows=local.get(dir) || (!last && !fresh ? state.dirs.get(dir) : null);
        if (!rows) {
            rows=await list(dir,signal);
            local.set(dir,rows);
            pending.push([dir,rows.filter(isDir)]);
        }
    }
    return {row,rows,pending};
}
async function recheck(rows,{strict=false,local=new Map(),signal}={}) {
    insist(rows.length>0 && rows.length<=LIMIT.batch,'batch','一次最多核对 '+LIMIT.batch+' 项。');
    const parent=parentOf(rows[0].path);
    const live=await walk(parent,{fresh:true,strict,signal,local});
    for (const before of rows) {
        const found=live.rows.find(r=>r.path===before.path);
        insist(found && signature(before)===signature(found),'stale',staleMsg);
        if(strict) insist(!unsafe(found),'ambiguous','有项目的设备位置或链接无法安全确认。'+viaNative);
    }
    await verifyScope(rows.map(r=>[r.path,r.dir?'dir':'file']),signal);
    return live;
}
function parseJSON(text) {
    try{return JSON.parse(text);}catch{throw new Guard('tasks','任务响应未知，请在原生页面核对。');}
}
async function snapshot(signal) {
    const [running,waiting]=await Promise.all([control('read',{}, {signal}),control('jobs',{}, {signal})]);
    const active=running===''?null:parseJSON(running),queue=parseJSON(waiting);
    const valid=x=>x && typeof x.source==='string' && typeof x.target==='string';
    insist((running==='' || (valid(active) && Number.isInteger(active.action) && typeof active.title==='string')) &&
        Array.isArray(queue) && queue.every(x=>valid(x) && typeof x.task==='string' && typeof x.more==='string'),
        'tasks','无法确认原生队列。请在原生文件管理器中查看。');
    passed('tasks');
    return {active,queue,at:new Date()};
}
async function idleCheck(signal) {
    const result=await snapshot(signal);
    insist(!result.active && !result.queue.length,'busy','原生文件任务正在运行或已有排队项。请先在原生页面核对。');
}
async function calculate(rows,signal) {
    await recheck(rows,{signal});
    insist(rows.every(r=>!unsafe(r) && parentOf(r.path)!==USER_ROOT),
        'ambiguous','不对整个共享、链接或位置不明确的项目进行计算。');
    await verifyScope(rows.map(r=>[r.path,r.dir?'tree':'file']),signal);
    const result=await control('calc',{source:encodeURIComponent(rows.map(r=>r.path).join('\n'))},
        {timeout:90000,signal});
    const node=inert(result);
    insist(node.childElementCount===1 && node.firstElementChild.tagName==='DIV' &&
        node.querySelectorAll('br').length>=4 && !node.querySelector('*:not(div,br)'),
        'calc','原生计算没有返回可识别的结果。');
    node.querySelectorAll('br').forEach(b=>b.replaceWith('\n'));
    passed('calc');
    return node.textContent;
}
function checkFile(row) {
    insist(!row.dir && !row.odd && !row.uncertain && !row.locked && !row.broken && row.link===null &&
        transferable(row.path) && depthOK(row.path) && row.locations.length===1,
        'file','此项是链接、受保护文件或有多个位置。'+viaNative);
}
function staticRoute(path) {
    // Only ordinary static paths. Some URL patterns are reserved by WebGUI.
    return !/(?:\/\.|\.php|\/(?:webterminal|logterminal|wsproxy|nchan_stub_status|pub)\/|\/plugins\/dynamix\.vm\.manager\/novnc\/)/i.test(path);
}
function fileURL(row) {
    checkFile(row);
    insist(staticRoute(row.path),'reserved','此路径可能由 WebGUI 特殊处理，不通过文件 URL 打开。请使用原生页面核对。');
    const url=new URL(row.path.split('/').map(encodeURIComponent).join('/'),ORIGIN);
    insist(url.origin===ORIGIN && decodeURIComponent(url.pathname)===row.path,'file','文件路径不明确。');
    return url.href;
}
async function preview(row,signal) {
    checkFile(row);
    await recheck([row],{signal});
    if(row.t==='text' || row.t==='cfg') {
        const limit=1024*1024;
        insist(row.size<=limit,'large','文本预览上限为 1 MiB。请下载后查看。');
        const blob=await control('edit',{file:encodeURIComponent(row.path)},{binary:true,signal,limit});
        insist(blob.size===row.size,'stale',staleMsg);
        let text;
        try{text=new TextDecoder('utf-8',{fatal:true}).decode(await blob.arrayBuffer());}
        catch{throw new Guard('encoding','文件不是 UTF-8 文本，请下载后查看。');}
        insist(!text.includes('\0'),'encoding','这不是纯文本文件。');
        passed('text');
        return {text};
    }
    insist(row.t==='image' && row.size<=12*1024*1024,'large','图片预览上限为 12 MiB。');
    const blob=await request(fileURL(row),{binary:true,signal,limit:12*1024*1024});
    insist(blob.size===row.size && /^image\/(png|jpeg|gif|webp|bmp|avif)(?:;|$)/i.test(blob.type),
        'image','图片内容或格式与目录信息不符，请下载后查看。');
    passed('image');
    return {blob};
}
