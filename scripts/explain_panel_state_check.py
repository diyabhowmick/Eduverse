"""The reader's Explain panel keeps its state across tab switches.

Opens a word, follows a link one level deeper, sends Eddie a message, marks the panel's DOM node, then visits every
other tab in the side panel (Notes, Saved, Mistakes, and This page / This topic when key points are on) and comes back.
FAILS if the panel was rebuilt on a tab switch: a new node, the trail gone or the Eddie chat gone. This has already
broken twice (only Explain was rendered, and the side panel's wrapper changed key with the tab), and it is the state
feature A exists to keep. Checked in the side panel and the large view, Reading view and Page view, and the phone sheet.

Needs a running server with the demo book prepared and its frontend built, Playwright and Chrome:
    python scripts/explain_panel_state_check.py [base url, default http://127.0.0.1:8000]
EV_STUDENT_EMAIL / EV_STUDENT_PASSWORD pick the student (the demo student by default). Exits 1 on any failure.
"""
import json, os, re, sys, urllib.request
from playwright.sync_api import sync_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8000').rstrip('/')
SECURITY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'backend', 'app', 'security.py')
COOKIE = re.search(r'^COOKIE\s*=\s*"([^"]+)"', open(SECURITY, encoding='utf-8').read(), re.M).group(1)   # Page view's images need it

req = urllib.request.Request(B + '/api/auth/login', headers={'content-type': 'application/json'}, data=json.dumps({
    'email': os.environ.get('EV_STUDENT_EMAIL', 'student@eduverse.local'), 'password': os.environ.get('EV_STUDENT_PASSWORD', 'Student@123'),
    'portal': 'student'}).encode())
ST = json.loads(urllib.request.urlopen(req, timeout=60).read())

STATE = """() => { const x = document.querySelector('.xp'); return { same: !!x && x.dataset.mark === 'm', visible: !!x && !!x.offsetParent,
  trail: [...document.querySelectorAll('.xp-chips .xp-chip')].map(b => b.innerText.replace(/\\s+/g, ' ')).join(' > '),
  chat: document.querySelectorAll('.xc-list .xc-msg').length } }"""
res = []
def ok(name, cond, info=''): res.append(cond); print('PASS' if cond else 'FAIL', name, info)

def run(p, label, width, view, root):
    b = p.chromium.launch(channel='chrome')
    ctx = b.new_context(viewport={'width': width, 'height': 900 if width > 500 else 844}, reduced_motion='reduce', is_mobile=width < 500, has_touch=width < 500)
    ctx.add_init_script(f"""localStorage.setItem('ev_token',{json.dumps(ST['token'])});localStorage.setItem('ev_user',{json.dumps(json.dumps(ST['user']))});
      sessionStorage.setItem('ev_ck','1');localStorage.setItem('ev_intro_seen','1');localStorage.setItem('ev_hint_kw','1');localStorage.setItem('ev_view','{view}')""")
    ctx.add_cookies([{'name': COOKIE, 'value': ST['token'], 'url': B + '/api/'}])
    pg = ctx.new_page()
    pg.goto(B + '/student/read/1?ch=1', wait_until='load')
    kw = '.pv-kw' if view == 'page' else '.spage .kw:not(.demo)'
    pg.wait_for_selector(kw, state='attached'); pg.wait_for_timeout(1500)
    # a click in the element itself: the key points button can sit over the first words
    pg.locator(kw + ('' if view == 'page' else ':visible')).nth(2).evaluate('e => e.click()')
    pg.wait_for_selector('.xp-text'); pg.wait_for_timeout(2500)
    pg.locator('.xp-link').first.click(); pg.wait_for_timeout(2500)
    box = pg.locator("input[aria-label='Ask Eddie']:visible").first
    box.fill('Can you say that more simply?'); box.press('Enter'); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelector('.xp').dataset.mark = 'm'")
    base = pg.evaluate(STATE)
    ok(f'[{label}] set up: one level deeper, one Eddie reply', ' > ' in base['trail'] and base['chat'] >= 2, base)
    tabs = [t for t in pg.evaluate(f"[...document.querySelectorAll('{root} .rd-tabs button')].map(b => b.firstChild.textContent.trim())") if t != 'Explain']
    def visit(scope, t):
        pg.locator(f"{scope} .rd-tabs button:has-text('{t}')").first.click(); pg.wait_for_timeout(600)
        on = pg.evaluate(STATE)
        pg.locator(f"{scope} .rd-tabs button:has-text('Explain')").first.click(); pg.wait_for_timeout(600)
        return on, pg.evaluate(STATE)
    for t in tabs:
        on, back = visit(root, t)
        ok(f'[{label}] {t} and back', on['same'] and not on['visible'] and back['same'] and back['visible']
           and back['trail'] == base['trail'] and back['chat'] == base['chat'], back)
    if width > 500:
        pg.locator('.xp-grow').click(); pg.wait_for_selector('.sside.focus'); pg.wait_for_timeout(600)
        for t in tabs:
            on, back = visit('.sside.focus', t)
            ok(f'[{label}, large view] {t} and back', back['same'] and back['visible'] and back['trail'] == base['trail'] and back['chat'] == base['chat'], back)
    b.close()

with sync_playwright() as p:
    run(p, 'Reading view', 1440, 'flow', '.sside')
    run(p, 'Page view', 1440, 'page', '.sside')
    run(p, 'phone sheet', 390, 'flow', '.sheet')
print(f'SUMMARY {sum(res)} of {len(res)} passed')
sys.exit(0 if all(res) else 1)
