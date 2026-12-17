#!/usr/bin/env python3
"""Deterministic, dependency-free offline PLG for Unraid 7.4.1."""
import hashlib
import pathlib
import sys
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'plugin'
VERSION = '2026.12.17-beta.2'
NAME = 'unraid-file-station'
INSTALL = '/usr/local/emhttp/plugins/' + NAME
REGISTRATION = '/var/log/plugins/' + NAME + '.plg'
PERSISTED = '/boot/config/plugins/' + NAME + '.plg'
ASSET_DIR = 'beta2'
PARTS = ['model', 'adapter', 'bridge', 'shell', 'view', 'panels', 'commands', 'events']

# Official Beta 1 installation artifacts from the parent change. Never adopt
# or replace files just because they happen to have the same names.
BETA1 = {
    'README.md':'cd2ace20faefc64b525129ab81de10f816d315793f25fc2047ceac693f1bcca8',
    'station.css':'48db929ac8f78aa98b0a1107ee7946e928f848fd98768f35ced99dabffc56a98',
    'station.js':'dc1dab3bc6502fc5ef521d376449cabfd105a3744bc2c3ab4e9732c19ef82e2c',
    'UFSFileStation.page':'7e465760e08763076cdbefdc23d315e5a5ff11991924640edfe6d2347ef3d0de',
}
LEGACY_PLG_SHA = '84a3b43446a3e29555218de86dc18630219c4379732ae22c4288ce86f1817d42'


def asset(name):
    text=(SOURCE/name).read_text(encoding='utf-8').replace('__VERSION__',VERSION)
    return text.strip()+'\n'


def sha(data):
    return hashlib.sha256(data.encode('utf-8')).hexdigest()


def files():
    js='(() => {\n"use strict";\n'
    for part in PARTS:
        js+='\n// ---- '+part+'.js ----\n'+asset(part+'.js')
    js+='\n})();\n'
    return {
        'README.md':asset('README.md'),
        ASSET_DIR+'/station.css':asset('station.css'),
        ASSET_DIR+'/station.js':js,
        ASSET_DIR+'/scope.php':asset('scope.php'),
        'UFSFileStation.page':asset('UFSFileStation.page'),
    }


def manifest(items):
    return ''.join(f'{digest}  {name}\n' for name,digest in items.items())


def install_script(payload):
    files2=' '.join(payload)
    prior=' '.join(BETA1)
    programs=' '.join(p for p in payload if p.startswith(ASSET_DIR+'/'))
    inline=''
    for i,(name,data) in enumerate(payload.items(),1):
        delim=f'UFS_FILE_BETA2_{i}'
        assert delim not in data.splitlines()
        inline+=f'cat > "$stage/{name}" <<\'{delim}\'\n{data}{delim}\n'
    return f'''
set -eu
umask 022
dir={INSTALL}
registration={REGISTRATION}
persisted={PERSISTED}
fail() {{ printf '%s\\n' "$1"; exit 1; }}
absent() {{ [ ! -e "$1" ] && [ ! -L "$1" ]; }}
known1=no
if [ -L "$dir" ] || {{ [ -e "$dir" ] && [ ! -d "$dir" ]; }}; then
  fail 'File Station: install directory is not a regular directory.'
fi
absent "$dir/{ASSET_DIR}" || fail 'File Station: Beta 2 assets already exist. Refusing to overwrite.'
for item in .incoming {prior}; do
  if ! absent "$dir/$item"; then known1=yes; break; fi
done
if [ "$known1" = yes ]; then
  [ -L "$registration" ] && [ "$(readlink "$registration")" = "$persisted" ] &&
    [ -f "$persisted" ] && [ ! -L "$persisted" ] &&
    grep -Fq 'version="2026.12.17-beta.1"' "$persisted" &&
    absent "$dir/.incoming" || fail 'File Station: unrecognized existing install. Refusing to overwrite.'
  for item in {prior}; do
    [ -f "$dir/$item" ] && [ ! -L "$dir/$item" ] ||
      fail 'File Station: previous install is missing a verified asset. Refusing to overwrite.'
  done
  if ! (cd "$dir" && sha256sum --status -c - <<'UFS_LEGACY'
{manifest(BETA1)}UFS_LEGACY
  ); then fail 'File Station: previous version assets do not match Beta 1. Refusing to overwrite.'; fi
fi

if [ ! -d "$dir" ]; then mkdir -m 0755 "$dir"; fi
stage=$(mktemp -d "$dir/.beta2-incoming.XXXXXX")
activated=no
assets_moved=no
changing=no
finish() {{
  status=$?
  trap - EXIT HUP INT TERM
  set +e
  if [ "$activated" != yes ]; then
    if [ "$changing" = yes ]; then
      if [ "$known1" = yes ]; then
        for item in {prior}; do
          if [ -f "$stage/previous/$item" ]; then mv -T -- "$stage/previous/$item" "$dir/$item"; fi
        done
      else
        rm -f -- "$dir/UFSFileStation.page" "$dir/README.md"
      fi
    fi
    if [ "$assets_moved" = yes ]; then
      (cd "$dir" && rm -f -- {programs})
      rmdir -- "$dir/{ASSET_DIR}"
    fi
  fi
  (cd "$stage" && rm -f -- {files2})
  for item in {prior}; do rm -f -- "$stage/previous/$item"; done
  rmdir -- "$stage/previous" "$stage/{ASSET_DIR}" "$stage" 2>/dev/null
  if [ "$activated" != yes ]; then rmdir -- "$dir" 2>/dev/null; fi
  exit "$status"
}}
trap finish EXIT
trap 'exit 1' HUP INT TERM
mkdir -m 0755 "$stage/{ASSET_DIR}"
{inline}if ! (cd "$stage" && sha256sum -c - <<'UFS_CHECKS'
{manifest({name:sha(data) for name,data in payload.items()})}UFS_CHECKS
); then fail 'File Station: integrity check failed. No assets activated.'; fi
if [ "$known1" = yes ]; then
  mkdir -m 0700 "$stage/previous"
  for item in {prior}; do cp -p -- "$dir/$item" "$stage/previous/$item"; done
else
  for item in {prior}; do absent "$dir/$item" || fail 'File Station: new install target already exists.'; done
fi
# Publish the new versioned resources first. Only the last rename changes
# the WebGUI entry. Nothing outside this specific plugin directory is changed.
mv -nT -- "$stage/{ASSET_DIR}" "$dir/{ASSET_DIR}"
absent "$stage/{ASSET_DIR}" || fail 'File Station: asset directory collision.'
assets_moved=yes
changing=yes
mv -T -- "$stage/README.md" "$dir/README.md"
mv -T -- "$stage/UFSFileStation.page" "$dir/UFSFileStation.page"
if [ "$known1" = yes ]; then rm -f -- "$dir/station.css" "$dir/station.js"; fi
activated=yes
echo 'File Station: Tools > File Station'
'''


