"""Offline build checks. Requires Python 3.9+, PHP CLI and node; no server."""
from pathlib import Path
import hashlib, os, re, subprocess, sys, tempfile
import xml.etree.ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'scripts'))
import build

def test():
    with tempfile.TemporaryDirectory(prefix='ufs-pkg-') as d:
        tmp=Path(d)
        build.build(tmp/'a')
        build.build(tmp/'b')
        name=build.NAME+'.plg'
        data=(tmp/'a'/name).read_bytes()
        assert data==(tmp/'b'/name).read_bytes() and len(data)<500_000
        checksum=hashlib.sha256(data).hexdigest()
        assert (tmp/'a/SHA256SUMS').read_text()==f'{checksum}  {name}\n'
        root=ET.fromstring(data)
        assert root.tag=='PLUGIN' and root.get('name')==build.NAME
        assert root.get('launch')=='Tools/UFSFileStation' and root.get('min')==root.get('max')=='7.4.1'
        assert not root.get('pluginURL') and not root.findall('.//URL')
        payload=build.files()
        assert list(payload)==['README.md','beta4/station.css','beta4/station.js','beta4/scope.php','UFSFileStation.page']
        assert len(root.findall('FILE'))==2 and root.findall('FILE')[1].get('Method')=='remove'
        script=root.findtext('FILE/INLINE')
        for i,(name,asset) in enumerate(payload.items(),1):
            pre=f'''cat > "$stage/{name}" <<'UFS_FILE_BETA2_{i}'\n'''
            assert script.split(pre,1)[1].split(f'UFS_FILE_BETA2_{i}\n',1)[0]==asset
            assert build.sha(asset)+'  '+name in script
            (tmp/Path(name).name).write_text(asset)
        for node in root.findall('FILE'):
            if node.get('Name'):
                fn=Path(node.get('Name')).name
                asset=node.findtext('INLINE').strip()+'\n'
                assert payload[fn]==asset and build.sha(asset)==node.findtext('SHA256')
                assert node.get('Mode')=='0644'
                (tmp/fn).write_text(asset)
            else:
                assert node.get('Run')=='/bin/sh'
                script=node.findtext('INLINE').strip()
                assert 'curl' not in script and 'wget' not in script and 'rm -r' not in script
                subprocess.run(['sh','-n'],input=script.encode(),check=True)
        page=payload['UFSFileStation.page']
        js=payload['beta4/station.js']
        assert page.startswith('Menu="WebGui"') and not re.search(r'(?im)^nchan=',page)
        assert 'UFSFileStation' not in js and 'document.cookie' not in js
        assert not any(s in js for s in ['new WebSocket','new EventSource','new NchanSubscriber','new Function(',
            'sessionStorage','<iframe','eval(','document.write(','setInterval(readTasks','openTerminal('])
        assert not any(s in data for s in [b'__VERSION__',b'http://',b'https://',b'@import ',b'ufs-test-only',b'/mnt/user/Lab'])
        assert set(re.findall(r"\bcontrol\('(\w+)'",js))=={'read','jobs','edit','calc'}
        subprocess.run([os.environ.get('PHP','php'),'-l',str(tmp/'UFSFileStation.page')],check=True)
        subprocess.run([os.environ.get('PHP','php'),'-l',str(tmp/'scope.php')],check=True)
        subprocess.run(['node','--check',str(tmp/'station.js')],check=True)
        print('PASS: deterministic build, XML, asset digests, scoped installer, shell, PHP, JS and read-mode allowlist')

if __name__=='__main__':test()
