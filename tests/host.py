"""Hermetic WebGUI 7.4.1 compatibility harness. Never run this on a NAS.

Use a trusted checkout of unraid/webgui 6ed056248a1ffa5d99f1bf4339aab43d50bddd68.
The stock manager and pages run in a temporary desktop fixture with remapped
paths. No real boot device, file-manager worker, authentication or session.
"""
from pathlib import Path
import os, sys, subprocess, json, shutil, tempfile, re, hashlib
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import build

PHP = os.environ.get('PHP', 'php')
WEBGUI = Path(os.environ['UFS_WEBGUI']).resolve() / 'emhttp'
NAME = build.NAME
ASSETS = build.files()
DOCS = ['Tools.page','WebGui.page','Browse.page','BrowseButton.page','UNRAID-OS.page','About.page','Wizards.page']
SPECIAL = '旅行 & 资料 #1.txt'
CONTENT = '第一行 <b>只是文字</b>\nsecond line\n'
SAMPLE = '/mnt/user/Lab'
ALTERNATE = '/mnt/user/Projects'
SCOPE = '/plugins/unraid-file-station/beta4/scope.php'
CSRF = 'ufs-test-only'
BOOTSTRAP_VERSION = '2026.12.17-beta.1'


def replace(path, old, new):
    data = path.read_text()
    assert old in data, (path, old)
    path.write_text(data.replace(old, new))