def remove_script(payload):
    all_files=' '.join(payload)
    return f'''
set -eu
dir={INSTALL}
[ ! -L "$dir" ] || exit 1
[ ! -L "$dir/{ASSET_DIR}" ] || exit 1
if [ -d "$dir" ]; then
  cd "$dir"
  while read -r digest item; do
    if [ ! -e "$item" ] && [ ! -L "$item" ]; then continue; fi
    if [ -L "$item" ] || [ ! -f "$item" ] ||
      ! printf '%s  %s\\n' "$digest" "$item" | sha256sum --status -c -; then
      echo 'File Station: unrecognized asset; refusing to remove it.'
      exit 1
    fi
  done <<'UFS_REMOVE'
{manifest({name:sha(data) for name,data in payload.items()})}UFS_REMOVE
  rm -f -- UFSFileStation.page
  rm -f -- {all_files}
  rmdir -- "{ASSET_DIR}" 2>/dev/null || :
  cd ..
  rmdir -- "$dir" 2>/dev/null || echo 'File Station: kept non-empty plugin directory.'
fi
'''


def build(out):
    out.mkdir(parents=True,exist_ok=True)
    payload=files()
    license_text=(ROOT/'LICENSE').read_text(encoding='utf-8').strip()
    assert '--' not in license_text
    install,remove=install_script(payload),remove_script(payload)
    assert all(']]>' not in text and '\r' not in text for text in (install,remove))
    xml=f'''<?xml version="1.0" encoding="UTF-8"?>
<!--
{license_text}
-->
<PLUGIN name="{NAME}" author="nukewarrior" version="{VERSION}"
        icon="folder-open" launch="Tools/UFSFileStation" min="7.4.1" max="7.4.1">
<CHANGES>File Station 7.4.1 Beta 2. User shares only. Local install or upgrade from verified Beta 1.</CHANGES>
<FILE Run="/bin/sh"><INLINE><![CDATA[
{install.strip()}
]]></INLINE></FILE>
<FILE Run="/bin/sh" Method="remove"><INLINE><![CDATA[
{remove.strip()}
]]></INLINE></FILE>
</PLUGIN>
'''
    assert ET.fromstring(xml).findtext('FILE/INLINE').strip()==install.strip()
    file=out/(NAME+'.plg')
    file.write_bytes(xml.encode('utf-8'))
    text=f'{sha(xml)}  {file.name}\n'
    (out/'SHA256SUMS').write_bytes(text.encode('ascii'))
    print(text,end='')


if __name__=='__main__':
    build(pathlib.Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/'dist')
