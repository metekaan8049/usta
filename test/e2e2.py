# Ek özellik testi: ekip, belge gönderimi, yakın çekim, logo, çevrimdışı kiracı. dev-server açıkken çalıştır.
import sys
from playwright.sync_api import sync_playwright
B='http://localhost:5066'; IMG=sys.argv[1] if len(sys.argv)>1 else 'test/fixture.jpg'
out=[];errs=[]
def ck(n,v): out.append((n,v))
with sync_playwright() as p:
    br=p.chromium.launch()
    def page(c):
        pg=c.new_page();pg.on('pageerror',lambda e:errs.append(str(e)));pg.route('**/fonts.googleapis.com/**',lambda r:r.abort());return pg
    c1=br.new_context(viewport={'width':1100,'height':900});o=page(c1)
    o.goto(B);o.wait_for_timeout(600);o.click('[data-au=up]');o.fill('#auMail','sahip@firma.com');o.fill('#auPw','gizli12345');o.click('#auGo');o.wait_for_timeout(1200)
    o.click('#gRoles [data-r=rental]');o.fill('#gName','Kaan');o.fill('#gCo','BEENGET CAR RENTAL');o.click('#gGo');o.wait_for_timeout(900)
    o.click('.menu [data-go=prof]');o.wait_for_timeout(600)
    o.set_input_files('#brFile',IMG);o.wait_for_timeout(1200);ck('logo',o.inner_text('#brMsg'))
    o.fill('#tmMail','ali@firma.com');o.click('#tmInv');o.wait_for_timeout(800)
    inv=o.locator('#tmMsg code').inner_text();ck('davet',inv[:40])
    # personel
    c2=br.new_context(viewport={'width':390,'height':844});s=page(c2)
    s.goto(inv);s.wait_for_timeout(700);s.click('[data-au=up]');s.fill('#auMail','ali@firma.com');s.fill('#auPw','gizli12345');s.click('#auGo');s.wait_for_timeout(2000)
    ck('personel rozeti/rol kapısı yok',not s.is_visible('#gate'))
    s.click('.menu [data-go=prof]');s.wait_for_timeout(700);ck('personel ekip yazısı',s.inner_text('#teamBox')[:50]);ck('API kartı gizli',not s.is_visible('#akGo'))
    # personel kontrol + belge
    s.click('.menu [data-go=new]');s.wait_for_timeout(300)
    for k in range(4):
        ins=s.query_selector_all('#slots-out input[type=file]');ins[k].set_input_files(IMG);s.wait_for_timeout(250)
    s.fill('#pty','Mark Evans');s.fill('#ptyMail','mark@ornek.com');s.fill('#ptyTel','05551112233')
    s.click('#run-out');s.wait_for_timeout(3500)
    ck('yakın çekim sayısı',s.locator('#crops canvas').count())
    s.locator('#crops').scroll_into_view_if_needed();s.screenshot(path='/tmp/x_crops.png')
    s.click('.tabs [data-v=out]');s.wait_for_timeout(200);s.click('[data-doc=out]');s.wait_for_timeout(300);s.click('#sgGo');s.wait_for_timeout(4000)
    ck('belge',s.inner_text('#doc-out')[:30])
    s.click('[data-send=out]');s.wait_for_timeout(1500);ck('e-posta',s.inner_text('[data-sn=out]'))
    s.locator('#doc-out').scroll_into_view_if_needed();s.screenshot(path='/tmp/x_doc.png')
    o.reload();o.wait_for_timeout(1200);o.click('.menu [data-go=hist]');o.wait_for_timeout(800);ck('sahip personelin raporunu görür',o.locator('#recs .rec').count())
    o.click('.menu [data-go=prof]');o.wait_for_timeout(700);ck('ekip listesi',o.inner_text('#teamBox')[-60:])
    # kiracı linki çevrimdışı
    o.fill('#lkPlate','07 OFF 01');o.click('#lkGo');o.wait_for_timeout(800);url=o.inner_text('#lkUrl')
    c3=br.new_context(viewport={'width':390,'height':844},locale='tr-TR');k=page(c3)
    k.goto(url);k.wait_for_timeout(1200);ck('kiracı logosu',k.is_visible('#iLogo'))
    k.screenshot(path='/tmp/x_k.png')
    k.click('#start');k.wait_for_timeout(200)
    k.set_input_files('#stFile',IMG);k.wait_for_timeout(500);k.click('#stNext');k.wait_for_timeout(500)
    c3.set_offline(True)
    k.set_input_files('#stFile',IMG);k.wait_for_timeout(500);k.click('#stNext');k.wait_for_timeout(800)
    ck('kuyruk',k.inner_text('#qInfo'))
    for _ in range(4): k.click('#stSkip');k.wait_for_timeout(150)
    k.click('#finish');k.wait_for_timeout(800);ck('çevrimdışı uyarı',k.inner_text('#finishMsg')[:30])
    c3.set_offline(False);k.wait_for_timeout(1500);k.click('#finish');k.wait_for_timeout(3000)
    ck('gönderildi',k.is_visible('#sRes'))
    br.close()
for x in out: print(x)
print('hatalar:',errs)
