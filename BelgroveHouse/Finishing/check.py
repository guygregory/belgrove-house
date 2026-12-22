"""Check a standalone Belgrove House release. Only --write changes files."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit, unquote
import struct
import gzip
import hashlib
import json
import re
import math

ROOT = Path(__file__).resolve().parents[2]
NATIVE = ROOT / 'BelgroveHouse'
DOCS = ROOT / 'docs'
ASSETS = DOCS / 'assets'
MASTER = NATIVE / 'Belgrove_House.blend'
VIEWS = ('entrance', 'tube', 'walkway', 'garden', 'office', 'rooftop')
EXPECTED = ['sunrise', 'junction', 'reverse', 'roof', 'garden', 'gallery', 'office', 'void',
            'foyer', 'terrace']
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--write', action='store_true', help='Refresh both manifests after intentional edits')
args = parser.parse_args()


def check(test, message):
    if not test:
        raise SystemExit(f'Check failed. {message}')


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def exact(path):
    rel = path.resolve().relative_to(ROOT)
    folder = ROOT
    for name in rel.parts:
        check(name in {p.name for p in folder.iterdir()}, f'Check filename case in {rel}')
        folder /= name
    return folder


def read(name):
    return json.loads(exact(ASSETS / name).read_text('utf8'))


def files(folder):
    return sorted((f for f in folder.rglob('*') if f.is_file() and
                   not any(c in ('__pycache__', '.DS_Store', 'Thumbs.db', 'Renders') for c in f.parts)
                   and not re.search(r'\.blend(?:\d+|@)$', f.name)),
                  key=lambda f: f.as_posix())


def manifest(folder, name, entries):
    dest = folder / name
    content = ''.join(digest(f) + '  ' + f.relative_to(folder).as_posix() + '\n'
                      for f in sorted(entries) if f != dest)
    if args.write:
        dest.write_bytes(content.encode('utf-8'))
    else:
        check(dest.is_file(), f'Missing {name}')
        current = dest.read_text('utf8')
        if current != content:
            changed = set(content.splitlines()) ^ set(current.splitlines())
            check(False, f'{name} differs. Check ' + ', '.join(sorted({s[66:] for s in changed})[:10]))
    print(name, len(content.splitlines()), 'verified entries')


def check_links(path):
    text = path.read_text('utf8')
    if path.suffix == '.md':
        links = re.findall(r'\]\(([^)\s]+)\)', text)
    elif path.suffix == '.html':
        links = re.findall(r'(?:src|href)="(.*?)"', text)
    elif path.suffix == '.js':
        links = re.findall(r'''(?:from\s+|import\(|new URL\()['"](\.[^'"]+\.js)['"]''', text)
    else:
        return
    for link in links:
        u = urlsplit(link)
        if u.scheme or not u.path:
            continue
        check(not u.path.startswith('/'), f'Absolute URL in {path.name}')
        file = path.parent / unquote(u.path)
        if args.write and file.resolve() in {NATIVE / 'SHA256SUMS.txt', ROOT / 'SHA256SUMS'}:
            continue
        exact(file)


def packet(name, info):
    path = exact(ASSETS / (name + '.bin.gzdata'))
    check(path.stat().st_size == info['bytes'], f'{name} length')
    check(digest(path).startswith(info['hash']), f'{name} version')
    with gzip.open(path, 'rb') as g:
        n = struct.unpack('<I', g.read(4))[0]
        groups = json.loads(g.read(n))
        expected = 4 + n
        for entry in groups:
            v, i = entry['vertices'], entry['indices']
            expected += v * (20 if entry.get('uv') else 16) + i * (4 if v >= 65536 else 2)
            check(entry['bands'][-1] * 3 == i, f'{name} draw count')
            check(entry['bands'] == sorted(entry['bands']), f'{name} detail bands')
        while g.read(1024 * 1024):
            pass
        check(g.tell() == expected == info['unpacked'], f'{name} unpacked size')
    return groups


def tour():
    t = read('tour.json')
    check(t['rate'] == 25 and t['frames'] == 848 and t['sensor'] == 36, 'Frame count, rate or sensor')
    check(t['cuts'] == list(map(list, zip([0, 56, 89, 136, 194, 213, 255, 290, 362, 501], EXPECTED))),
          'Unexpected timeline markers')
    check(set(t['tracks']) == set(EXPECTED), 'Shot list')
    check(tuple(t['views']) == VIEWS, 'Saved camera order')
    nav = exact(DOCS / 'index.html').read_text('utf8')
    check(tuple(re.findall(r'<button data-view="([^"]+)"', nav)) == VIEWS, 'View buttons or keyboard order')
    check(len(t['surfaces']) < 1024, 'Material table exceeds packing limit')
    finishes = {m['name']: m for m in t['surfaces']}
    for name in ('Belgrove | north light box', 'West | patinated planters'):
        m = finishes[name]
        check(m['emit'] == 0 and m['metal'] == 0 and m['rough'] >= .8, f'Expected a matte finish on {name}')
    curves = read('grade.json')
    limits = read('limits.json')
    count = 0
    for key, track in t['tracks'].items():
        check(len(limits[key]) == len(track['poses']), f'{key} camera clearances')
        check(len(curves[key]) == 33, f'{key} colour curve')
        count += len(track['poses'])
        for pose in track['poses']:
            check(len(pose) == 8 and all(math.isfinite(n) for n in pose), f'{key} malformed camera')
            check(abs(sum(v*v for v in pose[3:7]) - 1) < 1e-5 and pose[7] > 0, f'{key} lens or rotation')
    check(count == 767, 'Incomplete camera data')
    entries = [item for k, meta in t['packages'].items() for item in packet(k, meta)]
    hotel = [e for e in entries if e['group'] == 'hotel']
    check(len(hotel) == 1 and 'instances' not in hotel[0] and len(set(hotel[0]['bands'])) == 1,
          'The hotel must be one static mesh at all quality levels')
    check(set(limits['views']) == set(VIEWS), 'View clearances')
    print('Checked', count, 'camera samples and', len(entries), 'draw groups')


def main():
    check(exact(MASTER).stat().st_size > 1000000, 'Fetch the editable model with git lfs pull')
    check((DOCS / 'CNAME').read_text('ascii').strip() == 'belgrove.guygregory.com', 'CNAME')
    check((DOCS / '.nojekyll').is_file(), 'Missing .nojekyll')
    check(digest(DOCS / 'credits.txt') == digest(NATIVE / 'Publication_Credits.txt'), 'Credit copies differ')
    check(digest(ASSETS / 'microsoft.png') == digest(NATIVE / 'Assets/Microsoft-logo_rgb_c-wht.png'),
          'Artwork differs from the supplied PNG')
    check(digest(ASSETS / 'soundtrack.m4a') ==
          '2ab5f4cecd98a21536f05eeff56d1d958f4c4cee2831f2b73ce19165c66ed044', 'Original audio hash')
    for n in (*VIEWS, 'aerial'):
        exact(ASSETS / (n + '-still.webp'))
    for n in ('light.bin.gzdata', 'shelter.png', 'finishes.webp', 'finishes-hd.webp', 'evening.webp',
              'normals.webp', 'sky.webp', 'soundtrack.ogg', 'reflections.webp', 'grade.json'):
        exact(ASSETS / n)
    tour()
    web = files(DOCS)
    total = sum(x.stat().st_size for x in web)
    check(total < 1000000000, 'Website exceeds the GitHub Pages size limit')
    for f in web:
        with f.open('rb') as stream:
            check(not stream.read(80).startswith(b'version https://git-lfs.github.com/'), f'LFS pointer in {f.name}')
    for f in [*web, *files(NATIVE), ROOT / 'README.md']:
        check(f == MASTER or f.stat().st_size < 100 * 1024 * 1024, f'Large ordinary Git object {f.name}')
        check(f.suffix.lower() not in {'.mp4', '.mov', '.ttf', '.otf', '.zip', '.pptx', '.pdb', '.raw'},
              f'Unexpected source or cache file {f.name}')
        if f.suffix.lower() in {'.md', '.js', '.py', '.html', '.txt', '.csv', '.json', '.css'}:
            check(not re.search(r'(?i)[a-z]:[\\/]users[\\/]|file:[/]{3}', f.read_text('utf8')),
                  f'Check workstation paths in {f.name}')
            if 'vendor' not in f.parts and 'licenses' not in f.parts:
                check_links(f)
    print(len(web), 'site files,', f'{total / 1e6:.2f} MB', 'including stills and alternate audio')
    manifest(NATIVE, 'SHA256SUMS.txt', files(NATIVE))
    manifest(ROOT, 'SHA256SUMS', [*files(NATIVE), *web, ROOT / 'README.md',
                                  ROOT / '.gitattributes', ROOT / '.gitignore'])


if __name__ == '__main__':
    main()
