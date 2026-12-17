"""Runs the stock 7.4.1 plugin install/boot/remove entry points against temp paths."""
from host import Host, build, ROOT, NAME
from pathlib import Path
from copy import deepcopy
import functools, os, re, shutil, subprocess, tempfile

BASE=ROOT.parent
F=NAME+'.plg'
HISTORY_COMMITS={
    1:'5103986dac78d82a7395aac297bc5b5a2fdc37de',
    2:'2fa8d024fa8e40dfde894a82d24d006f3cfb8768',
    3:'eadb2b846bd18923d334d42c670f60e5173d47ba',
    4:'272e19dfee880a1f07ad5a1bf05d48483f1aebd0',
}
@functools.lru_cache(maxsize=4)
def issued(n):
    default=BASE/(['output','output-beta2','output-beta3','output-beta4'][n-1])/(F if n!=4 else NAME+'-4.plg')
    path=Path(os.environ.get('UFS_BETA'+str(n)+'_PLG',str(default)))
    if path.is_file():
        xml=path.read_text()
    else:
        if 'UFS_BETA'+str(n)+'_PLG' in os.environ:
            raise FileNotFoundError(path)
        rev=HISTORY_COMMITS[n]
        with tempfile.TemporaryDirectory(prefix='ufs-issued-') as tmp:
            out=Path(tmp)
            git=['git','-C',str(ROOT)]
            paths=subprocess.check_output(git+['ls-tree','-r','--name-only',rev,'--','LICENSE','scripts/build.py','plugin']).decode().splitlines()
            assert 'scripts/build.py' in paths and 'LICENSE' in paths
            for f in paths:
                assert f in ('LICENSE','scripts/build.py') or re.fullmatch(r'plugin/[A-Za-z0-9_.-]+',f)
                dst=out/f;dst.parent.mkdir(exist_ok=True,parents=True)
                dst.write_bytes(subprocess.check_output(git+['show',rev+':'+f]))
            subprocess.run([__import__('sys').executable,str(out/'scripts/build.py')],check=True,stdout=subprocess.DEVNULL)
            xml=(out/'dist'/F).read_text()
    assert build.sha(xml)==build.history()[str(n)]['package'],(n,'historical package changed')
    return xml

def reseal(text):
    return build.seal(re.sub(r'^self_hash=[0-9a-f]{64}$','self_hash='+build.ZERO,text,flags=re.M))
def newpkg(h):
    orig=(ROOT/'dist'/F).read_text(); out=h.mapped(orig)
    for k,v in build.history().items():
        xml=issued(int(k))
        out=out.replace(v['package'],build.sha(h.mapped(xml)))
    return reseal(out)
def put(h, path, xml):
    path.parent.mkdir(parents=True,exist_ok=True);path.write_text(xml);return path
def install(h,xml,path=None,code=0):
    p=put(h,path or h.src,xml);return h.run(h.manager,'install',p,code=code)
def sig(h):
    return {str(p.relative_to(h.installed)):p.read_bytes() for p in h.installed.rglob('*') if p.is_file() and not p.is_symlink()}
def reg(h,xml):
    assert [p.name for p in h.persisted.parent.glob(NAME+'*.plg')]==[F]
    assert [p.name for p in h.log.parent.glob(NAME+'*.plg')]==[F]
    assert h.log.is_symlink() and h.log.resolve()==h.persisted and h.persisted.read_text()==xml
def snapshot(h):
    return sorted((p.name,p.read_bytes()) for p in h.persisted.parent.glob('*.plg')), sorted((p.name,os.readlink(p)) for p in h.log.parent.glob('*.plg')),sig(h)
def recovery(h,xml):
    for p in h.persisted.parent.parent.glob('file-station-upgrade-backup.*/previous/'+F):
        if p.read_text()==xml:return p
    raise AssertionError('no fixed-basename recovery artifact')
def page(h,n):
    assert f'beta{n}/station.js' in h.page('Tools/UFSFileStation')
def reboot(h,xml,n):
    h.log.unlink();shutil.rmtree(h.installed);assert 'installed' in h.run(h.manager,'install',h.persisted)
    reg(h,xml);page(h,n)
def rollback(h,old,oldfiles,backup):
    assert 'removed' in h.run(h.manager,'remove',F)
    assert 'installed' in h.run(h.manager,'install',backup)
    reg(h,old);assert oldfiles==sig(h)
def nochange(h,xml,path,message):
    state=snapshot(h)
    assert message in install(h,xml,path,code=1)
    assert state==snapshot(h)
def newer(h,version,records):
    # Test-only releases built by the same generator; never delivered as releases.
    b,ver,d=build.BETA,build.VERSION,build.ASSET_DIR
    try:
        build.BETA,build.VERSION,build.ASSET_DIR=version,'2026.12.17-beta.'+str(version),'beta'+str(version)
        xml=h.mapped(build.render(records))
        row={'package':build.sha(xml),'version':build.VERSION,'assets':{n:build.sha(data) for n,data in build.files().items()}}
        return xml,row
    finally:build.BETA,build.VERSION,build.ASSET_DIR=b,ver,d