class Host:
    def __init__(self):
        assert not Path('/etc/unraid-version').exists(), 'Never run against Unraid'
        self.temp = tempfile.TemporaryDirectory(prefix='ufs-')
        self.base = Path(self.temp.name)
        assert re.fullmatch(r'[/_a-zA-Z0-9.-]+', str(self.base))
        self.web = self.base/'usr/local/emhttp'
        self.system = self.web/'plugins/dynamix'
        self.installed = self.web/'plugins'/NAME
        self.src = self.base/'boot'/(NAME+'.plg')
        self.persisted = self.base/'boot/config/plugins'/self.src.name
        self.log = self.base/'var/log/plugins'/self.src.name
        for p in [self.web/'state', self.persisted.parent, self.log.parent, self.base/'etc',
                  self.base/'tmp/plugins',self.base/'data/boot',self.base/'data/mnt',self.system]:
            p.mkdir(exist_ok=True, parents=True)
        self.release('7.4.1')
        (self.web/'state/var.ini').write_text('mdState="STARTED"\nshareUser="e"\ncsrf_token="ufs-test-only"\n')
        self.mounts=self.base/'mountinfo'
        self.mounts.write_text('36 35 0:49 / /mnt/user rw - fuse.shfs shfs rw\n')
        source = WEBGUI/'plugins/dynamix'
        for folder in ['include', 'javascript', 'styles']:
            shutil.copytree(source/folder,self.system/folder)
        for name in [*DOCS,'default.cfg']:
            shutil.copyfile(source/name,self.system/name)
        (self.web/'webGui').symlink_to('plugins/dynamix')
        # Mock the OS locations exclusively in this temporary checkout.
        wrappers = self.system/'include/Wrappers.php'
        replace(wrappers, '  exec(\'logger -t ', '  return; // fixture\n  exec(\'logger -t ')
        replace(wrappers, '/boot/config/plugins/',str(self.base)+'/boot/config/plugins/')
        s=(WEBGUI/'plugins/dynamix.plugin.manager/scripts/plugin').read_text()
        for prefix in ['/tmp/','/usr/local/emhttp','/var/log/plugins','/boot/config/plugins','/etc/unraid-version']:
            s=s.replace(prefix,str(self.base)+prefix)
        s=s.replace('exec("/usr/local/sbin/update_cron");','/* not an appliance */')
        s=s.replace('exec("$notify -e ".escapeshellarg($event)." -s ".escapeshellarg($subject)." -d ".escapeshellarg($description)." -i \'warning\'");','/* fixture skips notification */')
        self.manager=self.base/'manager.php'
        self.manager.write_text(s)
        (self.web/'state/disks.ini').write_text(''.join(
            f'[{n}]\nname="{n}"\ntype="{t}"\nfsStatus="Mounted"\nluksState="{k}"\n' for n,t,k in
            [('disk1','Data',0),('disk2','Data',1),('disk3','Data',2),('cache','Cache',0)]))
        (self.web/'state/shares.ini').write_text(
            '["Lab"]\ncachePool="disk1"\nexclusive="no"\n["Exclusive"]\ncachePool="cache"\nexclusive="yes"\n["Projects"]\ncachePool="disk1"\nexclusive="no"\n["Absent"]\nexclusive="no"\n["NotAShare"]\nexclusive="no"\n')
        (self.base/'boot/config/editor.cfg').write_text('txt\nlog\n')
        self.seed()
        self.render_fixture()
        self.scope_fixture()

    def release(self,version):
        (self.base/'etc/unraid-version').write_text(f'version="{version}"\n')

    def run(self, *args, code=0, checksum_failure=False):
        cmd=[PHP,'-d','short_open_tag=1','-d','display_errors=stderr','-d','error_reporting=22527',
             '-d','session.save_path='+str(self.base/'tmp'),*map(str,args)]
        result=subprocess.run(cmd,cwd=self.web,capture_output=True,timeout=30)
        assert result.returncode==code, (cmd,result.stdout[:1000],result.stderr[:2000])
        if checksum_failure:
            assert result.stderr.startswith(b'sha256sum:') and len(result.stderr.splitlines())==1, result.stderr
        else:assert not result.stderr, (cmd,result.stderr[:2000])
        return result.stdout.decode()

    def mapped(self,original):
        return (original.replace(build.INSTALL,str(self.installed))
            .replace(build.REGISTRATION,str(self.log)).replace(build.PERSISTED,str(self.persisted)))

    def install(self):
        original=(ROOT/'dist'/self.src.name).read_text()
        assert build.INSTALL in original
        # Use only project assets; the temporary PLG changes the install root,
        # not a single byte of JS, CSS, README or the page used for hash checks.
        xml=ET.fromstring(original)
        assert xml.get('launch')=='Tools/UFSFileStation'
        assert xml.get('min')==xml.get('max')=='7.4.1' and not xml.get('pluginURL')
        assert not xml.findall('.//URL') and not xml.findall('.//LOCAL')
        self.src.write_text(self.mapped(original))
        for version,reason in [('7.4.0','too low'),('7.4.2','too high'),('7.4.1-rc.1','too low')]:
            self.release(version)
            assert reason in self.run(self.manager,'install',self.src,code=1)
            assert not self.installed.exists() and not self.persisted.exists()
        self.release('7.4.1')
        assert self.run(self.manager,'validate',self.src).strip()=='valid'
        self.installed.mkdir()
        collision=self.installed/"UFSFileStation.page"
        collision.write_text('unrelated')
        assert 'Refusing to overwrite' in self.run(self.manager,'install',self.src,code=1)
        assert collision.read_text()=='unrelated' and not self.persisted.exists()
        collision.unlink()
        # A corrupted payload must never register a .page, even transiently.
        good=self.src.read_text()
        self.src.write_text(good.replace('"use strict";','/* invalid fixture */',1))
        failed=self.run(self.manager,'install',self.src,code=1,checksum_failure=True)
        assert 'integrity check failed' in failed and not self.persisted.exists()
        assert not (self.installed/'UFSFileStation.page').exists()
        assert not list(self.installed.glob('.beta4-incoming.*'))
        self.src.write_text(good)
        print('PASS: existing asset refused; broken payload detected before page registration')
        result=self.run(self.manager,'install',self.src)
        assert 'installed' in result and result.count(': OK')==len(ASSETS),result
        assert self.log.is_symlink() and self.log.resolve()==self.persisted
        assert self.persisted.read_bytes()==self.src.read_bytes()
        assert 'same version' in self.run(self.manager,'install',self.src,code=1)
        # A new boot loses volatile resources and registration, not /boot.
        self.log.unlink()
        shutil.rmtree(self.installed)
        assert 'installed' in self.run(self.manager,'install',self.persisted)
        for name,source in ASSETS.items():
            f=self.installed/name
            assert f.read_text()==source and f.stat().st_mode & 0o777==0o644
        assert {str(f.relative_to(self.installed)) for f in self.installed.rglob('*') if f.is_file()}==set(ASSETS)
        print('PASS: 7.4.1 manager: version gate, local install, SHA-256, duplicate refusal, boot re-install')

    def uninstall(self):
        sentinel=self.installed/'unrelated.txt'
        sentinel.write_text('keep')
        assert 'removed' in self.run(self.manager,'remove',self.src.name)
        assert not self.log.exists() and not self.persisted.exists()
        assert list(self.installed.iterdir())==[sentinel]
        assert sentinel.read_text()=='keep'
        assert (self.base/'boot/config/plugins-removed'/self.src.name).is_file()
        assert 'installed' in self.run(self.manager,'install',self.src)
        sentinel.unlink()
        assert 'removed' in self.run(self.manager,'remove',self.src.name)
        assert not self.installed.exists()
        print('PASS: uninstall, unrelated file preserved, clean re-install and removal')

    def seed(self):
        data=self.base/'data'
        for p in ['mnt/disk1/Lab/Movies/Sub','mnt/disk2/Lab/Movies/Sub','mnt/user/Lab/Movies/Sub',
                  'mnt/disk3','mnt/cache/Exclusive','mnt/user/Lab/Empty','mnt/user/Lab/Target',
                  'mnt/user/Lab/Conflict','mnt/user/Lab/百分比%20','mnt/disks','mnt/remotes','mnt/user/Projects','mnt/user/Unlisted']:
            (data/p).mkdir(parents=True,exist_ok=True)
        lab=data/'mnt/user/Lab'
        (data/'mnt/user/Exclusive').symlink_to('../cache/Exclusive')
        for prefix in ['disk1','disk2','user']:
            (data/('mnt/'+prefix+'/Lab/Movies/Sub/video.mkv')).write_text('abc')
        (lab/'link').symlink_to('Target')
        (lab/'outside-link').symlink_to('../../disk1/Lab')
        (data/'mnt/user/NotAShare').symlink_to('../disk1/Lab')
        (lab/'stale').symlink_to('Missing')
        for name in [SPECIAL,'a10.txt','a2.txt','duplicate.bin','<img alt=unsafe>.txt','100%.md',
                     'blocked.txt','"quotes".txt','a+b.txt','literal &amp;.txt',"kid's.txt",'zero.txt']:
            (lab/name).write_text(CONTENT if name!='zero.txt' else '')
        (lab/'Conflict/a2.txt').write_text('do not overwrite')
        (data/'boot/config').mkdir(exist_ok=True)
        (data/'mnt/cache/Exclusive/data.txt').write_text('fixture')
        (lab/'百分比%20/百分号.txt').write_text(CONTENT)

    def render_fixture(self):
        origin=str(self.base)
        # Keep the native listing templates, parsers, encoded onclick payloads
        # and JS intact. Only the underlying location of OS files is virtual.
        for f in [self.system/'include/Browse.php',self.system/'Browse.page']:
            replace(f,'$real = realpath($dir);',"$real = is_dir(UFS_DATA.$dir) ? $dir : false;")
            replace(f,'is_dir($canon)','is_dir(UFS_DATA.$canon)')
        browser=self.system/'include/Browse.php'
        replace(browser, 'escapeshellarg($dir)', 'escapeshellarg(UFS_DATA.$dir)')
        # Fixtures for system.LOCATIONS, which a desktop filesystem lacks.
        s=browser.read_text()
        a=s.index('if ($user ) {')
        b=s.index('// Detect symlinks:',a)
        s=s[:a]+"""$set = ['Movies'=>'disk1,disk2', 'duplicate.bin'=>'disk1,disk2',
        'blocked.txt'=>'disk3','Lab'=>'disk1','Exclusive'=>'cache','video.mkv'=>'disk1,disk2'];
        """+s[b:]
        s=s.replace("'target' => $parts[2]", "'target' => $parts[2]=='../cache/Exclusive' ? '/mnt/cache/Exclusive' : $parts[2]")
        browser.write_text(s)
        replace(self.system/'Browse.page', '/boot/config/editor.cfg',origin+'/boot/config/editor.cfg')
        replace(self.system/'BrowseButton.page', '/var/tmp/file.manager.',origin+'/file.manager.')
        replace(self.system/'BrowseButton.page', '/usr/sbin/zfs',origin+'/no-zfs')
        # Read modes only. There is deliberately no entry that can run a
        # worker, upload handler, saved editor payload or queue mutation.
        control=self.system/'include/Control.php'
        replace(control,'/var/tmp/file.manager.',origin+'/file.manager.')
        replace(control,'realpath(dirname($name))','realpath(UFS_DATA.dirname($name))')
        replace(control,"explode('/',$path)[1]","explode('/',substr($path,strlen(UFS_DATA)))[1]")
        self.control=self.base/'control.php'
        self.control.write_text("""<?php
        define('UFS_DATA',__DIR__.'/data');
        $docroot=getcwd(); $_SERVER['DOCUMENT_ROOT']=$docroot;
        $_POST=json_decode($argv[1],true);
        if(!in_array($_POST['mode']??'', ['edit','read','jobs'],true))exit(1);
        require "$docroot/webGui/include/Control.php";""")
        self.render=self.base/'render.php'
        self.render.write_text("""<?php
        define('UFS_DATA',__DIR__.'/data');
        $docroot=getcwd(); $_SERVER['DOCUMENT_ROOT']=$docroot;
        $_SERVER['REQUEST_URI']=''; $login_locale='';
        $path=$argv[1]; $dir=$argv[2] ?? '/mnt';
        $_GET=['dir'=>rawurlencode($dir),'path'=>'Tools/Browse'];
        if($path=='list'){require "$docroot/webGui/include/Browse.php";exit;}
        require "$docroot/webGui/include/Helpers.php";
        require "$docroot/webGui/include/Translations.php";
        require "$docroot/webGui/include/PageBuilder.php";
        $display=parse_plugin_cfg('dynamix',true)['display'];
        $display['tabs']=1;$task='Tools';$pools=['cache'];$theme='white';
        $users=[['name'=>'nobody'],['name'=>'root']];
        $var=['mdState'=>'STARTED','csrf_token'=>'ufs-test-only','fuse_directio'=>0];
        $disks=parse_ini_file('state/disks.ini',true);$shares=parse_ini_file('state/shares.ini',true);
        $site=[];build_pages('webGui/*.page');build_pages('plugins/unraid-file-station/*.page');
        $myPage=$site[basename($path)]; $pages=[$myPage['name']=>$myPage];
        if($path==='Tools')$pages=array_merge($pages,find_pages('Tools'));
        foreach($pages as &$p)$p['text']=str_replace('/etc/unraid-version',__DIR__.'/etc/unraid-version',$p['text']);
        unset($p);
        ?><!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
        <link rel="stylesheet" href="/webGui/styles/jquery.ui.css">
        <link rel="stylesheet" href="/webGui/styles/default-color-palette.css">
        <link rel="stylesheet" href="/webGui/styles/default-base.css">
        <link rel="stylesheet" href="/webGui/styles/default-dynamix.css">
        <link rel="stylesheet" href="/webGui/styles/themes/white.css">
        <style>body{margin:0;font:14px sans-serif;background:#eee}#fixture-header{height:95px;display:flex;align-items:center;background:#222;color:white;padding:0 15px}.dfm_template{display:none}</style>
        <script src="/webGui/javascript/dynamix.js"></script>
        <script>window.csrf_token='ufs-test-only';window.timers={};window.fixtureSubscriberStarts=0;window.NchanSubscriber=class {on(){} start(){window.fixtureSubscriberStarts++;} stop(){}};</script></head>
        <body><header id="fixture-header">WebGUI <button id="other">Settings</button></header>
        <?php
        if ($path!=='list')eval('?>'.parse_text($site['BrowseButton']['text']));
        require "$docroot/webGui/include/DefaultPageLayout/MainContent.php";
        ?></body></html>""")

    def scope_fixture(self):
        # Run the exact guard logic against synthetic filesystem objects,
        # remapping only syscall paths, the OS xattr source and host state.
        prepend=self.system/'include/local_prepend.php'
        replace(prepend,"  exec('logger", "  // exec('logger")
        replace(prepend,"chdir('/usr/local/emhttp');","chdir(__DIR__.'/../../..');")
        replace(prepend,"date_default_timezone_set(substr(readlink('/etc/localtime'),20));",
                "date_default_timezone_set('UTC');")
        self.scope_runner=self.base/'scope-runner.php'
        self.scope_runner.write_text("""<?php
        $docroot=getcwd(); define('UFS_DATA',__DIR__.'/data');
        $_SERVER['REQUEST_URI']='/plugins/unraid-file-station/beta4/scope.php';
        $_SERVER['SCRIPT_NAME']=$_SERVER['REQUEST_URI'];
        $_SERVER['REQUEST_METHOD']=$argv[1];
        $_POST=json_decode($argv[2],true);
        require "$docroot/webGui/include/local_prepend.php";
        chdir($docroot);
        function ufs_fake_realpath(string $path) {
            $real=@realpath(UFS_DATA.$path);
            return is_string($real) && str_starts_with($real,UFS_DATA.'/')?substr($real,strlen(UFS_DATA)):false;
        }
        $code=file_get_contents("$docroot/plugins/unraid-file-station/beta4/scope.php");
        $code=str_replace(['@lstat($p)','@realpath(','@readlink($logical)','/proc/self/mountinfo',
               "dirname(__DIR__,3)",'/etc/unraid-version','function ufs_link_pool(string $path): string {'],
               ['@lstat(UFS_DATA.$p)','ufs_fake_realpath(','@readlink(UFS_DATA.$logical)',__DIR__.'/mountinfo',
               '$docroot',__DIR__.'/etc/unraid-version',
               'function ufs_link_pool(string $path): string {return $path==="/mnt/user/Exclusive"?"cache":"";'],
               $code);
        eval(substr($code,5));""")

    def scope_tests(self):
        root='/mnt/user'
        def verify(path,kind='dir'):
            return self.scoped('verify',items=json.dumps([[path,kind]]))
        names={r[0]:r[1] for r in self.scoped('shares')['rows']}
        assert names=={'Lab':False,'Projects':False,'Exclusive':True},names
        catalog=self.web/'state/shares.ini'
        original=catalog.read_text()
        for value in [original+'[Lab]\nexclusive="no"\n','["../invalid"]\nexclusive="no"\n','["Absent"]\nexclusive="no"\n']:
            catalog.write_text(value)
            assert self.scoped('shares')=={'ok':False,'reason':'catalog'}
        catalog.write_text('')
        assert self.scoped('shares')=={'ok':True,'rows':[]}
        sample_names=[f'Synthetic{n}' for n in range(8)]
        for name in sample_names:
            (self.base/'data/mnt/user'/name).mkdir()
        catalog.write_text(''.join(f'["{name}"]\nexclusive="no"\ncachePool=""\n' for name in sample_names))
        assert [row[0] for row in self.scoped('shares')['rows']]==sample_names
        assert all(verify(root+'/'+name)['ok'] for name in sample_names)
        catalog.write_text(original)
        assert verify(root)['ok'] and verify(SAMPLE+'/Empty')['ok']
        assert verify(SAMPLE+'/'+SPECIAL,'file')['ok']
        assert verify(root+'/Exclusive')['ok'] and verify(root+'/Exclusive/data.txt','file')['ok']
        for path in ['/mnt','/boot','/mnt/disk1/Lab','/mnt/user0/Lab','/mnt/disks','/mnt/remotes',
                     '/mnt/user/Lab/../Projects','/mnt/user/Unlisted','/mnt/user/Absent',
                     '/mnt/user/NotAShare',SAMPLE+'/link',SAMPLE+'/stale',
                     SAMPLE+'/outside-link',SAMPLE+'/outside-link/Movies',SAMPLE+'/'+SPECIAL]:
            assert not verify(path)['ok'],path
        assert not verify(root+'/Exclusive','tree')['ok']
        old=self.mounts.read_text()
        for suffix in ['/Target','/Movies/Sub']:
            self.mounts.write_text(old+'80 36 0:49 /dummy '+SAMPLE+suffix+' rw - fuse.shfs same rw\n')
            assert not verify(SAMPLE+suffix)['ok']
            assert not verify(SAMPLE,'tree')['ok']
            assert verify(SAMPLE)['ok']
        self.mounts.write_text('bogus\n')
        assert self.scoped('shares')['reason']=='offline'
        self.mounts.write_text(old)
        switches=self.web/'state/var.ini'
        old=switches.read_text()
        for key,value in [('mdState','STOPPED'),('shareUser','disabled')]:
            switches.write_text(re.sub(key+'="[^"]+"',key+'="'+value+'"',old))
            assert self.scoped('shares')['reason']=='offline'
        switches.write_text(old)
        assert json.loads(self.run(self.scope_runner,'GET',json.dumps({'op':'shares'})))=={'ok':False}
        assert 'wrong csrf_token' in self.run(self.scope_runner,'POST',json.dumps({'op':'shares','csrf_token':'wrong'}))
        assert not self.scoped('unknown')['ok']
        print('PASS: server guard, actual registered dirs, scope rejection, link policy, mount crossings, array status, POST and native CSRF')

    def upgrade(self):
        candidates=[os.getenv('UFS_BETA2_PLG'),ROOT.parent/'output-beta2'/self.src.name,
                    ROOT.parent/'rollback-beta2'/self.src.name]
        legacy=next((Path(x) for x in candidates if x and Path(x).is_file()),None)
        assert legacy is not None, 'Set UFS_BETA2_PLG to the original Beta 2 attachment'
        old=legacy.read_text()
        assert build.sha(old)==build.LEGACY_PLG_SHA
        self.src.write_text(self.mapped(old))
        assert 'installed' in self.run(self.manager,'install',self.src)
        before={n:(self.installed/n).read_bytes() for n in build.BETA2}
        boot=self.persisted.read_bytes()
        keep=self.installed/'unrelated.txt'
        keep.write_text('keep')
        new_path=self.base/'data/mnt/user/Lab/beta4'/self.src.name
        new_path.parent.mkdir(parents=True)
        good=self.mapped((ROOT/'dist'/self.src.name).read_text())
        new_path.write_text(good.replace('"use strict";','/* invalid fixture */',1))
        failed=self.run(self.manager,'install',new_path,code=1,checksum_failure=True)
        assert 'integrity check failed' in failed and self.persisted.read_bytes()==boot
        assert {n:(self.installed/n).read_bytes() for n in before}==before
        assert not (self.installed/build.ASSET_DIR).exists() and not list(self.installed.glob('.beta4-incoming.*'))
        new_path.write_text(good)
        (self.installed/'beta2/station.js').write_text('do not alter')
        assert 'Refusing to overwrite' in self.run(self.manager,'install',new_path,code=1)
        assert (self.installed/'beta2/station.js').read_text()=='do not alter'
        (self.installed/'beta2/station.js').write_bytes(before['beta2/station.js'])
        status=self.run(self.manager,'install',new_path)
        assert status.count(': OK')==len(ASSETS) and 'installed' in status
        assert self.persisted.read_text()==good and keep.read_text()=='keep'
        assert not (self.installed/'beta2/station.js').exists() and not (self.installed/'beta2/station.css').exists()
        assert 'beta4/station.js' in self.page('Tools/UFSFileStation')
        assert 'not installing older version' in self.run(self.manager,'install',self.src,code=1)
        assert 'removed' in self.run(self.manager,'remove',self.src.name)
        assert list(self.installed.iterdir())==[keep] and not self.persisted.exists()
        assert 'installed' in self.run(self.manager,'install',self.src)
        assert {n:(self.installed/n).read_bytes() for n in before}==before
        assert 'beta4/station.js' not in self.page('Tools/UFSFileStation')
        assert 'installed' in self.run(self.manager,'install',new_path) and keep.read_text()=='keep'
        print('PASS: verified Beta 2 in-place upgrade, corrupted upgrade preserves Beta 2, altered asset refusal, no forced downgrade, uninstall + reinstall Beta 2, re-upgrade')

    def split_upgrade(self):
        old1=(ROOT.parent/'output'/self.src.name).read_text()
        old2=(ROOT.parent/'output-beta2'/self.src.name).read_text()
        assert build.sha(old1)==build.BETA1_PLG_SHA
        assert build.sha(old2)==build.LEGACY_PLG_SHA
        mapped1,mapped2=self.mapped(old1),self.mapped(old2)
        self.src.write_text(mapped1)
        alias=self.src.with_name('unraid-file-station-2.plg')
        alias.write_text(mapped2)
        assert 'installed' in self.run(self.manager,'install',self.src)
        assert 'installed' in self.run(self.manager,'install',alias)
        alias_boot=self.persisted.with_name(alias.name)
        alias_log=self.log.with_name(alias.name)
        assert alias_boot.read_text()==mapped2 and alias_log.resolve()==alias_boot
        runtime={n:(self.installed/n).read_bytes() for n in build.BETA2}
        old3=self.mapped((ROOT.parent/'output-beta3'/self.src.name).read_text())
        new_path=self.src.parent/'v4'/self.src.name
        new_path.parent.mkdir()
        new_path.write_text(old3)
        assert 'unrecognized existing install' in self.run(self.manager,'install',new_path,code=1)
        good=self.mapped((ROOT/'dist'/self.src.name).read_text())
        good=good.replace(build.LEGACY_PLG_SHA,build.sha(mapped2)).replace(build.BETA1_PLG_SHA,build.sha(mapped1))
        bad_name=new_path.with_name('unraid-file-station-4.plg')
        bad_name.write_text(good)
        assert 'rename the installation copy' in self.run(self.manager,'install',bad_name,code=1)
        alias_boot.write_text(mapped2+' ')
        new_path.write_text(good)
        assert 'does not match the issued package' in self.run(self.manager,'install',new_path,code=1)
        alias_boot.write_text(mapped2)
        unfamiliar=self.persisted.with_name('unraid-file-station-9.plg')
        unfamiliar.write_text('sentinel')
        assert 'unexpected numbered registration' in self.run(self.manager,'install',new_path,code=1)
        assert unfamiliar.read_text()=='sentinel'
        unfamiliar.unlink()
        new_path.write_text(good.replace('  rm -- "$alias_log"','  rm -- "$alias_log"\n  exit 1'))
        self.run(self.manager,'install',new_path,code=1)
        assert self.persisted.read_text()==mapped1 and alias_boot.read_text()==mapped2 and alias_log.resolve()==alias_boot
        assert {n:(self.installed/n).read_bytes() for n in runtime}==runtime
        new_path.write_text(good)
        result=self.run(self.manager,'install',new_path)
        assert 'installed' in result and 'recovery packages saved' in result
        assert self.persisted.read_text()==good and self.log.resolve()==self.persisted
        assert not alias_boot.exists() and not alias_log.is_symlink()
        backups=list(self.persisted.parent.parent.glob('file-station-upgrade-backup.*'))
        assert any((b/'canonical-beta1.plg').read_text()==mapped1 and
                   (b/'numbered-beta2.plg').read_text()==mapped2 for b in backups)
        assert len(list(self.persisted.parent.glob('*.plg')))==1
        self.log.unlink()
        shutil.rmtree(self.installed)
        assert 'installed' in self.run(self.manager,'install',self.persisted)
        assert 'beta4/station.js' in self.page('Tools/UFSFileStation')
        assert 'removed' in self.run(self.manager,'remove',self.src.name)
        assert not self.persisted.exists() and not self.installed.exists()
        assert all(b.is_dir() for b in backups)
        self.src.write_text(mapped2)
        assert 'installed' in self.run(self.manager,'install',self.src)
        assert {n:(self.installed/n).read_bytes() for n in runtime}==runtime
        assert len(list(self.persisted.parent.glob('*.plg')))==1
        print('PASS: split reproduced through original packages, Beta 3 refusal, numbered input refusal, mismatched PLG and extra registrations refused, rollback after injected migration failure, Beta 4 migration + boot + remove + canonical Beta 2 recovery')

    def scoped(self,op,**fields):
        return json.loads(self.run(self.scope_runner,'POST',json.dumps(dict(op=op,csrf_token=CSRF,**fields))))

    def read_control(self,mode,**fields):
        assert mode in ('edit','read','jobs')
        return self.run(self.control,json.dumps(dict(mode=mode,**fields)))

    def page(self, name, p='/mnt'):
        return self.run(self.render,name,p)


if __name__=='__main__':
    build.build(ROOT/'dist')
    h=Host();h.install()
    assert '/Tools/UFSFileStation' in h.page('Tools')
    assert 'data-context=' in h.page('Tools/UFSFileStation')
    assert 'function doActions' in h.page('Tools/Browse',SAMPLE)
    assert 'deviceFileContextMenu' in h.page('list',SAMPLE)
    print('PASS: stock PageBuilder, Tools entry, page rendering and native Browse fixture')
    assert h.read_control('jobs')=='[]' and h.read_control('read')==''
    assert h.read_control('edit',file=SAMPLE+'/'+SPECIAL)==CONTENT
    print('PASS: stock Control.php read / jobs / text read against synthetic state')
    h.scope_tests()
    h.uninstall()
    h=Host();h.upgrade()
    h=Host();h.split_upgrade()
