"""Playwright integration through the actual packaged resources and stock page builder.
No NAS traffic: only test downloads use loopback. Unexpected requests fail the run.
"""
from host import *
from playwright.sync_api import sync_playwright, expect
from urllib.parse import urlsplit, unquote, quote, parse_qs
from collections import Counter
import mimetypes, base64
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import threading

ORIGIN=None
STATION='/Tools/UFSFileStation'
NATIVE='/Tools/Browse'
BROWSE='/webGui/include/Browse.php'
CONTROL='/webGui/include/Control.php'
PNG=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=')
CSRF='ufs-test-only'

class LocalDownloads(BaseHTTPRequestHandler):
    # Chromium may bypass request interception for a native <a download>.
    # Bind an ephemeral desktop loopback port with only two fixed test bodies.
    def do_GET(self):
        path=unquote(urlsplit(self.path).path)
        body={SAMPLE+'/'+SPECIAL:CONTENT.encode(),SAMPLE+'/data.zip':b'zip'}.get(path)
        if body is None:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type','application/octet-stream')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self,*args):
        pass


class Simulation:
    def __init__(self,host,ctx):
        self.host=host
        self.lab=host.base/'data/mnt/user/Lab'
        (self.lab/'test.png').write_bytes(PNG)
        (self.lab/'test.pdf').write_text('not parsed')
        (self.lab/'example.php').write_text(CONTENT)
        (self.lab/'data.zip').write_bytes(b'zip')
        (self.lab/'Big').mkdir()
        for i in range(264):(self.lab/f'Big/{i}.txt').touch()
        self.blob=None;self.native_change=False
        self.failures=[];self.counts=Counter()
        self.listed=[];self.scope_calls=[]
        self.list_override={};self.active=None;self.jobs=None
        self.station=host.page('Tools/UFSFileStation')
        self.upstream=host.page('Tools')
        self.ctx=ctx
        ctx.route('**/*',self.route)
        ctx.on('page',lambda p:p.on('pageerror',lambda msg:self.fail('pageerror: '+str(msg))))

    def fail(self,msg):
        print('FAIL:',msg,flush=True)
        self.failures.append(msg)

    def route(self,route):
        try:self.respond(route)
        except Exception as ex:
            self.fail(str(ex))
            route.abort()

    def respond(self,route):
        req=route.request
        url=urlsplit(req.url);path=url.path
        assert url.scheme+'://'+url.netloc==ORIGIN,(req.url,'cross-origin')
        query=parse_qs(url.query)
        data=parse_qs(req.post_data or '',keep_blank_values=True)
        mime='text/html; charset=utf-8'
        status=200
        if path==SCOPE:
            assert req.method=='POST' and data['csrf_token']==[CSRF]
            op=data.pop('op')[0];data.pop('csrf_token')
            assert op in ['shares','verify']
            fields={k:v[0] for k,v in data.items()}
            if op=='verify':
                assert all(p.startswith('/mnt/user/') for p,kind in json.loads(fields['items']))
            self.scope_calls.append(op);self.counts['scope-'+op]+=1
            mime='application/json';body=json.dumps(self.host.scoped(op,**fields))
        elif path==CONTROL:
            mode=data['mode'][0]
            assert req.method=='POST' and mode in ['read','jobs','calc','edit'],(path,mode,'write not permitted')
            assert data['csrf_token']==[CSRF]
            self.counts[mode]+=1
            if mode=='read':body=self.active if self.active is not None else self.host.read_control('read')
            if mode=='jobs':body=self.jobs if self.jobs is not None else self.host.read_control('jobs')
            if mode=='calc':
                assert unquote(data['source'][0])==SAMPLE+'/Movies'
                body='<div>Name: Movies<br>Location: disk1, disk2<br>Modified: today<br>Space: 3 B<br>1 file</div>'
            if mode=='edit':
                source=unquote(data['file'][0])
                assert source.startswith(SAMPLE+'/')
                body=self.blob if self.blob is not None else self.host.read_control('edit',file=data['file'][0])
        elif req.method=='HEAD':
            assert unquote(path) in {SAMPLE+'/data.zip',SAMPLE+'/'+SPECIAL}
            self.counts['head']+=1
            size=(self.lab/unquote(path).split('/')[-1]).stat().st_size
            return route.fulfill(status=200,headers={'Content-Length':str(size)})
        elif path.startswith('/webGui/images/'):
            mime='image/png';body=PNG
        elif path=='/webGui/include/FileTree.php':
            body='<ul class="jqueryFileTree"></ul>'
        else:
            assert req.method=='GET',(req.method,path,'unexpected')
            if path=='/Tools':body=self.upstream
            elif path==STATION:body=self.station
            elif path==NATIVE:
                self.counts['native']+=1
                body=self.host.page('Tools/Browse',query['dir'][0])
                if self.native_change:body=body.replace(CSRF,'rotated-in-test')
            elif path==BROWSE:
                p=unquote(query['dir'][0])
                assert query['path']==['Tools/Browse'],query
                assert not '..' in p and p.startswith('/mnt/user/'),p
                self.listed.append(p)
                if p in self.list_override:
                    status,body=self.list_override[p]
                else:body=self.host.page('list',p)
            elif unquote(path) in {SAMPLE+'/data.zip',SAMPLE+'/'+SPECIAL}:return route.continue_()
            elif unquote(path)==SAMPLE+'/test.png':
                body=(self.lab/unquote(path).split('/')[-1]).read_bytes()
                mime='image/png' if path.endswith('.png') else 'application/octet-stream'
            elif path.startswith('/webGui/styles/images/'):
                mime='image/png';body=PNG
            elif path.startswith(('/webGui/javascript/','/webGui/styles/','/plugins/unraid-file-station/')):
                f=(self.host.web/path.lstrip('/')).resolve()
                assert self.host.web in f.parents and f.suffix in ['.js','.css'] and f.is_file(),str(f)
                mime=mimetypes.guess_type(f)[0]
                body=f.read_bytes()
            else:raise AssertionError((path,'unknown request'))
        route.fulfill(status=status,body=body,content_type=mime)

    def page(self):
        p=self.ctx.new_page()
        self.p=p
        p.set_default_timeout(4000)
        p.goto(ORIGIN+'/Tools')
        p.locator('a[href="'+STATION+'"]').first.click()
        expect(p).to_have_url(ORIGIN+STATION)
        expect(p.locator('#frame')).to_be_visible()
        return p

    def capture(self,name):
        dest=os.getenv('UFS_SCREENSHOTS')
        if dest:self.p.screenshot(path=str(Path(dest)/(name+'.png')))

    def status(self):
        p=self.p
        print('URL:',p.url,'requests:',self.listed[-10:],self.counts)
        print('Station:',p.locator('#frame').inner_text(timeout=1500)[-1800:] if p.locator('#frame').count() else p.locator('body').inner_text()[-1000:])
        for tab in self.ctx.pages[1:]:
            print('Popup',tab.url,tab.locator('body').inner_text(timeout=1500)[-1200:])
        self.capture('debug')

    def row(self,name):
        return self.p.get_by_role('option',name=name,exact=True)

    def click(self,cmd,container=''):
        self.p.locator((container+' ' if container else '')+'[data-act="'+cmd+'"]:visible').first.click()

    def go(self,path):
        self.click('addr','#nav')
        box=self.p.locator('#pathbox')
        box.fill(path)
        box.press('Enter')
        self.ready(path)

    def ready(self,path):
        p=self.p
        expect(p.locator('#nav .crumbs button').last).to_have_attribute('title',path)
        expect(p.locator('#files')).to_have_attribute('aria-busy','false')
        expect(p.locator('#filterline.problem')).to_have_count(0)

    def setting(self,access=True,theme='synology'):
        self.click('prefs')
        self.p.locator('input[name=file-theme][value='+theme+']').check()
        self.p.locator('#handoffPref').set_checked(access)
        self.click('accept','#dialog')
        expect(self.p.locator('#frame')).to_have_attribute('data-theme',theme)

    def action(self,cmd):
        self.click('actions')
        self.click(cmd,'#popup')

    def select(self,name):
        self.row(name).locator('.name').click()

    def popup(self):
        p=self.p
        with p.expect_popup() as info:self.click('accept','#dialog')
        tab=info.value
        expect(p.locator('#veil')).to_be_hidden(timeout=7000)
        expect(tab).to_have_url(re.compile('^'+re.escape(ORIGIN+NATIVE)+r'\?'))
        assert not self.failures
        return tab


    def close(self):
        self.p.keyboard.press('Escape')
        expect(self.p.locator('#veil')).to_be_hidden()

    def next_stage(self):
        # The visibilitychange/focus refresh after returning must preserve
        # only identical rows, never report a file job as finished.
        self.p.bring_to_front()
        self.ready(SAMPLE)

    def read_views(self):
        p=self.p
        self.ready(SAMPLE)
        expect(p.locator('#frame')).to_have_attribute('data-theme','unraid')
        expect(p.locator('#title .mode')).to_have_text('只读浏览')
        expect(p.locator('#frame iframe')).to_have_count(0)
        assert p.locator('#frame [data-act=prefs]').count()==1
        expect(p.locator('#title [data-act=prefs]')).to_have_count(0)
        expect(p.locator('#toolbar [data-act=prefs]')).to_be_visible()
        assert list(dict.fromkeys(self.listed))==[ALTERNATE,'/mnt/user/SyntheticExtra',SAMPLE],self.listed
        self.row('<img alt=unsafe>.txt').wait_for()
        expect(p.locator('#files img')).to_have_count(0)
        expect(self.row('literal &amp;.txt')).to_have_count(1)
        expect(self.row('"quotes".txt')).to_have_count(1)
        assert self.row('a2.txt').evaluate('(e)=>e.nextElementSibling.ariaLabel')=='a10.txt'
        self.select('a2.txt')
        self.row('a10.txt').locator('.name').click(modifiers=['Shift'])
        expect(p.locator('.drow.sel')).to_have_count(2)
        self.click('grid','#toolbar')
        expect(p.locator('#files.grid .drow.sel')).to_have_count(2)
        self.click('list','#toolbar')
        self.click('info','#toolbar')
        expect(p.locator('#info')).to_contain_text('2 个项目')
        self.click('info','#toolbar')
        self.action('copy')
        expect(p.locator('#handoffPref')).not_to_be_checked()
        self.close()
        expect(p.locator('.drow.sel')).to_have_count(2)
        p.keyboard.press('Control+f')
        expect(p.locator('#search')).to_be_focused()
        p.locator('#search').fill('a?.txt')
        expect(p.locator('.drow')).to_have_count(1)
        self.select('a2.txt')
        saved=p.locator('#fixture-header').evaluate('(h)=>getComputedStyle(h).backgroundColor')
        self.setting(False,'synology')
        assert p.locator('#fixture-header').evaluate('(h)=>getComputedStyle(h).backgroundColor')==saved
        expect(p.locator('.drow.sel')).to_have_count(1)
        expect(p.locator('#search')).to_have_value('a?.txt')
        self.capture('blue')
        self.click('advanced','#nav')
        p.locator('#pattern').fill('*.md')
        p.locator('#ext').fill('md')
        self.click('accept','#dialog')
        expect(p.locator('.drow')).to_have_count(1)
        self.row('100%.md').wait_for()
        self.click('clear','#nav')
        self.click('age','#status')
        expect(p.locator('.thead [data-key=time]')).to_contain_text('距上次修改')
        self.click('sort:size','.thead')
        self.click('sort:name','.thead')
        self.click('pin:'+quote(SAMPLE,safe=''),'#nav')
        expect(p.locator('#tree .unpin')).to_have_count(1)
        self.click('expand:'+quote(SAMPLE+'/Target',safe=''),'#tree')
        expect(p.locator('#tree')).to_contain_text('没有子目录')
        self.row('Empty').locator('.name').dblclick()
        self.ready(SAMPLE+'/Empty')
        expect(p.locator('#files')).to_contain_text('未列出项目')
        self.click('back','#nav');self.ready(SAMPLE)
        self.click('forward','#nav');self.ready(SAMPLE+'/Empty')
        self.click('up','#nav');self.ready(SAMPLE)
        self.go(SAMPLE+'/百分比%20')
        self.row('百分号.txt').wait_for()
        expect(p.locator('#title .top-native')).to_have_attribute('href',ORIGIN+NATIVE+'?dir=%2Fmnt%2Fuser')
        self.go(SAMPLE+'/Big')
        expect(p.locator('.drow')).to_have_count(250)
        p.locator('#all').check()
        expect(p.locator('.drow.sel')).to_have_count(250)
        self.click('next','#status')
        expect(p.locator('.drow')).to_have_count(14)
        expect(p.locator('.drow.sel')).to_have_count(0)
        self.click('prev','#status')
        self.go(SAMPLE)
        print('PASS: scoped theme, input safety, navigation, sort/filter, multiselect, paging, view, pins and tree')

    def files(self):
        p=self.p
        self.row(SPECIAL).locator('.name').dblclick()
        expect(p.locator('#dialog pre')).to_have_text(CONTENT)
        expect(p.locator('#dialog pre b')).to_have_count(0)
        self.click('dlg-max','#dialog')
        expect(p.locator('#dialog.max')).to_have_count(1)
        with p.expect_download() as out:self.click('download','#dialog')
        assert out.value.suggested_filename==SPECIAL and out.value.path().read_bytes()==CONTENT.encode()
        self.close()
        self.row('example.php').locator('.name').dblclick()
        expect(p.locator('#dialog pre')).to_have_text(CONTENT)
        expect(p.locator('#dialog [data-act=download]')).to_be_disabled()
        self.close()
        self.row('zero.txt').locator('.name').dblclick()
        expect(p.locator('#dialog pre')).to_have_count(1)
        self.close()
        self.blob='Changed after verification'
        self.row('a2.txt').locator('.name').dblclick()
        expect(p.locator('#dialog')).to_contain_text('已变化')
        self.blob=None;self.close()
        self.row('test.png').locator('.name').dblclick()
        expect(p.locator('#dialog img.picture')).to_have_js_property('naturalWidth',1)
        self.close()
        with p.expect_download() as out:self.row('data.zip').locator('.name').dblclick()
        assert out.value.suggested_filename=='data.zip' and out.value.path().read_bytes()==b'zip'
        self.select('Movies')
        self.action('calc')
        self.click('accept','#dialog')
        expect(p.locator('#dialog pre')).to_contain_text('Space: 3 B')
        self.close()
        self.row('a2.txt').locator('.name').click(button='right')
        self.click('path','#popup')
        expect(p.locator('#path-value')).to_have_value(SAMPLE+'/a2.txt')
        self.close()
        print('PASS: text (including zero bytes), stale read, inert HTML, image, ZIP, Unicode download, path and size')

    def location(self):
        p=self.p
        for name in ['link','stale','outside-link','blocked.txt']:
            self.row(name).locator('.name').dblclick()
            expect(p.locator('#dialogtitle')).to_have_text('属性')
            self.close()
            self.click('actions')
            expect(p.locator('#popup [data-act=move]')).to_be_disabled()
            p.keyboard.press('Escape')
        self.row('duplicate.bin').locator('.name').dblclick()
        expect(p.locator('#dialogtitle')).to_have_text('设备位置')
        expect(p.locator('#dialog .place-row')).to_have_count(2)
        expect(p.locator('#dialog')).to_contain_text('不会跳转到物理盘')
        expect(p.locator('#dialog')).not_to_contain_text('/mnt/disk')
        expect(p.locator('#dialog [data-act^=locate]')).to_have_count(0)
        self.close()
        self.go(SAMPLE+'/Movies/Sub')
        self.row('video.mkv').locator('.dev button').click()
        expect(p.locator('#dialog .place-row').nth(1)).to_contain_text('disk2')
        self.close()
        self.go('/mnt/user/Exclusive')
        expect(p.locator('#filterline')).to_contain_text('独占共享')
        expect(p.locator('#toolbar [data-act=new]')).to_be_disabled()
        self.row('data.txt').wait_for()
        self.go(SAMPLE)
        self.click('addr','#nav')
        before=(len(self.listed),len(self.scope_calls))
        p.locator('#pathbox').fill('/mnt/disk3')
        p.locator('#pathbox').press('Enter')
        expect(p.locator('#toast')).to_contain_text('只开放用户共享')
        assert before==(len(self.listed),len(self.scope_calls))
        p.locator('#pathbox').press('Escape')
        print('PASS: LOCATION metadata only, zero physical jumps, lock and links, genuine exclusive share only read')

    def scope_ui(self):
        p=self.p
        root='/mnt/user'
        t=p.locator('#tree')
        expect(t.locator('.tree-label')).to_have_text(['我的收藏','用户共享'])
        expect(t.locator('.t-open')).to_have_text(['Exclusive','Lab','Projects'])
        expect(p.locator('.drow')).to_have_count(3)
        expect(p.locator('#nav .crumbs button')).to_have_count(1)
        expect(p.locator('#toolbar [data-act=new]')).to_be_disabled()
        expect(t).not_to_contain_text('本机')
        expect(t).not_to_contain_text('挂载目录')
        self.capture('shared-home')
        p.goto(ORIGIN+STATION+'?dir='+quote('/mnt/disk1/Lab',safe=''))
        self.ready(root)
        expect(self.row('Lab')).to_be_visible()
        assert not self.listed
        p.goto(ORIGIN+STATION+'?dir='+quote(ALTERNATE,safe=''))
        self.ready(ALTERNATE)
        self.click('up','#nav')
        self.ready(root)
        # The catalog follows live Unraid state and the actual filesystem;
        # it excludes ordinary links and unregistered or absent entries.
        state=self.host.web/'state/shares.ini'
        data=state.read_text()
        label='SyntheticExtra'
        location=self.host.base/'data/mnt/user'/label
        location.mkdir()
        state.write_text(data+'['+label+']\nexclusive="no"\n')
        self.click('refresh','#nav')
        expect(self.row(label)).to_be_visible()
        self.row(label).locator('.name').dblclick()
        self.ready(root+'/'+label)
        self.click('pin:'+quote(root+'/'+label,safe=''),'#nav')
        expect(t.locator('.unpin')).to_have_count(1)
        state.write_text(data)
        location.rmdir()
        self.click('up','#nav')
        self.ready(root)
        expect(self.row(label)).to_have_count(0)
        expect(t.locator('.unpin')).to_have_count(0)
        p.goto(ORIGIN+STATION)
        self.ready(root)
        print('PASS: share-only tree and home, dynamic catalog, removed pin, scoped deep links and root up boundary')

    def delegation(self):
        p=self.p
        self.setting(True,'unraid')
        self.select('a2.txt')
        p.keyboard.press('Control+c')
        expect(p.locator('#status')).to_contain_text('待复制 1 项')
        self.go(SAMPLE+'/Target')
        p.locator('#files').focus()
        p.keyboard.press('Control+v')
        expect(p.locator('#destination')).to_have_value(SAMPLE+'/Target')
        tab=self.popup()
        expect(tab.locator('#dfm_dialogWindow input#dfm_target')).to_have_value(SAMPLE+'/Target/')
        expect(tab.locator('#dfm_dialogWindow #dfm_exist')).not_to_be_checked()
        expect(tab.locator('#dfm_dialogWindow #dfm_source option')).to_have_text(SAMPLE+'/a2.txt')
        tab.close();self.go(SAMPLE)
        self.select('a2.txt')
        self.row(SPECIAL).locator('.name').click(modifiers=['Control'])
        self.action('move')
        self.click('accept','#dialog')
        expect(p.locator('#err')).to_contain_text('勾选')
        p.locator('#confirm-scope').check()
        p.locator('#destination').fill(SAMPLE+'/Target')
        expect(p.locator('#confirm-scope')).not_to_be_checked()
        p.locator('#confirm-scope').check()
        tab=self.popup()
        expect(tab.locator('#dfm_dialogWindow input#dfm_target')).to_have_value(SAMPLE+'/Target/')
        assert set(tab.locator('#dfm_dialogWindow #dfm_source option').all_text_contents())=={SAMPLE+'/'+SPECIAL, SAMPLE+'/a2.txt'}
        expect(tab.locator('#dfm_dialogWindow #dfm_exist')).not_to_be_checked()
        tab.close();self.next_stage()
        self.click('new','#toolbar');p.locator('#proposal').fill('秋天 2026')
        tab=self.popup()
        expect(tab.locator('#dfm_dialogWindow #dfm_target')).to_have_value('秋天 2026')
        tab.close();self.next_stage()
        self.select('a2.txt');p.keyboard.press('F2')
        p.locator('#proposal').fill('renamed.txt')
        p.locator('#confirm-scope').check()
        tab=self.popup()
        expect(tab.locator('#dfm_dialogWindow #dfm_target')).to_have_value('renamed.txt')
        expect(tab.locator('#dfm_dialogWindow #dfm_source option')).to_have_text('a2.txt')
        tab.close();self.next_stage()
        self.select('Movies')
        self.click('advanced','#nav');p.locator('#pattern').fill('*.mkv')
        self.click('recursive','#dialog')
        tab=self.popup()
        expect(tab.locator('#dfm_dialogWindow #dfm_target')).to_have_value('*.mkv')
        expect(tab.locator('#dfm_dialogWindow #dfm_source option')).to_have_text(SAMPLE+'/Movies')
        tab.close();self.next_stage()
        for action in ['owner','perm']:
            self.select('a2.txt');self.action(action)
            p.locator('#confirm-scope').check()
            self.click('accept','#dialog')
            expect(p.locator('#err')).to_contain_text('请')
            if action=='owner':
                p.locator('#new-owner').select_option('nobody')
                expected={'dfm_target':'nobody'}
            else:
                expected={'dfm_owner':'u-x+rw','dfm_group':'g-wx+r','dfm_other':'o-rwx'}
                for key,val in expected.items():p.locator('#permission-'+key[4:]).select_option(val[1:])
            expect(p.locator('#confirm-scope')).not_to_be_checked()
            p.locator('#confirm-scope').check()
            tab=self.popup()
            for key,val in expected.items():expect(tab.locator('#dfm_dialogWindow select#'+key)).to_have_value(val)
            tab.close();self.next_stage()
        for action in ['delete','upload','editor','viewer']:
            if action=='upload':self.click(action,'#toolbar')
            elif action in ['editor','viewer']:
                self.row('test.pdf' if action=='viewer' else 'a2.txt').locator('.name').dblclick()
                self.click(action,'#dialog')
            else:
                self.select('a2.txt');self.action(action)
                expect(p.locator('#dialog .src-list')).to_have_text(SAMPLE+'/a2.txt')
                p.locator('#confirm-scope').check()
            tab=self.popup()
            expect(tab.locator('#dfm_dialogWindow')).to_be_empty()
            expect(tab.locator('.ui-dfm')).to_have_count(0)
            expect(tab.locator('i[id^=check_].fa-check-square-o')).to_have_count(0 if action=='upload' else 1)
            tab.close();self.next_stage()
        print('PASS: copy, multi-move, create, rename, recursive search, owner and mode → stock forms; 4 locate-only operations; zero submits')


    def denied(self,msg,opens=True):
        p=self.p
        count=self.counts['native']
        if opens:
            with p.expect_popup() as inf:self.click('accept','#dialog')
            tab=inf.value
        else:self.click('accept','#dialog')
        expect(p.locator('#err')).to_contain_text(msg)
        if opens:
            if not tab.is_closed():tab.wait_for_event('close',timeout=2000)
        assert count==self.counts['native'] and len(self.ctx.pages)==1
        self.close()

    def protection(self):
        p=self.p
        self.select('a2.txt')
        for dest,code,opened in [('/mnt/disk1/Lab','普通用户共享',False),('/mnt/user0/Lab','普通用户共享',False),
             ('/boot','普通用户共享',False),('/mnt/user','普通用户共享',False),(SAMPLE,'来源目录',False),
             (SAMPLE+'/Conflict','同名',True),('/mnt/user/Exclusive','普通用户共享',False),
             (SAMPLE+'/link','链接不可核实',True)]:
            self.action('copy')
            p.locator('#destination').fill(dest)
            self.denied(code,opened)
        self.action('copy')
        expect(p.locator('#target-tree [data-act^=dest]').first).to_be_visible()
        p.locator('#destination').fill('/mnt/disk1/Lab')
        n=(len(self.listed),len(self.scope_calls))
        self.click('target-open','#dialog')
        expect(p.locator('#target-tree')).to_contain_text('只开放用户共享')
        assert n==(len(self.listed),len(self.scope_calls))
        self.close()
        self.select('Movies')
        self.action('copy')
        p.locator('#destination').fill(SAMPLE+'/Movies/Sub')
        self.denied('子目录',False)
        self.click('new','#toolbar')
        p.locator('#proposal').fill('A2.TXT')
        self.denied('同名')
        self.click('new','#toolbar')
        p.locator('#proposal').fill('../invalid')
        self.denied('名称',False)
        self.select('a2.txt')
        self.action('copy')
        p.locator('#destination').fill(SAMPLE+'/Target')
        source=self.lab/'a2.txt'
        source.write_text('new contents')
        self.denied('已变化')
        self.click('refresh','#nav')
        expect(p.locator('.drow.sel')).to_have_count(0)
        expect(p.locator('#filterline')).to_contain_text('发生变化')
        source.write_text(CONTENT)
        self.click('refresh','#nav');self.ready(SAMPLE)
        native=self.host.base/'file.manager.jobs'
        active=self.host.base/'file.manager.active'
        job={'source':SAMPLE+'/test\r'+SAMPLE+'/test2','target':SAMPLE+'/TestTarget','task':'Pending <tag>', 'action':3,'title':'Copy'}
        native.write_text(json.dumps(job)+'\n')
        active.write_text(json.dumps(job))
        self.click('tasks','#title')
        expect(p.locator('#tasks')).to_contain_text('活动记录')
        expect(p.locator('#tasks')).to_contain_text('Pending <tag>')
        expect(p.locator('#tasks .job')).to_have_count(2)
        expect(p.locator('#tasks tag')).to_have_count(0)
        self.click('tasks','#tasks')
        self.click('new','#toolbar')
        p.locator('#proposal').fill('pending')
        self.denied('排队')
        assert native.read_text()==json.dumps(job)+'\n' and active.read_text()==json.dumps(job)
        active.unlink()
        self.click('new','#toolbar')
        p.locator('#proposal').fill('pending')
        self.denied('排队')
        native.unlink()
        self.jobs='<html>login</html>'
        self.click('tasks','#title')
        expect(p.locator('#tasks')).to_contain_text('状态未知')
        self.click('tasks','#tasks')
        self.jobs='not-json'
        self.click('new','#toolbar')
        p.locator('#proposal').fill('pending')
        self.denied('任务响应未知')
        self.jobs=None
        self.click('tasks','#title')
        expect(p.locator('#tasks')).to_contain_text('没有读到可显示的用户共享任务')
        self.click('tasks','#tasks')
        assert len(self.ctx.pages)==1 and not self.failures
        print('PASS: mixed paths, nesting, conflict, stale identity, queue/active interference, unconfirmed status → closed')

    def guard_sessions(self):
        p=self.p
        self.select('a2.txt')
        p.keyboard.press('Delete')
        self.click('accept','#dialog')
        expect(p.locator('#err')).to_contain_text('勾选')
        self.close()
        assert len(self.ctx.pages)==1
        for status,body,phrase in [(403,'forbidden','权限不足'),(200,'<!doctype html><html>login</html>','登录页'),
            (200,'<tbody></tbody>','响应不完整'),(200,self.host.page('list',SAMPLE).replace('colspan="7">','colspan="7">99 ',1),'目录响应'),
            (500,'','HTTP 500')]:
            self.list_override[SAMPLE]=(status,body)
            self.click('refresh','#nav')
            expect(p.locator('#filterline.problem')).to_contain_text(phrase)
            expect(p.locator('#title .mode')).to_have_text('只读浏览')
            expect(p.locator('#toolbar [data-act=new]')).to_be_disabled()
            expect(p.locator('#title .top-native')).to_be_visible()
            self.list_override.clear()
            self.click('refresh','#filterline')
            self.ready(SAMPLE)
        self.click('addr','#nav')
        n=len(self.listed)
        p.locator('#pathbox').fill('/mnt/user/Lab/../other')
        p.locator('#pathbox').press('Enter')
        expect(p.locator('#toast')).to_contain_text('相对路径')
        assert len(self.listed)==n
        p.locator('#pathbox').press('Escape')
        self.click('help','#title')
        with p.expect_download() as out:self.click('report','#dialog')
        diag=json.loads(out.value.path().read_text())
        assert out.value.suggested_filename=='file-station-checks.json'
        assert set(diag)=={'format','build','os','checks','failures'}
        for k in ['directory','refresh','calc','text','image','tasks','nativeDialog','location','downloadRequest']:
            assert diag['checks'][k]>0,(k,diag)
        assert diag['checks']['nativeDialog']==11,diag
        for k in ['conflict','mixed','session','format','busy','stale','nested','path','tasks']:
            assert diag['failures'][k]>0,(k,diag)
        for secret in [CSRF,'/mnt','Lab','disk1','disk2','a2.txt','agent','ufs.invalid','127.0.0.1','nobody','Pending','second line']:
            assert secret not in json.dumps(diag)
        with p.expect_download() as out:self.click('check','#dialog')
        diag=json.loads(out.value.path().read_text())
        assert diag['latest']=={'session':'ok','directory':'ok','taskRead':'ok'}
        assert SAMPLE not in str(diag) and CSRF not in str(diag) and ORIGIN not in str(diag)
        print('PASS: interrupted sessions, partial directory, HTTP failure, traversal rejection, self-check + redacted export')
        self.close()
        self.setting(True,'synology')
        p.reload()
        self.ready('/mnt/user')
        expect(p.locator('#frame')).to_have_attribute('data-theme','synology')
        expect(p.locator('#title .mode')).to_have_text('只读浏览')
        assert p.evaluate("Object.keys(localStorage).sort()")==['unraid-file-station.theme.v1']
        page=self.station
        self.station=page.replace('7.4.1','7.4.2')
        before=len(self.listed)
        p.reload()
        expect(p.locator('#filterline.problem')).to_contain_text('只支持 Unraid 7.4.1')
        assert len(self.listed)==before
        self.click('help','#title')
        with p.expect_download() as out:self.click('check','#dialog')
        assert json.loads(out.value.path().read_text())['latest']=={'session':'release'}
        assert len(self.listed)==before
        self.close()
        self.station=page.replace("window.csrf_token='ufs-test-only'","window.csrf_token=''")
        p.reload()
        expect(p.locator('#filterline.problem')).to_contain_text('会话')
        assert len(self.listed)==before
        self.station=page
        p.add_init_script("Object.defineProperty(window, 'localStorage', {get(){throw new Error('No storage')}})")
        p.reload()
        self.ready('/mnt/user')
        expect(p.locator('#frame')).to_have_attribute('data-theme','unraid')
        self.setting(False,'synology')
        print('PASS: reload resets staging; unknown version / missing CSRF → no file calls; no storage fallback')

    def responsive(self):
        p=self.p
        self.go(SAMPLE)
        for w,h in [(1440,960),(1024,768),(820,980),(390,844),(360,740),(320,640)]:
            p.set_viewport_size({'width':w,'height':h})
            self.click('prefs','#toolbar')
            expect(p.locator('#dialog input[name=file-theme]')).to_have_count(2)
            for selector in ['#frame','#app','#title','#nav','#toolbar','#dialog','#dialog footer']:
                r=p.locator(selector).bounding_box()
                assert 0<=r['x'] and r['x']+r['width']<=w and r['y']+r['height']<=h,(w,selector,r)
                assert p.locator(selector).evaluate('n=>n.scrollWidth<=n.clientWidth+2'),(w,selector,'overflow')
            self.capture('setting-'+str(w))
            self.close()
            self.capture('files-'+str(w))
            if w<=820:
                self.click('tree','#title')
                expect(p.locator('#frame.tree-visible')).to_have_count(1)
                self.click('go:'+quote(ALTERNATE,safe=''),'#tree')
                self.ready(ALTERNATE)
                self.click('up','#nav')
                self.ready('/mnt/user')
                expect(p.locator('#frame.tree-visible')).to_have_count(0)
                self.row('Lab').locator('.name').dblclick();self.ready(SAMPLE)
            assert p.locator('body').evaluate('b=>b.scrollWidth<=innerWidth')
        print('PASS: six viewport sizes 320–1440, settings, modal bounds and narrow navigation')


    def extra_checks(self):
        p=self.p
        self.ready(SAMPLE)
        self.select('a2.txt')
        self.row('a2.txt').locator('.name').drag_to(self.row('Target').locator('.name'))
        expect(p.locator('#dialogtitle')).to_contain_text('复制到')
        expect(p.locator('#destination')).to_have_value(SAMPLE+'/Target')
        self.close()
        self.row('a2.txt').locator('.name').drag_to(p.locator('#tree .t-open[title="'+SAMPLE+'/Target"]'))
        expect(p.locator('#destination')).to_have_value(SAMPLE+'/Target')
        self.close()
        self.go(SAMPLE+'/Conflict')
        # Press Shift after the drag starts. Chromium reserves Shift+mousedown
        # at drag start for extending the selection.
        a=self.row('a2.txt').locator('.name').bounding_box()
        z=p.locator('#nav .crumbs [title="'+SAMPLE+'"]').bounding_box()
        p.mouse.move(a['x']+25,a['y']+10);p.mouse.down()
        p.mouse.move(a['x']+50,a['y']+10,steps=4)
        p.keyboard.down('Shift')
        p.mouse.move(z['x']+10,z['y']+10,steps=7);p.mouse.up()
        p.keyboard.up('Shift')
        expect(p.locator('#dialogtitle')).to_contain_text('移动到')
        expect(p.locator('#destination')).to_have_value(SAMPLE)
        expect(p.locator('#confirm-scope')).not_to_be_checked()
        self.close()
        self.go(SAMPLE)
        self.click('new','#toolbar')
        p.locator('#proposal').fill('NeverCreated')
        self.native_change=True
        with p.expect_popup() as tab:self.click('accept','#dialog')
        native=tab.value
        expect(p.locator('#err')).to_contain_text('受支持的原生文件管理器')
        expect(native.locator('#dfm_dialogWindow')).to_be_empty()
        assert not (self.lab/'NeverCreated').exists()
        native.close()
        self.native_change=False
        self.close()
        print('PASS: list, tree and breadcrumb drops; Shift move requires review; changed native session left untouched')

    def two_tabs(self):
        p=self.p
        job={'source':'/mnt/disk1/current','target':'/mnt/disk1/next','task':'Other','action':4,'title':'Move'}
        q=self.host.base/'file.manager.jobs'
        q.write_text(json.dumps(job)+'\n')
        second=self.ctx.new_page()
        second.goto(ORIGIN+STATION)
        expect(second.locator('#files')).to_have_attribute('aria-busy','false')
        for tab in [p,second]:
            tab.locator('#title #taskbutton').click()
            expect(tab.locator('#tasks')).to_contain_text('没有读到可显示的用户共享任务')
            expect(tab.locator('#tasks')).not_to_contain_text('Other')
            assert tab.evaluate('window.fixtureSubscriberStarts')==0
        second.reload()
        second.locator('#title #taskbutton').click()
        expect(second.locator('#tasks')).to_contain_text('没有读到可显示的用户共享任务')
        second.close()
        self.click('tasks','#tasks')
        assert q.read_text()==json.dumps(job)+'\n'
        q.unlink()
        print('PASS: two File Station tabs and refresh, stock queued item unchanged; no task subscriber started')

    def smoke(self):
        p=self.page()
        self.ready('/mnt/user')
        self.scope_ui()
        self.row('Lab').locator('.name').dblclick()
        self.ready(SAMPLE)
        self.capture('start')
        self.read_views()
        self.files()
        self.location()
        self.delegation()
        self.extra_checks()
        self.protection()
        self.two_tabs()
        self.guard_sessions()
        self.responsive()

def main():
    build.build(ROOT/'dist')
    host=Host();host.install()
    global ORIGIN
    with ThreadingHTTPServer(('127.0.0.1',0),LocalDownloads) as downloads, sync_playwright() as pw:
        ORIGIN='http://127.0.0.1:'+str(downloads.server_address[1])
        threading.Thread(target=downloads.serve_forever,daemon=True).start()
        exe=os.getenv('CHROMIUM',shutil.which('chromium'))
        browser=pw.chromium.launch(executable_path=exe,headless=True)
        ctx=browser.new_context(viewport={'width':1440,'height':960},accept_downloads=True,service_workers='block')
        sim=Simulation(host,ctx)
        try:sim.smoke()
        except Exception:
            sim.status();raise
        assert not sim.failures,sim.failures
        print('Chromium',browser.version,'PASS:',len(sim.listed),'directory requests;',sim.counts,'zero writes')
        ctx.close();browser.close();downloads.shutdown()
    host.uninstall()

if __name__=='__main__':main()
