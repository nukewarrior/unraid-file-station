// All identifiers stay in this tab. The only persistent preference is the palette.
const root = document.getElementById('ufs-station');
if (!root || root.shadowRoot || !root.attachShadow || !/^https?:$/.test(location.protocol)) return;
const VERSION = '__VERSION__';
const ORIGIN = location.origin;
const ufsThemeKey = 'unraid-file-station.theme.v1';
const LIMIT = {listing:48*1024*1024, rows:30000, page:250, tree:400, batch:100, handoff:10, depth:32};
const diagnostics = {format:1, build:VERSION, os:'unknown', checks:{}, failures:{}};
class Guard extends Error {
    constructor(code, message) {
        super(message); this.code = code;
        diagnostics.failures[code] = (diagnostics.failures[code] || 0) + 1;
    }
}
function insist(condition, code, message) {
    if (!condition) throw new Guard(code, message);
}
function complaint(e) {
    return e instanceof Guard ? e.message : '未能核实 WebGUI 返回的结果。请刷新，或在原生文件管理器中核对。';
}
function passed(key) { diagnostics.checks[key] = (diagnostics.checks[key] || 0) + 1; }
let context;
try { context = JSON.parse(root.dataset.context); } catch { context = null; }
const compatible = context?.release === '7.4.1' && Array.isArray(context.shares) && Array.isArray(context.devices);
const shares = new Map(), devices = new Map();
if (compatible) {
    diagnostics.os = '7.4.1';
    for (const [share, exclusive, pool] of context.shares) shares.set(share, {exclusive, pool});
    for (const [disk, lock, status] of context.devices) devices.set(disk, {lock, status});
}
const allowedOwners = new Set((compatible && Array.isArray(context.owners) ? context.owners : [])
    .filter(name=>typeof name==='string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(name)));
const permissionLevels = {'':'请选择…','-rwx':'无访问权限','-wx+r':'只读','-x+rw':'读写'};
const permissionParts = [['u','owner','所有者'],['g','group','用户组'],['o','other','其他人']];
const state = {
    dir:'/mnt', rows:[], visible:[], selected:new Set(), anchor:null, focus:null,
    dirs:new Map(), expanded:new Set(['/mnt']), favorites:new Set(), collapsed:new Set(),
    history:[], at:-1, busy:false, message:'', failed:false, access:false,
    treeLoads:new Map(), clip:null, drag:null,
    order:'name', sign:1, pref:{grid:false, age:false, compact:false, first:true, info:false},
    filters:{}, page:0, taskData:null, tasksOpen:false, handoff:false, handedOff:false
};
const collate = new Intl.Collator('zh-CN',{numeric:true, sensitivity:'base'});
const nameOf = p => p.split('/').at(-1);
const parentOf = p => p === '/boot' || p === '/mnt' ? '' : p.slice(0,p.lastIndexOf('/'));
const isShareRoot = p => /^\/mnt\/(?:user|user0|rootshare)$/.test(p);
const within = (p, base) => p === base || p.startsWith(base + '/');
const userPath = p => within(p, '/mnt/user');
const isDir = row => !!row?.dir;
const pathKey = p => encodeURIComponent(p);
const pathReadable = p => typeof p === 'string' && /^\/(?:mnt|boot)(?:\/|$)/.test(p) &&
    !/[\u0000-\u001f\u007f\ufffd]/u.test(p) && p.length <= 4096 &&
    p.slice(1).split('/').every(c => c && c !== '.' && c !== '..');
const transferable = p => pathReadable(p) && !/[<>\\\u202a-\u202e\u2066-\u2069]/u.test(p)
    && !/(?:%[a-f\d]{2}|&#34;)/i.test(p) && p.split('/').every(x=>x===x.trim());
function nativeURL(p) {
    insist(transferable(p),'address','此路径无法无损地交给原生页面。请从原生文件管理器逐级进入。');
    const url = new URL('/Tools/Browse', ORIGIN);
    url.searchParams.set('dir',p);
    return url.href;
}
function parts(p) {
    insist(pathReadable(p), 'path','只支持 /mnt 或 /boot 下的完整路径。不能使用相对路径、空段或控制字符。');
    const bits = p.slice(1).split('/');
    insist(bits.length <= LIMIT.depth,'depth','目录层级太深，请改用原生文件管理器。');
    return bits.map((_,i) => '/' + bits.slice(0,i+1).join('/'));
}
function readableMount(p) {
    const name = p.split('/')[2];
    return !devices.has(name) || devices.get(name).lock < 2;
}
function group(p) {
    if (!transferable(p) || !context?.started) return '';
    const [,root,mount,share] = p.split('/');
    if (root!=='mnt' || !share || !mount) return '';
    if (mount==='user') return shares.has(share) && !shares.get(share).exclusive ? 'logical' : '';
    if (['user0','rootshare','disks','remotes','addons'].includes(mount)) return '';
    const d = devices.get(mount);
    return d && d.lock < 2 && d.status === 'Mounted' ? 'physical' : '';
}
function unsafe(row) {
    return !row || !transferable(row.path) || row.link !== null || row.broken || row.locked ||
        row.exclusive || row.odd || row.uncertain || (!row.dir && row.locations.length > 1);
}
function movable(rows) {
    return state.access && !state.busy && !state.failed && !state.handoff && rows.length > 0 &&
        rows.length <= LIMIT.handoff && !!group(parentOf(rows[0].path)) &&
        rows.every(r=>parentOf(r.path)===parentOf(rows[0].path) && !unsafe(r));
}
function validName(str) {
    insist(typeof str==='string' && !!str && !str.includes('/') && transferable('/mnt/'+str) &&
            new TextEncoder().encode(str).length<=255,'name','名称不能空白、跨目录、含有歧义字符或超过 255 字节。');
}
// Prefer refusing to stage a possible clash over assuming the destination's
// case sensitivity or Unicode normalization policy.
const compareName=name=>name.normalize('NFC').toLowerCase();
function transferTarget(sources, target) {
    const source = parentOf(sources[0].path);
    insist(group(source) && group(source)===group(target), 'mixed',
        '请选择同类的已挂载目录。禁止混用用户共享与磁盘或存储池，也不接受未核实的挂载。');
    insist(new Set(sources.map(r=>compareName(r.name))).size===sources.length,
        'conflict','所选项目中存在可能被识别为同名的名称。请选择不同的项目。');
    insist(source !== target, 'same','目标就是来源目录，请选择其他目录。');
    insist(!sources.some(row=>within(target, row.path)), 'nested','不能放进自身或自己的子目录。');
}
function signature(r) {
    return JSON.stringify([r.path,r.dir,r.owner,r.perm,r.size,r.ts,r.link,r.broken,r.exclusive,
        r.uncertain,r.locked,r.locations.map(d=>[d.path,d.state]).sort()]);
}
const selected = () => state.visible.filter(r => state.selected.has(r.path));
const emptySelection = () => {state.selected.clear(); state.anchor=state.focus=null;};
const rowById = id => state.rows[Number(id)];
function choose(row,{range=false,toggle=false}={}) {
    const s=state.selected;
    if (range && state.anchor) {
        const i=state.visible.findIndex(r=>r.path===state.anchor);
        const j=state.visible.indexOf(row);
        if (i>=0 && j>=0) {
            if (!toggle) s.clear();
            for (const r of state.visible.slice(Math.min(i,j),Math.max(i,j)+1)) s.add(r.path);
            state.focus=row.path;
            return;
        }
    }
    if (!toggle) s.clear();
    if (toggle && s.has(row.path)) s.delete(row.path); else s.add(row.path);
    state.focus=state.anchor=row.path;
}
function typeFrom(name) {
    const ext=name.includes('.') ? name.split('.').at(-1).toLowerCase() : '';
    return Object.entries({
        text:['','txt','log','js','php','xml','css','page','plg','old','bak','md','json','nfo','srt','csv','sh','py'],
        cfg:['cfg','conf','ini','toml','yml','yaml'], video:['mkv','mov','mp4','webm','m4v','avi','ts'],
        image:['png','jpg','jpeg','gif','webp','avif','bmp'], sound:['flac','mp3','m4a','wav','aac','ogg'],
        pdf:['pdf'],zip:['zip','tar','rar','gz','7z','bz2','xz']
    }).find(([,v])=>v.includes(ext))?.[0]||'other';
}
function kind(r) {
    return r.broken?'失效链接':r.exclusive?'独占共享':r.link!==null?'符号链接':r.odd?'特殊文件':
        r.dir && isShareRoot(parentOf(r.path))?'共享文件夹':kinds[r.t]||'文件';
}
function folderLabel(path) {
    return ({'/mnt':'挂载目录','/mnt/user':'用户共享','/mnt/user0':'阵列共享 · user0',
        '/mnt/disks':'外接设备','/mnt/remotes':'远程挂载','/boot':'启动盘 · 只读'})[path] || nameOf(path);
}
function formatSize(value) {
    const i=Math.min(6,Math.max(0,Math.floor(Math.log10(Math.max(1,value))/3)));
    return Number((value/1000**i).toFixed(2))+' '+['B','KB','MB','GB','TB','PB','EB'][i];
}
const sum = rows => rows.reduce((v,r)=>v+(r.dir?0:r.size),0);
const filtered = () => Object.values(state.filters).some(Boolean);
const ext = r => !r.dir && r.name.includes('.') ? r.name.split('.').at(-1).toLowerCase() : '';
// Linear-space wildcard matching. Do not compile user text into a regular expression.
function matches(name, query) {
    if (!query) return true;
    const value=name.toLowerCase(), pattern=query.toLowerCase();
    if (!pattern.includes('*') && !pattern.includes('?')) return value.includes(pattern);
    const v=[...value],p=[...pattern];
    let i=0,j=0,star=-1,restart=0;
    while(i<v.length) {
        if (p[j]==='*') {star=j++;restart=i;}
        else if (p[j]==='?' || p[j]===v[i]) {i++;j++;}
        else if (star>=0) {j=star+1;i=++restart;}
        else return false;
    }
    while (p[j]==='*') j++;
    return j===p.length;
}
function refilter() {
    const f=state.filters, min=f.size?Number(f.size)*1e6:0;
    const extensions=(f.ext||'').toLowerCase().split(/[\s,，;]+/).map(x=>x.replace(/^\./,'')).filter(Boolean);
    const from=f.date?Date.parse(f.date+'T00:00:00')/1000:0;
    const key=state.order;
    const keyFor=r=>key==='dev'?r.locations.map(x=>x.name).join(','):key==='kind'?kind(r):r[key];
    state.visible=state.rows.filter(r=>{
        if (!matches(r.name,f.q)) return false;
        if (extensions.length && !extensions.includes(ext(r))) return false;
        if (min>0 && (r.dir || r.size<min)) return false;
        if (from && r.ts<from) return false;
        return !f.type || (f.type==='folder'?r.dir:r.t===f.type);
    }).sort((a,b)=>{
        if (state.pref.first && a.dir!==b.dir) return a.dir?-1:1;
        const x=keyFor(a), y=keyFor(b);
        const cmp=typeof x==='number'? x-y : collate.compare(x,y);
        return cmp*state.sign || collate.compare(a.name,b.name) || a.id-b.id;
    });
    state.page=Math.max(0,Math.min(state.page,Math.ceil(state.visible.length/LIMIT.page)-1));
    const valid=new Set(state.visible.map(r=>r.path));
    for (const p of state.selected) if (!valid.has(p)) state.selected.delete(p);
}