def run_matrix():
    olds=[None]+[issued(n) for n in range(1,5)]
    for n in range(1,5):
        h=Host();old=h.mapped(olds[n]);assert 'installed' in install(h,old)
        oldfiles=sig(h);assert {p:build.sha(data.decode()) for p,data in oldfiles.items()}==build.history()[str(n)]['assets']
        new=newpkg(h);path=h.base/'incoming'/F
        assert 'installed' in install(h,new,path);reg(h,new);page(h,5)
        assert not [p for p in h.installed.iterdir() if p.name.startswith('beta') and p.name!='beta5']
        reg(h,new);backup=recovery(h,old);reboot(h,new,5);rollback(h,old,oldfiles,backup);h.temp.cleanup()
        print(f'PASS: issued Beta {n} -> fixed Beta 5, exactly one registry, boot and previous-version recovery')
    h=Host();legacy=h.mapped(olds[2]); alias=h.src.with_name(NAME+'-2.plg')
    assert 'installed' in install(h,legacy,alias)
    assert not h.persisted.exists()
    new=newpkg(h);assert 'installed' in install(h,new,h.base/'new'/F)
    reg(h,new);page(h,5);recovery(h,legacy);h.temp.cleanup()
    print('PASS: verified standalone numbered Beta 2 -> one canonical registration')
    h=Host();one=h.mapped(olds[1]);two=h.mapped(olds[2]);new=newpkg(h)
    alias=h.src.with_name(NAME+'-2.plg')
    assert 'installed' in install(h,one) and 'installed' in install(h,two,alias)
    oldfiles=sig(h);newpath=h.base/'new'/F
    before=snapshot(h)
    nochange(h,new,h.base/'bad'/(NAME+'-5.plg'),'Noncanonical')
    nochange(h,new,h.base/'bad'/(NAME+' (1).plg'),'Noncanonical')
    alias_boot=h.persisted.with_name(alias.name)
    alias_boot.write_text(two+' ');nochange(h,new,newpath,'Unrecognized numbered package');alias_boot.write_text(two)
    extra=h.persisted.with_name(NAME+'-9.plg');extra.write_text('unrelated')
    nochange(h,new,newpath,'Multiple unknown aliases');extra.unlink()
    nextboot=h.persisted.parent.with_name('plugins-nextboot');nextboot.mkdir()
    staged=nextboot/F;staged.write_text(one)
    nochange(h,new,newpath,'next-boot registration');staged.unlink()
    js=h.installed/'beta2/station.js';js.write_text('do-not-overwrite')
    nochange(h,new,newpath,'modified previous assets');js.write_bytes(oldfiles['beta2/station.js'])
    # Verified old package plus corrupt new payload must not be activated.
    bad=new.replace('"use strict";','/* fixture checksum mismatch */',1)
    put(h,newpath,bad);state=snapshot(h)
    assert 'Integrity check failed' in h.run(h.manager,'install',newpath,code=1,checksum_failure=True)
    assert state==snapshot(h)
    fault=new.replace('  rm -- "$alias_log"','  rm -- "$alias_log"\n  exit 1')
    assert fault!=new;install(h,fault,newpath,code=1);assert snapshot(h)==before
    sentinel=h.installed/'unrelated.keep';sentinel.write_text('keep')
    assert 'installed' in install(h,new,newpath)
    reg(h,new);page(h,5);assert sentinel.read_text()=='keep'
    backup=recovery(h,two)
    assert (backup.parent.parent/'original-canonical'/F).read_text()==one
    assert not alias_boot.exists() and not h.log.with_name(alias.name).is_symlink()
    assert 'same version' in install(h,new,newpath,code=1)
    assert sentinel.read_text()=='keep';sentinel.unlink()
    reboot(h,new,5);rollback(h,two,oldfiles,backup)
    print('PASS: dual registrations merged; unknown aliases, pending next-boot, numbered source, modified files and corrupt payload refused; fault after alias retirement rolled back; unrelated file preserved')
    assert 'installed' in install(h,new,newpath);reg(h,new)
    # Successive future upgrades from identical origin path. Future package allowlists
    # must carry the actual previous digests, not just the version strings.
    records=deepcopy(build.history())
    records['5']={'package':build.sha(new),'version':build.VERSION,'assets':{p:build.sha(v) for p,v in build.files().items()}}
    previous=new
    for version in [6,7]:
        xml,row=newer(h,version,records);records[str(version)]=row
        assert 'installed' in install(h,xml,newpath)
        reg(h,xml);page(h,version);recovery(h,previous)
        assert [p.name for p in h.installed.glob('beta*')]==['beta'+str(version)]
        assert 'same version' in install(h,xml,newpath,code=1)
        assert 'not installing older version' in install(h,previous,newpath,code=1)
        reboot(h,xml,version);previous=xml
    assert 'removed' in h.run(h.manager,'remove',F)
    assert not h.installed.exists() and not h.persisted.exists() and not h.log.is_symlink();h.temp.cleanup()
    print('PASS: same source path and stable identity through 5 -> test 6 -> test 7; no duplicate on reboot or re-install; downgrade refused; clean removal')
if __name__=='__main__':run_matrix()
