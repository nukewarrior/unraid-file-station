'use strict';
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = ['model','adapter','bridge'].map(name =>
  fs.readFileSync(path.resolve(__dirname, '..','plugin',name+'.js'),'utf-8')).join('\n');
const origin='https://fixture.invalid';
const read = {release:'7.4.1', started:true,
  shares:[['Data',false,'cache'],['Other',false,'cache'],['Exclusive',true,'cache']],
  devices:[['disk1',0,'Mounted'],['cache',1,'Mounted'],['disk2',2,'Mounted'],['disk3',0,'Unmounted']],
  owners:['nobody','root']};
const root={dataset:{context:JSON.stringify(read)},attachShadow(){}};
const requests=[];
const sandbox={
  document:{getElementById:()=>root},window:{csrf_token:'fixture'},
  location:new URL(origin),URL,URLSearchParams,TextEncoder,AbortController,Blob,Response,
  setTimeout,clearTimeout,
  async fetch(url,opts) {
    requests.push([url,opts]);
    assert.equal(new URL(url).origin,origin);
    assert.equal(opts.credentials,'same-origin');
    assert.equal(opts.mode,'same-origin');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    assert.equal(opts.referrerPolicy,'no-referrer');
    const mode=opts.body?.get('mode');
    if(!mode) return new Response('12345');
    assert.equal(opts.body.get('csrf_token'),'fixture');
    return new Response(mode==='read'?'':'[]');
  },
};
const u=vm.runInNewContext('(()=>{\n'+source+'\nreturn ({state,checkPlan,transferTarget,group,unsafe,signature,matches,'+
  'validName,pathReadable,pathForm,knownSharePath,parts,shareRows,transferable,nativeURL,staticRoute,request,control,snapshot,movable,refilter});\n})()',sandbox);
let n=0;
function ok(condition,label){assert.ok(condition,label);++n;}
function fails(code,fn){assert.throws(fn,e=>e.code===code);++n;}
async function refuses(code,fn){await assert.rejects(fn,e=>e.code===code);++n;}
const dir='/mnt/user/Data',target=dir+'/Target';
const entry=(name,more={})=>({...{name,path:dir+'/'+name,link:null,locations:[{state:'open',path:'/mnt/cache/Data/'+name}],
  dir:false,ts:1,size:10,owner:'nobody',perm:'-rw-r--r--'},...more});

async function run(){
  u.shareRows([['Data',false,1,'755'],['Other',false,1,'755'],['Exclusive',true,1,'700']]);
  ok(u.parts(dir).join()===['/mnt/user',dir].join());
  for(const p of ['/mnt/user',dir,'/mnt/user/Data/文档 & #1','/mnt/user/Data/100%']){
    ok(u.pathReadable(p),p);ok(new URL(u.nativeURL(p)).searchParams.get('dir')===p,p);
  }
  for(const p of ['/mnt/','/boot/./cfg','/mnt/../other','//mnt/user','/mnt///x','/mntx','/etc',
      '/mnt/a\nb','/mnt/x\0x','/mnt/y\u007f','https://fixture.invalid/mnt','/boot','/mnt','/mnt/cache/Data','/mnt/user0/Data','/mnt/userOther/Data', '/mnt/user/data/../Other']){
    ok(!u.pathReadable(p),p);fails('path',()=>u.parts(p));
  }
  for(const p of [dir+'/foo%20',dir+'/a&#34;b',dir+'/abc\u202e.txt',dir+'/a\\b',dir+'/ foo',dir+'/x<x>']){
    ok(!u.transferable(p),p);fails('address',()=>u.nativeURL(p));
  }
  for(const p of [dir+'/.hidden',dir+'/a.php',dir+'/script.php/img.png'])ok(!u.staticRoute(p),p);
  for(const p of ['', '.', '..', 'path/name','a\nb','a'.repeat(256),'字'.repeat(86)])fails('name',()=>u.validName(p));
  u.validName('字'.repeat(85));
  for(const p of ['/mnt','/mnt/user','/mnt/user/Exclusive','/mnt/user/notKnown',
      '/mnt/disk1','/mnt/user0/Data','/mnt/rootshare/Data','/mnt/cache2/Data','/mnt/disk2/Data',
      '/mnt/disk3/Data','/mnt/disks/Data','/boot/plugins'])ok(!u.group(p),p);
  ok(u.group(dir)==='logical');ok(!u.group('/mnt/cache/Data'));
  ok(!u.group('/mnt/disk1/Data'));
  ok(!u.knownSharePath('/mnt/user/unlisted'));
  ok(u.knownSharePath(target));
  const folder=entry('Folder',{dir:true}), a=entry('a');
  const plan={kind:'copy',dir,target,rows:[a]};
  fails('disabled',()=>u.checkPlan(plan));u.state.access=true;u.checkPlan(plan);
  fails('nested',()=>u.transferTarget([folder],folder.path+'/nested'));
  fails('same',()=>u.transferTarget([folder],dir));
  for(const p of ['/mnt/disk1/Data/test','/mnt/user0/Data','/boot','/mnt/disks/USB','/mnt/user/Exclusive','/mnt/user'])
    fails('mixed',()=>u.transferTarget([folder],p));
  fails('context',()=>u.checkPlan({...plan,dir:'/mnt/disk1/Data'}));
  fails('context',()=>u.checkPlan({...plan,dir:'/mnt/user'}));
  fails('conflict',()=>u.transferTarget([a,entry('A')],target));
  fails('conflict',()=>u.transferTarget([entry('é'),entry('e\u0301')],target));
  fails('batch',()=>u.checkPlan({...plan,rows:Array.from({length:11},(_,n)=>entry('f'+n))}));
  fails('owner',()=>u.checkPlan({...plan,kind:'owner',target:'not-known'}));
  fails('permission',()=>u.checkPlan({...plan,kind:'perm',target:['','-wx+r','-x+rw']}));
  for (const change of [{broken:true},{link:'/mnt/another'},{locked:true},{exclusive:true},{odd:true},{uncertain:true},
      {locations:[...a.locations,...a.locations]}]){
    const item={...a,...change};
    ok(u.unsafe(item));
    fails('identity',()=>u.checkPlan({...plan,rows:[item]}));
  }
  for (const change of [{owner:'nouser'},{perm:'-r--------'},{ts:2},{size:11},{locations:[]}]){
    ok(u.signature({...a,...change})!==u.signature(a));
  }
  ok(u.matches('a🎁.txt','a?.TXT'));ok(!u.matches('a12.txt','a?.txt'));
  ok(u.matches('猫🐈.JPG','*.jpg'));ok(u.matches('猫🐈.JPG','🐈'));ok(!u.matches('猫🐈.JPG','[猫]'));
  u.state.rows=[entry('10.txt'),entry('2.txt'),entry('readme'),folder];
  u.state.filters={ext:'txt'};u.refilter();
  ok(u.state.visible.map(r=>r.name).join()==='2.txt,10.txt');
  for(const mode of ['start','file','save','upload','stop','undo','unknown'])fails('mode',()=>u.control(mode));
  await refuses('origin',()=>u.request('https://other.invalid/a'));
  await refuses('origin',()=>u.request('/other',{body:new URLSearchParams()}));
  ok(requests.length===0);
  await refuses('limit',()=>u.request('/example',{limit:2}));
  const val=await u.snapshot();
  ok(val.active===null && val.queue.length===0);
  ok(requests.length===3);
  console.log('PASS: '+n+' model and adapter checks; no actual network');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
