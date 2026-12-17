#!/usr/bin/env python3
"""Deterministic, dependency-free build of an offline, human-readable Unraid PLG."""
import hashlib
import pathlib
import sys
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'plugin'
VERSION = '2026.12.17-beta.1'
NAME = 'unraid-file-station'
INSTALL = '/usr/local/emhttp/plugins/' + NAME
PARTS = ['model', 'adapter', 'bridge', 'shell', 'view', 'panels', 'commands', 'events']


def asset(name):
    text = (SOURCE / name).read_text(encoding='utf-8').replace('__VERSION__', VERSION)
    return text.strip() + '\n'


def sha(data):
    return hashlib.sha256(data.encode('utf-8')).hexdigest()


def files():
    js = '(() => {\n"use strict";\n'
    for part in PARTS:
        js += '\n// ---- ' + part + '.js ----\n' + asset(part + '.js')
    js += '\n})();\n'
    return {'README.md': asset('README.md'), 'station.css': asset('station.css'),
            'station.js': js, 'UFSFileStation.page': asset('UFSFileStation.page')}


def build(out):
    out.mkdir(parents=True, exist_ok=True)
    payload = files()
    license_text = (ROOT / 'LICENSE').read_text(encoding='utf-8').strip()
    assert '--' not in license_text
    for text in payload.values():
        assert ']]>' not in text and '\r' not in text
    xml = f'''<?xml version="1.0" encoding="UTF-8"?>
<!--
{license_text}
-->
<PLUGIN name="{NAME}" author="nukewarrior" version="{VERSION}"
        icon="folder-open" launch="Tools/UFSFileStation" min="7.4.1" max="7.4.1">
<CHANGES>File Station 7.4.1 beta 1. Offline, UI only. Native confirmation required for changes.</CHANGES>
<FILE Run="/bin/sh"><INLINE><![CDATA[
set -eu
dir={INSTALL}
[ ! -L "$dir" ] || exit 1
if [ ! -e "$dir" ]; then mkdir -m 0755 "$dir"; fi
[ -d "$dir" ] || exit 1
for file in .incoming {' '.join(payload)}; do
  if [ -e "$dir/$file" ] || [ -L "$dir/$file" ]; then
    echo 'File Station: install target already exists. Refusing to overwrite.'
    exit 1
  fi
done
mkdir -m 0700 "$dir/.incoming"
]]></INLINE></FILE>
'''
    for name, data in payload.items():
        xml += (f'<FILE Name="{INSTALL}/.incoming/{name}" Mode="0644">\n'
                f'<SHA256>{sha(data)}</SHA256>\n'
                f'<INLINE><![CDATA[\n{data}]]></INLINE>\n</FILE>\n')
    checks = ''.join(f'{sha(data)}  {name}\n' for name, data in payload.items())
    xml += f'''<FILE Run="/bin/sh"><INLINE><![CDATA[
set -eu
cd {INSTALL}/.incoming
if ! sha256sum -c - <<'UFS_CHECKS'
{checks}UFS_CHECKS
then
  echo 'File Station: integrity check failed. Entry not enabled.'
  rm -f -- {' '.join(payload)}
  cd ..
  rmdir .incoming
  exit 1
fi
# The .page is the last item. WebGUI cannot discover it before verification.
for file in {' '.join(payload)}; do
  mv -n -- "$file" "../$file"
  [ ! -e "$file" ] || exit 1
done
cd ..
rmdir .incoming
echo 'File Station: Tools > File Station'
]]></INLINE></FILE>
<FILE Run="/bin/sh" Method="remove"><INLINE><![CDATA[
set -eu
dir={INSTALL}
[ ! -L "$dir" ] || exit 1
if [ -d "$dir" ]; then
  for file in {' '.join(reversed(payload))}; do
    rm -f -- "$dir/$file"
  done
  rmdir -- "$dir" 2>/dev/null || echo 'File Station: kept non-empty plugin directory.'
fi
]]></INLINE></FILE>
</PLUGIN>
'''
    root = ET.fromstring(xml)
    for entry in root.findall('FILE[@Name]'):
        data = entry.findtext('INLINE').strip() + '\n'
        assert sha(data) == entry.findtext('SHA256')
    file = out / (NAME + '.plg')
    file.write_bytes(xml.encode('utf-8'))
    manifest = f'{sha(xml)}  {file.name}\n'
    (out / 'SHA256SUMS').write_bytes(manifest.encode('ascii'))
    print(manifest, end='')


if __name__ == '__main__':
    build(pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'dist')
