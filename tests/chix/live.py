"""Exercise the built Chix images against disposable LinuxServer containers on a GitHub runner."""
import concurrent.futures
import json
import os
import re
from pathlib import Path
import secrets
import struct
import subprocess
import sys
import tempfile
import time
from urllib import request, parse, error

if os.getenv('GITHUB_ACTIONS') != 'true' or not __debug__:
    raise SystemExit('Run only on a fresh GitHub-hosted CI runner with assertions enabled.')
base = Path(tempfile.mkdtemp(prefix='chix-live-', dir=os.environ['RUNNER_TEMP']))
media = base / 'media'
ports = {'radarr': 7878, 'sonarr': 8989, 'bazarr': 6767}
digests = {
    'radarr': '07d984c203ea7f124d7382cf8155b3a84737f2d7877447259c9d20b69702d994',
    'bazarr': 'eadd15749fabef3d6a8e4c65488bf71ee4df82e16c8bc7a030abedb0078d3fdb',
    'sonarr': 'b1741c12b620ed9345bafd5b0266c28ac8c44b46a3ee8548ab0f15c501d54156',
}
keys = {name: secrets.token_hex(16) for name in ports}
origin = 'http://127.0.0.1:16869'
project = 'live' + secrets.token_hex(5)
dc = ['docker', 'compose', '-p', project, '-f', 'compose.chix.yml']
os.environ.update(AUTH='off', WEBUI_PORT='127.0.0.1:16869', CHIX_ACCESS='rw',
                  PUID=str(os.getuid()), PGID=str(os.getgid()), CHIX_MEDIA=str(media),
                  CHIX_CONFIG=str(base/'app'), CHIX_BACKUPS=str(base/'backup'))
for name in ['media', 'app', 'backup', *ports]:
    (base / name).mkdir()


def run(*cmd):
    subprocess.run(cmd, check=True)


def service(name):
    return f'http://{project}-{name}:{ports[name]}'


def start(name):
    cfg = base / name
    port = ports[name]
    if name == 'bazarr':
        (cfg/'config').mkdir()
        settings = {'general': {'use_sonarr': True, 'use_radarr': True},
                    'auth': {'apikey': keys[name]}, 'analytics': {'enabled': False}}
        for kind in ['radarr', 'sonarr']:
            settings[kind] = {'ip': project+'-'+kind, 'port': ports[kind], 'apikey': keys[kind]}
        (cfg/'config/config.yaml').write_text(json.dumps(settings))
    else:
        (cfg/'config.xml').write_text(
            f'<Config><ApiKey>{keys[name]}</ApiKey><Port>{port}</Port>'
            '<LogLevel>Debug</LogLevel><BindAddress>*</BindAddress><AuthenticationMethod>Forms</AuthenticationMethod>'
            '<AnalyticsEnabled>False</AnalyticsEnabled></Config>')
    image = 'lscr.io/linuxserver/'+name+'@sha256:'+digests[name]
    run('docker', 'run', '-d', '--name', project+'-'+name, '--network', project+'_default',
        '-p', f'127.0.0.1:{port}:{port}', '-e', 'PUID', '-e', 'PGID', '-e', 'TZ=Etc/UTC',
        '-v', f'{cfg}:/config', '-v', f'{media}:/data/media', image)
    run('docker', 'image', 'inspect', '--format', '{{index .RepoDigests 0}}', image)


