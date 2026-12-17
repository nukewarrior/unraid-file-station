// The production adapter can only read. No file/queue mutations are implemented here.
const CONTROL = '/webGui/include/Control.php';
const BROWSE = '/webGui/include/Browse.php';
const activeRequests = new Set();
const viaNative = '请在原生文件管理器中核对。';
const defaultNative = '/Tools/Browse?dir=/mnt';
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
    insist(target.origin===ORIGIN && (!body || target.pathname===CONTROL), 'origin','只允许访问当前服务器。');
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
    const logical=/^\/mnt\/user0?\//.test(path);
    let uncertain=false;
    for (const box of cell.querySelectorAll('.dfm_device')) {
        const action=box.querySelector('.hand')?.getAttribute('onclick')||'';
        // Extract only the JSON string and decimal position from the native location.
        const m=action.match(/^([A-Za-z]+)\(("(?:\\.|[^"\\])*"),(\d+)\)$/);
        if (!m || m[1]!==prefix || Number(m[3])!==locations.length) {uncertain=true;continue;}
        let physical;
        try{physical=JSON.parse(m[2]);}catch{uncertain=true;continue;}
        if(!pathReadable(physical)) {uncertain=true;continue;}
        const name=physical.split('/')[2];
        if (logical) {
            if (!/^\/mnt\/[^/]+\//.test(physical) || !name ||
                ['user','user0','rootshare'].includes(name) ||
                '/'+physical.split('/').slice(3).join('/')!==path.slice(path.indexOf('/',5))) {
                uncertain=true;continue;
            }
        } else if (physical!==path) {uncertain=true;continue;}
        if (seen.has(physical)) {uncertain=true;continue;}
        seen.add(physical);
        const icon=box.querySelector('i.lock')?.classList;
        const state=icon?.contains('fa-lock')?'locked':icon?.contains('fa-unlock-alt')?
             (icon.contains('green-text')?'open':icon.contains('grey-text')?'plain':'unknown'):'unknown';
        const label=box.querySelector('a.info span')?.textContent||'';
        if (state==='unknown' || (logical && devices.get(name)?.status!=='Mounted')) uncertain=true;
        locations.push({path:physical,name:within(path,'/boot')?'启动盘':name,state,label});
    }
    if (locations.length===0 && parentOf(path)!=='/mnt') uncertain=true;
    return {locations,uncertain};
}
function parseRow(tr, parent, id) {
    const cells=tr.cells;
    shape(cells.length===9);
    const attr=cells[8].querySelector('i[id^=row_][data][type]');
    const type=attr?.getAttribute('type');
    const path=attr?.getAttribute('data');
    shape((type==='f'||type==='d') && typeof path==='string' && parentOf(path)===parent && !!nameOf(path));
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
    const locked=!readableMount(path) || locations.some(x=>x.state==='locked'||!readableMount(x.path));
    const exclusive=dir && parent==='/mnt/user' && !!shares.get(name)?.exclusive;
    const t=dir?(parent==='/mnt'&&!isShareRoot(path)?'disk':'folder'):typeFrom(name);
    return {id,path,name,dir,owner,perm,size,ts,modified,age,t,locations,uncertain,locked,exclusive,link,
        broken,odd,rowId};
}
function parseTable(table,p,{native=false}={}) {
    shape(table && table.tFoot?.rows.length===1);
    const parents=Array.from(table.tBodies).filter(x=>x.classList.contains('tablesorter-infoOnly'));
    shape(parents.length===(parentOf(p)?1:0));
    if (parents.length) {
        const href=parents[0].querySelector('a')?.getAttribute('href');
        shape(href && href.startsWith('/Tools/Browse?dir='));
        const u=new URL(href,ORIGIN);
        shape(u.origin===ORIGIN && u.pathname==='/Tools/Browse' && u.searchParams.get('dir')===parentOf(p));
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
    return rows;
}
async function list(p,signal) {
    parts(p);checkSession();
    insist(readableMount(p),'locked','设备仍然锁定，未读取此位置。');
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
    if(!isDir(row)||row.broken||row.locked||row.odd||!pathReadable(row.path))return false;
    if(row.link===null)return true;
    const s=shares.get(row.name);
    // An exclusive share must match this specific backing pool. Keep the logical path.
    return !!(row.exclusive && s?.pool && row.link==='/mnt/'+s.pool+'/'+row.name &&
        devices.get(s.pool)?.status==='Mounted' && readableMount(row.link));
}
async function walk(path,{fresh=false,signal,local=new Map(),strict=false}={}) {
    const chain=parts(path);
    const pending=[];
    let row=null,rows;
    for (const [index,dir] of chain.entries()) {
        if(index>0) {
            row=rows.find(r=>r.path===dir);
            insist(row && navigable(row),'trail','目录不存在、链接不可核实或位置已锁定。'+viaNative);
            if (strict && index>=2) {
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
    insist(rows.every(r=>!unsafe(r) && !within(r.path,'/boot') && parentOf(r.path)!=='/mnt'),
        'ambiguous','不对整个挂载点、启动盘、链接或位置不明确的项目进行计算。');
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
        transferable(row.path) && !within(row.path,'/boot') && row.locations.length===1,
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
