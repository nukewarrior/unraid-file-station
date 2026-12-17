"""Native Install Plugin form -> captured stock command -> isolated 7.4.1 manager."""
from host import Host, WEBGUI, NAME
from upgrade_matrix import issued,install,put,newpkg,reg,page
from playwright.sync_api import sync_playwright
from pathlib import Path
import os,re,shutil
def test():
    h=Host()
    alias=h.src.with_name(NAME+'-2.plg')
    install(h,h.mapped(issued(1)));install(h,h.mapped(issued(2)),alias)
    new=newpkg(h);source=put(h,h.base/'incoming'/(NAME+'.plg'),new)
    plg=WEBGUI/'plugins/dynamix.plugin.manager/PluginInstall.page'
    html=plg.read_text().split('\n---\n',1)[1]
    html=re.sub(r'<\?(?:PHP|=).*?\?>','',html,flags=re.S|re.I)
    js=(WEBGUI/'plugins/dynamix/javascript/dynamix.js').read_text()
    # Stock templates/JS, jQuery, form and validation stay unchanged. No real
    # CSRF session, secrets or command endpoint: replace only alert/progress UI.
    remote='http://ui.invalid'
    results=[]
    def submit(cmd,title,marker):
        assert cmd=='plugin install '+str(source) and marker==NAME+':install'
        out=h.run(h.manager,'install',source)
        assert 'installed' in out
        results.append((cmd,marker))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM',shutil.which('chromium')),headless=True)
        ctx=browser.new_context(service_workers='block');pageui=ctx.new_page()
        pageui.expose_function('runIsolatedInstall',submit)
        scaffolding="""<script src="/jquery-stock.js"></script><script>
          $.fn.fileTree=function(){ return this };window.openPlugin=(cmd,title,marker)=>window.runIsolatedInstall(cmd,title,marker).then(()=>document.body.dataset.done='yes');
          </script>"""
        def route(r):
            u=r.request.url
            if u==remote+'/Plugins/InstallPlugin':r.fulfill(content_type='text/html',body=scaffolding+html)
            elif u==remote+'/jquery-stock.js':r.fulfill(content_type='text/javascript',body=js)
            elif u.startswith(remote+'/plugins/dynamix.plugin.manager/include/ShowPlugins.php?cmd=alert'):
                r.fulfill(content_type='text/plain',body='0')
            else:raise AssertionError(u)
        ctx.route('**/*',route)
        pageui.goto(remote+'/Plugins/InstallPlugin');assert not pageui.locator('#force_install').is_checked()
        pageui.locator('#plugin_file').fill(str(source))
        pageui.locator('form[name="plugin_install"] input[type="submit"]').click()
        pageui.wait_for_selector('body[data-done=yes]',state='attached',timeout=12000)
        assert len(results)==1
        ctx.close();browser.close()
    reg(h,new);page(h,5);h.temp.cleanup()
    print('PASS: stock Install Plugin form/submit, Force off, exact canonical command -> manager migrates the diagnosed dual install; single registry and working Tools page')
if __name__=='__main__':test()