def api(name, path, data=None, method=None, form=False):
    headers = {'Accept': 'application/json'}
    if name == 'chix':
        url = origin + path
        headers.update({'Origin': origin, 'X-Chix': '1'})
    else:
        url = f'http://127.0.0.1:{ports[name]}/api' + ('' if name == 'bazarr' else '/v3') + path
        headers['X-Api-Key'] = keys[name]
    raw = None
    if data is not None:
        raw = (parse.urlencode(data) if form else json.dumps(data)).encode()
        headers['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
    try:
        with request.urlopen(request.Request(url, raw, headers, method=method), timeout=90) as r:
            body = r.read()
            return json.loads(body) if body and 'json' in r.headers.get_content_type() else None
    except error.HTTPError as ex:
        # Only identify the operation. Do not log request/response bodies or keys.
        action = data.get('action', '') if isinstance(data, dict) else ''
        raise RuntimeError(f'{name} {path} {action} returned {ex.code}') from None


def wait(label, fn, timeout=150):
    until = time.monotonic() + timeout
    last = 'not ready'
    while time.monotonic() < until:
        try:
            value = fn()
            if value:
                return value
        except (RuntimeError, error.URLError, ConnectionError, TimeoutError) as ex:
            last = str(ex)
        time.sleep(3)
    raise RuntimeError(f'{label} timed out: {last}')


def avi(path, seconds):
    # Raw, uncompressed black frames in an AVI fixture. No source media or encoder.
    def chunk(tag, data):
        return tag + struct.pack('<I', len(data)) + data
    size = 64 * 64 * 3
    rate = 16000
    main = struct.pack('<14I', 1000000, size+rate*2, 0, 0, seconds, 0, 2, size, 64, 64, 0, 0, 0, 0)
    stream = struct.pack('<4s4sIHH8I4h', b'vids', b'DIB ', 0, 0, 0, 0, 1, 1, 0, seconds,
                         size, 0xffffffff, 0, 0, 0, 64, 64)
    fmt = struct.pack('<IiiHHIIiiII', 40, 64, 64, 1, 24, 0, size, 0, 0, 0, 0)
    # Some scanners require both video and audio. Add raw silence.
    audio = struct.pack('<4s4sIHH8I4h', b'auds', bytes(4), 0, 0, 0, 0, 2, rate*2, 0,
                        seconds*rate, rate*2, 0xffffffff, 2, 0, 0, 0, 0)
    pcm = struct.pack('<HHIIHH', 1, 1, rate, rate*2, 2, 16)
    header = chunk(b'LIST', b'hdrl' + chunk(b'avih', main) +
                   chunk(b'LIST', b'strl' + chunk(b'strh', stream) + chunk(b'strf', fmt)) +
                   chunk(b'LIST', b'strl' + chunk(b'strh', audio) + chunk(b'strf', pcm)))
    frame = chunk(b'00db', bytes(size)) + chunk(b'01wb', bytes(rate*2))
    length = len(frame) * seconds
    with path.open('xb') as f:
        f.write(b'RIFF' + struct.pack('<I', len(header)+length+16) + b'AVI ' + header)
        f.write(b'LIST' + struct.pack('<I', length+4) + b'movi')
        for _ in range(seconds):
            f.write(frame)


def seed(name):
    movie = name == 'radarr'
    kind = 'movie' if movie else 'series'
    root = 'movies' if movie else 'tv'
    title = 'The Matrix (1999)' if movie else 'Breaking Bad (2008)'
    filename = 'The Matrix (1999) Bluray-1080p' if movie else 'Breaking Bad - S01E01 - Pilot HDTV-720p'
    directory = media / root / title
    directory.mkdir(parents=True)
    avi(directory / (filename+'.avi'), 8160 if movie else 3480)
    sidecar = directory / (filename+'.sv.srt')
    sidecar.write_text('1\n00:00:00,000 --> 00:00:02,000\nHej världen!\n\n')
    status = wait(name, lambda: api(name, '/system/status'))
    print(name, status['version'])
    assert not api(name, '/downloadclient') and not api(name, '/indexer')
    # Give the same file two distinct non-zero scores in the disposable Arr
    # profiles. A missing parser or a hard-coded zero must not mask a mismatch.
    custom = api(name, '/customformat', {
        'name': 'CI fixture below 1 GB', 'includeCustomFormatWhenRenaming': False,
        'specifications': [{
            'name': 'Size', 'implementation': 'SizeSpecification',
            'negate': False, 'required': False,
            'fields': [{'name': 'min', 'value': 0}, {'name': 'max', 'value': 1}]
        }]
    })
    profiles = api(name, '/qualityprofile')
    for profile, points in zip(profiles[:2], (125, 375), strict=True):
        entry = next(f for f in profile['formatItems'] if f['format'] == custom['id'])
        entry['score'] = points
        api(name, '/qualityprofile/'+str(profile['id']), profile, 'PUT')
    rootpath = '/data/media/'+root
    api(name, '/rootfolder', {'path': rootpath})
    path = rootpath+'/'+title
    if movie:
        record = wait('Radarr metadata', lambda: api(name, '/movie/lookup/tmdb?tmdbId=603'))
    else:
        lookup = wait('Sonarr metadata', lambda: api(name, '/series/lookup?term=tvdb%3A81189'))
        record = next(s for s in lookup if s['tvdbId'] == 81189)
    record.pop('id', None)
    record.update(qualityProfileId=profiles[0]['id'], path=path, rootFolderPath=rootpath,
                  monitored=False, addOptions={'searchForMovie': False} if movie else
                  {'searchForMissingEpisodes': False, 'monitor': 'none'})
    added = api(name, '/'+kind, record)
    item = added['id']
    files = '/moviefile?movieId=' if movie else '/episodefile?seriesId='
    assert added['path'].rstrip('/') == path, 'Unexpected library path'
    if not movie:
        wait('Sonarr episodes', lambda: api(name, '/episode?seriesId='+str(item)), 75)
    # New additions already start their own scan. A parallel RescanMovie
    # can insert two file records for the same path on Radarr 7.
    data = wait(name+' disk scan', lambda: api(name, files+str(item)), 75)
    expected = (directory/(filename+'.avi')).stat().st_size
    sizes = [f.get('size') for f in data]
    assert sizes == [expected], f'{name} expected one file of {expected} bytes, got {sizes}'
    print(name, 'scanned synthetic media')
    return kind, item, profiles[0]['id'], profiles[1]['id'], sidecar


def exercise(name, fixture):
    kind, item, current, target, sidecar = fixture
    api('chix', '/arr/new', {'name': name, 'type': name, 'url': service(name),
                             'api_key': keys[name]}, form=True)
    instance = next(i['id'] for i in api('chix', '/api/v1/arr') if i['name'] == name)
    revision = 0

    def control(action, **kwargs):
        return api('chix', f'/arr/{instance}/automation/control',
                   dict(action=action, revision=revision, confirmed=True, **kwargs))

    config = control('status')['panel']['config']
    local = os.environ.get('CHIX_IMAGE') == 'chix-profilarr:local'
    seeded = config['rules']
    if local:
        assert [r['baseline'] for r in seeded][:2] == (['M02', 'M03'] if name == 'radarr' else ['T02', 'T03'])
        assert not config['enabled'] and not config['scheduled'] and not config['autoReplace']
    # The profile path below uses a plain fallback; the baseline is exercised afterwards.
    config.update(enabled=True, fallback=target, bazarrUrl=service('bazarr'), sync=False, rules=[])
    revision = control('save', config=config, keys={'bazarr': keys['bazarr']})['panel']['revision']
    control('bazarr')
    row, = control('preview', fresh=True)['rows']
    print(name, 'preview', row['current'], row['target'], row['blocked'])
    assert row['current'] == current and row['target'] == target and not row['blocked']
    files = '/moviefile?movieId=' if name == 'radarr' else '/episodefile?seriesId='
    def verify_score(preview, expected):
        source, = api(name, files+str(item))
        assert preview['facts']['sizeGB'] == source['size']/1e9
        actual = (source.get('customFormatScore'), preview['facts'].get('score'))
        assert actual == (expected, expected), f'{name} Arr and Chix scores {actual}, expected {expected}'
        print(name, 'standalone Arr and Chix CF score verified', expected)

    verify_score(row, 125)
    live = lambda: api(name, f'/{kind}/{item}')['qualityProfileId']
    assert live() == current
    control('apply', choices=[row])
    assert live() == target
    row, = control('preview', fresh=True)['rows']
    verify_score(row, 375)
    control('override', choices=[dict(row, target=current)])
    assert live() == current
    restored, = control('preview', fresh=True)['rows']
    verify_score(restored, 125)
    print(name, 'preview, profile update and rollback verified')
    panel = control('backup')['panel']
    print(name, 'backup', panel['scan'])
    assert panel['scan']['failures'] == 0 and panel['scan']['files'] == 1
    version, = panel['catalog']
    assert version['language'] == 'sv'
    original = sidecar.read_bytes()
    sidecar.rename(base / (name+'.original.srt'))
    panel = control('restore', version=version['id'])['panel']
    print(name, 'restore activity', [(e['kind'], e['status']) for e in panel['events'][:4]])
    assert sidecar.read_bytes() == original
    assert not any(e['kind'] == 'sync' and e['status'] in ['retry','review'] for e in panel['events'])
    assert api(name, '/queue')['totalRecords'] == 0
    print(name, 'verified Swedish backup, restore, Bazarr rescan and empty queue')
    if local:
        config = control('status')['panel']['config']
        config['rules'] = seeded
        tier = 'movie_standard' if name == 'radarr' else 'tv_standard'
        config['classification']['tiers'][tier]['profile'] = target
        revision = control('save', config=config)['panel']['revision']
        result = control('preview', fresh=True)
        row, = result['rows']
        assert row['visual'] and row['audience'] and row['relevance'] and row['rule']
        assert result['summary']['total'] == 1
        detail = control('explain', item=item)['detail']
        assert detail['trace'] and detail['reasons']['visual']
        assert live() == current
        assert api(name, '/queue')['totalRecords'] == 0
        print(name, 'verified baseline rules, classification and explanation without profile or download writes', row['rule'], row['visual'], row['audience'])


try:
    services = subprocess.check_output([*dc, 'config', '--services'], text=True).split()
    assert services == ['chix'], services
    run(*dc, 'up', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '180')
    running = subprocess.check_output([*dc, 'ps', '--services', '--status', 'running'], text=True).split()
    assert running == ['chix'], running
    print('Verified single Chix service with no parser:', os.environ.get('CHIX_IMAGE', 'public :dev'))
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        list(pool.map(start, ports))
        fixtures = dict(zip(['radarr', 'sonarr'], pool.map(seed, ['radarr', 'sonarr'])))
    print('bazarr', wait('Bazarr', lambda: api('bazarr', '/system/status'))['data']['bazarr_version'])
    wait('Chix', lambda: api('chix', '/api/v1/health'))
    for name, fixture in fixtures.items():
        movie = name == 'radarr'
        endpoint = '/movies' if movie else '/series'
        field = 'radarrid' if movie else 'seriesid'
        item = fixture[1]
        api('bazarr', endpoint, {field: item, 'action': 'sync'}, 'PATCH', form=True)
        listing = '/movies?radarrid[]=' if movie else '/episodes?seriesid[]='
        wait(name+' Bazarr import', lambda: api('bazarr', listing+str(item))['data'])
        print(name, 'imported by Bazarr')
        exercise(name, fixture)
        expected = '/data/media/'+fixture[-1].relative_to(media).as_posix()
        wait(name+' Bazarr index', lambda: any(
            sub.get('path') == expected for row in api('bazarr', listing+str(item))['data']
            for sub in row.get('subtitles') or []), 60)
    print('PASS: Chix with live Radarr, Sonarr and Bazarr containers')
finally:
    # Report only selected scan messages from this disposable library.
    if sys.exc_info()[0]:
        for name in ('radarr','sonarr'):
            for path in (base/name/'logs').glob('*.debug.txt'):
                lines = []
                for entry in path.read_text(errors='replace').splitlines():
                    if re.search(r'DiskScanService|ImportDecisionMaker|ImportApproved|NotSample|DetectSample|Rescan|rejected|Scanning disk|Error\|', entry, re.I):
                        if not re.search(r'https?://|password|token|key|auth|[a-f0-9]{30}', entry, re.I):
                            lines.append(entry[:220])
                print(name, *lines[-25:], sep='\n')
    for name in ports:
        subprocess.run(['docker', 'rm', '-f', project+'-'+name], check=False)
    run(*dc, 'down', '-v')
