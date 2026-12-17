#!/usr/bin/env python3
"""Build the self-contained single-registration PLG. No network or dependencies."""
import hashlib, json, pathlib, re, sys
import xml.etree.ElementTree as ET
ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = ROOT/'plugin'
VERSION='2026.12.17-beta.5'
BETA=5
NAME='unraid-file-station'
INSTALL='/usr/local/emhttp/plugins/'+NAME
REGISTRATION='/var/log/plugins/'+NAME+'.plg'
PERSISTED='/boot/config/plugins/'+NAME+'.plg'
ASSET_DIR='beta5'
PARTS=['model','adapter','bridge','shell','view','panels','commands','events']
ZERO='0'*64

def sha(text): return hashlib.sha256(text.encode('utf-8')).hexdigest()
def asset(name):
    return (SOURCE/name).read_text(encoding='utf-8').replace('__VERSION__',VERSION).replace('__ASSETS__',ASSET_DIR).replace('__BETA__',str(BETA)).strip()+'\n'
def files():
    js='(() => {\n"use strict";\n'+''.join('\n// ---- '+p+'.js ----\n'+asset(p+'.js') for p in PARTS)+'\n})();\n'
    return {'README.md':asset('README.md'),ASSET_DIR+'/station.css':asset('station.css'),
        ASSET_DIR+'/station.js':js,ASSET_DIR+'/scope.php':asset('scope.php'),'UFSFileStation.page':asset('UFSFileStation.page')}
def manifest(items): return ''.join(f'{v}  {k}\n' for k,v in items.items())
def history(): return json.loads((ROOT/'scripts/upgrade-history.json').read_text())
def install_script(payload,records):
    valid_path=r'(?:README\.md|UFSFileStation\.page|(?:beta[1-9][0-9]*/)?(?:station\.(?:js|css)|scope\.php))'
    assert all(re.fullmatch(r'[1-9][0-9]*',n) and int(n)<BETA and re.fullmatch(r'[0-9a-f]{64}',x['package'])
       and len(x['assets'])>=4 and all(re.fullmatch(valid_path,p) and re.fullmatch(r'[0-9a-f]{64}',h) for p,h in x['assets'].items()) for n,x in records.items())
    assert len({x['package'] for x in records.values()})==len(records)
    # Stock plugin manager compares version strings lexicographically.
    assert all(x['version'] < VERSION for x in records.values()), 'Release version must increase under stock strcmp'
    inline=''
    for i,(name,data) in enumerate(payload.items(),1):
        delim=f'UFS_ASSET_{i}'
        assert delim not in data.splitlines()
        inline+=f'cat > "$stage/{name}" <<\'{delim}\'\n{data}{delim}\n'
    keys={
       'INSTALL':INSTALL,'REGISTRATION':REGISTRATION,'PERSISTED':PERSISTED,'ASSETS':ASSET_DIR,'SELF':ZERO,'ZERO':ZERO,
       'IDENTIFY':'\n'.join(f"    {x['package']}) echo {n};;" for n,x in records.items()),
       'PATHS':'\n'.join(f"    {n}) echo '{' '.join(x['assets'])}';;" for n,x in records.items()),
       'VERIFY':'\n'.join(f"    {n}) sha256sum --status -c - <<'UFS_LEGACY_{n}'\n{manifest(x['assets'])}UFS_LEGACY_{n}\n    ;;" for n,x in records.items()),
       'ALLPATHS':' '.join(sorted({p for x in records.values() for p in x['assets']}|set(payload))),
       'NEWPATHS':' '.join(payload),'PROGRAMS':' '.join(p for p in payload if '/' in p),'INLINE':inline,
       'CHECKS':manifest({p:sha(v) for p,v in payload.items()})}
    return re.sub(r'@@([A-Z]+)@@',lambda m:keys[m[1]],(ROOT/'scripts/install.sh.in').read_text())

def remove_script(payload):
    sums=manifest({p:sha(v) for p,v in payload.items()})
    return f"""set -eu
dir={INSTALL}
[ ! -L "$dir" ] && [ ! -L "$dir/{ASSET_DIR}" ] || exit 1
if [ -d "$dir" ]; then
 cd "$dir"
 while read -r digest item; do
  if [ ! -e "$item" ] && [ ! -L "$item" ]; then continue; fi
  if [ -L "$item" ] || [ ! -f "$item" ] || ! printf '%s  %s\\n' "$digest" "$item" | sha256sum --status -c -; then
    echo 'File Station: unrecognized asset; refusing to remove it.'; exit 1
  fi
 done <<'UFS_REMOVE'
{sums}UFS_REMOVE
 rm -f -- UFSFileStation.page {' '.join(payload)}
 rmdir -- {ASSET_DIR} 2>/dev/null || :
 cd ..
 rmdir -- "$dir" 2>/dev/null || echo 'File Station: kept non-empty plugin directory.'
fi"""

def seal(xml):
    # Boot with no live registration is allowed only for this exact package.
    needle='\nself_hash='+ZERO+'\n'
    assert xml.count(needle)==1
    return xml.replace(needle,'\nself_hash='+sha(xml)+'\n')

def render(records=None):
    payload=files();records=history() if records is None else records
    lic=(ROOT/'LICENSE').read_text().strip()
    install=install_script(payload,records).strip();remove=remove_script(payload).strip()
    assert '--' not in lic and not any(']]>' in x or '\r' in x for x in (install,remove))
    xml=f'''<?xml version="1.0" encoding="UTF-8"?>
<!--
{lic}
-->
<PLUGIN name="{NAME}" author="nukewarrior" version="{VERSION}"
        icon="folder-open" launch="Tools/UFSFileStation" min="7.4.1" max="7.4.1">
<CHANGES>File Station 7.4.1 Beta {BETA}: fixed identity, in-place upgrade and verified legacy migration.</CHANGES>
<FILE Run="/bin/sh"><INLINE><![CDATA[
{install}
]]></INLINE></FILE>
<FILE Run="/bin/sh" Method="remove"><INLINE><![CDATA[
{remove}
]]></INLINE></FILE>
</PLUGIN>
'''
    assert ET.fromstring(xml).findtext('FILE/INLINE').strip()==install
    return seal(xml)

def build(out):
    out.mkdir(parents=True,exist_ok=True)
    xml=render();p=out/(NAME+'.plg');p.write_bytes(xml.encode())
    sums=f'{sha(xml)}  {p.name}\n';(out/'SHA256SUMS').write_bytes(sums.encode())
    print(sums,end='')

if __name__=='__main__': build(pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/'dist')
