#!/usr/bin/env python3
"""Builds ONE self-contained HTML file from the Markdown documentation (no external files, works offline).

    python3 docs/html/build.py

Needs: python3 with markdown-it-py, and ImageMagick (`magick` or `convert`) to shrink the screenshots.
Diagrams: Mermaid blocks are taken from pre-rendered files in docs/html/diagrams/<hash>.svg. If a diagram changes,
its SVG has to be rendered again (the script then stops and names the missing hash).
"""
import base64, hashlib, html, os, re, shutil, subprocess, sys
from markdown_it import MarkdownIt

HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.dirname(HERE)
SRC = os.path.join(DOCS, 'en')
OUT = os.path.join(HERE, 'PB-Translation-Hub-documentation-en.html')
CHAPTERS = [
    ('README.md', 'ch00', 'Overview'),
    ('01-architecture.md', 'ch01', None), ('02-drupal-org.md', 'ch02', None), ('03-translation.md', 'ch03', None),
    ('04-languages.md', 'ch04', None), ('05-search-store-modules.md', 'ch05', None), ('06-data-api.md', 'ch06', None),
    ('07-operations.md', 'ch07', None), ('08-security.md', 'ch08', None), ('09-collaboration.md', 'ch09', None),
    ('10-requirements.md', 'ch10', None),
    ('11-cloudron.md', 'ch11', None),
    ('api-reference.md', 'ch12', 'Appendix: all API routes'),
]
IDS = {name: cid for name, cid, _ in CHAPTERS}
MAGICK = shutil.which('magick') or shutil.which('convert')


def slug(text):
    """Same rule as GitHub uses for heading anchors."""
    text = re.sub(r'[`*]', '', text.strip().lower())
    return re.sub(r'[^\w\- ]', '', text, flags=re.U).replace(' ', '-')


def image(path):
    data = subprocess.run([MAGICK, path, '-resize', '1400x>', '-strip', '-quality', '80', 'webp:-'], check=True, capture_output=True).stdout
    size = subprocess.run([MAGICK, 'identify', 'webp:-'] if MAGICK.endswith('magick') else ['identify', 'webp:-'], input=data, check=True, capture_output=True, text=False).stdout.decode()
    w, h = re.search(r' (\d+)x(\d+) ', size).groups()
    return 'data:image/webp;base64,' + base64.b64encode(data).decode(), w, h


def diagram(code):
    name = hashlib.sha1(code.encode()).hexdigest()[:12]
    path = os.path.join(HERE, 'diagrams', name + '.svg')
    if not os.path.exists(path):
        sys.exit(f'Diagram {name} has not been rendered yet (docs/html/diagrams/{name}.svg).')
    svg = open(path, encoding='utf-8').read()
    return f'<figure class="diagram">{svg}</figure>'


def convert(name, cid):
    text = open(os.path.join(SRC, name), encoding='utf-8').read()
    # navigation lines of the single files are replaced by the sidebar
    text = re.sub(r'^\[Back to the overview\]\(README\.md\)( · )?', '', text, flags=re.M)
    text = re.sub(r' · \[Deutsche Fassung\]\(\.\./de/README\.md\)', '', text)
    diagrams = []

    def keep(match):
        diagrams.append(diagram(match.group(1)))
        return f'\n@@DIAGRAM{len(diagrams) - 1}@@\n'
    text = re.sub(r'```mermaid\n(.*?)```', keep, text, flags=re.S)

    md = MarkdownIt('commonmark', {'html': False}).enable('table')
    tokens = md.parse(text)
    seen, sections, title = {}, [], None
    for i, token in enumerate(tokens):
        if token.type == 'heading_open':
            raw = tokens[i + 1].content
            base = slug(raw)
            n = seen.get(base, 0)
            seen[base] = n + 1
            anchor = base if n == 0 else f'{base}-{n}'
            level = int(token.tag[1])
            plain = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', raw).replace('`', '').replace('**', '')
            if level == 1 and title is None:
                title = plain
                token.attrSet('id', cid)
            else:
                token.attrSet('id', f'{cid}--{anchor}')
                if level == 2:
                    sections.append((f'{cid}--{anchor}', plain))
        for child in token.children or []:
            if child.type == 'link_open':
                href = child.attrGet('href') or ''
                if re.match(r'https?:', href):
                    child.attrSet('target', '_blank')
                    child.attrSet('rel', 'noopener noreferrer')
                    continue
                target, _, anchor = href.partition('#')
                target = target or name
                if target not in IDS:
                    sys.exit(f'{name}: link to unknown file {href}')
                child.attrSet('href', '#' + IDS[target] + (f'--{anchor}' if anchor else ''))
            elif child.type == 'image':
                src, w, h = image(os.path.normpath(os.path.join(SRC, child.attrGet('src'))))
                child.attrSet('src', src)
                child.attrSet('width', w)
                child.attrSet('height', h)
                child.attrSet('loading', 'lazy')
    body = md.renderer.render(tokens, md.options, {})
    body = re.sub(r'<p>@@DIAGRAM(\d+)@@</p>', lambda m: diagrams[int(m.group(1))], body)
    body = body.replace('<table>', '<div class="table"><table>').replace('</table>', '</table></div>')
    body = body.replace('<blockquote>', '<blockquote class="note">')
    body = re.sub(r'<p>\s*</p>', '', body)
    return body, title, sections


CSS = """
:root{--bg:#fff;--fg:#1b2340;--muted:#5b6482;--line:#dfe3ee;--soft:#f4f6fb;--accent:#006aa9;--nav:#12285f;--navfg:#e8ecfa;--navmuted:#aab4d6}
@media (prefers-color-scheme:dark){:root{--bg:#0f1424;--fg:#e4e8f5;--muted:#9aa4c4;--line:#2a3252;--soft:#18203a;--accent:#59c1ef;--nav:#0a0f1f}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 "Noto Sans",system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
a{color:var(--accent)}a:focus-visible,summary:focus-visible{outline:2px solid #009cde;outline-offset:2px}
.skip{position:absolute;left:-999px}.skip:focus{left:8px;top:8px;background:var(--bg);padding:8px 12px;z-index:20}
nav{position:fixed;inset:0 auto 0 0;width:19rem;overflow:auto;background:var(--nav);color:var(--navfg);padding:1.25rem 1rem 3rem;font-size:.92rem;line-height:1.45}
nav .brand{font-weight:700;font-size:1.1rem;margin:0 0 .15rem}nav .date{color:var(--navmuted);margin:0 0 1rem;font-size:.82rem}
nav ol{list-style:none;margin:0;padding:0}nav li{margin:.1rem 0}
nav a{display:block;color:var(--navfg);text-decoration:none;padding:.28rem .5rem;border-radius:6px}
nav a:hover{background:rgba(255,255,255,.1)}nav a.on{background:#009cde;color:#06122e;font-weight:600}
nav ol ol{display:none;margin:.1rem 0 .4rem .6rem;border-left:1px solid rgba(255,255,255,.2);padding-left:.4rem}
nav li.open>ol{display:block}nav ol ol a{color:var(--navmuted);font-size:.86rem}
#toggle{display:none}
main{margin-left:19rem;padding:2rem clamp(1rem,4vw,3.5rem) 5rem}
section{max-width:60rem;margin:0 auto 2.5rem;padding-bottom:2.5rem;border-bottom:1px solid var(--line)}
h1{font-size:1.9rem;line-height:1.25;margin:.2rem 0 1rem;text-wrap:balance}h2{font-size:1.35rem;margin:2.2rem 0 .8rem;line-height:1.3}
h3{font-size:1.1rem;margin:1.7rem 0 .6rem}h4{font-size:1rem}h1,h2,h3,h4{scroll-margin-top:1rem}
p,li{max-width:46rem}
img{max-width:100%;height:auto;border:1px solid var(--line);border-radius:8px;display:block;margin:.5rem 0}
.table{overflow-x:auto;margin:1rem 0}table{border-collapse:collapse;font-size:.92rem;min-width:min(100%,32rem)}
th,td{border:1px solid var(--line);padding:.45rem .7rem;text-align:left;vertical-align:top}th{background:var(--soft)}
code{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:.88em;background:var(--soft);padding:.08em .3em;border-radius:4px;overflow-wrap:anywhere}
pre{background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:.9rem 1rem;overflow:auto;line-height:1.5}pre code{background:none;padding:0;overflow-wrap:normal}
.note{margin:1rem 0;padding:.6rem 1rem;border-left:4px solid #ffc423;background:var(--soft);border-radius:0 8px 8px 0}
.diagram{margin:1.2rem 0;padding:1rem;background:#fff;border:1px solid var(--line);border-radius:8px;overflow:auto;text-align:center}
.diagram svg{height:auto;max-width:100%}
.top{font-size:.85rem}
@media (max-width:900px){
 nav{position:sticky;inset:auto;top:0;width:auto;max-height:100vh;padding:.7rem 1rem;z-index:10}
 nav .date{display:none}nav .brand{margin:0;display:flex;justify-content:space-between;align-items:center}
 #toggle{display:inline-block;background:#009cde;color:#06122e;border:0;border-radius:999px;padding:.35rem .9rem;font:600 .85rem system-ui}
 nav>ol{display:none;margin-top:.6rem}nav.show>ol{display:block}
 main{margin-left:0;padding:1.25rem 1rem 4rem}h1,h2,h3,h4{scroll-margin-top:4rem}
}
@media print{
 :root{--bg:#fff;--fg:#000;--muted:#444;--line:#bbb;--soft:#f3f3f3;--accent:#004b7a}
 nav,.skip,.top{display:none}main{margin:0;padding:0;max-width:none}section{break-before:page;border:0}section:first-of-type{break-before:auto}
 img,.diagram,tr,pre{break-inside:avoid}p,li{max-width:none}
}
"""

JS = """
const nav=document.querySelector('nav'),btn=document.getElementById('toggle');
btn.addEventListener('click',()=>{const o=nav.classList.toggle('show');btn.setAttribute('aria-expanded',o)});
nav.addEventListener('click',e=>{if(e.target.closest('a')){nav.classList.remove('show');btn.setAttribute('aria-expanded','false')}});
const links=new Map([...nav.querySelectorAll('a')].map(a=>[a.getAttribute('href').slice(1),a]));
const marks=[...document.querySelectorAll('main h1[id],main h2[id]')].filter(h=>links.has(h.id));
let current;
function spy(){
 let best=marks[0];for(const h of marks){if(h.getBoundingClientRect().top<140)best=h;else break}
 if(!best||best.id===current)return;current=best.id;
 nav.querySelectorAll('.on').forEach(a=>{a.classList.remove('on');a.removeAttribute('aria-current')});
 const a=links.get(current);a.classList.add('on');a.setAttribute('aria-current','location');
 const chapter=current.split('--')[0];
 nav.querySelectorAll('li[data-ch]').forEach(li=>li.classList.toggle('open',li.dataset.ch===chapter));
 if(getComputedStyle(nav).position==='fixed'){const r=a.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight)a.scrollIntoView({block:'center'})}
}
addEventListener('scroll',spy,{passive:true});spy();
"""


def main():
    if not MAGICK:
        sys.exit('ImageMagick is missing.')
    sections_html, menu = [], []
    for name, cid, label in CHAPTERS:
        body, title, subs = convert(name, cid)
        label = label or title
        sections_html.append(f'<section aria-labelledby="{cid}">\n{body}<p class="top"><a href="#ch00">Back to the contents</a></p>\n</section>')
        inner = ''.join(f'<li><a href="#{a}">{html.escape(t)}</a></li>' for a, t in subs)
        menu.append(f'<li data-ch="{cid}"><a href="#{cid}">{html.escape(label)}</a>{"<ol>" + inner + "</ol>" if inner and cid != "ch12" else ""}</li>')
    date = re.search(r'As of (\d{1,2} \w+ \d{4})', open(os.path.join(SRC, 'README.md'), encoding='utf-8').read())
    page = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>PB Translation Hub: technical documentation</title>
<style>{CSS}</style>
</head>
<body>
<a class="skip" href="#ch00">Skip to the content</a>
<nav aria-label="Contents">
<div class="brand">PB Translation Hub <button id="toggle" type="button" aria-expanded="false">Contents</button></div>
<p class="date">Technical documentation{" · " + date.group(1) if date else ""}</p>
<ol>{"".join(menu)}</ol>
</nav>
<main>
{"".join(sections_html)}
</main>
<script>{JS}</script>
</body>
</html>
'''
    open(OUT, 'w', encoding='utf-8').write(page)
    ids = set(re.findall(r'\sid="([^"]+)"', page))
    missing = sorted({h for h in re.findall(r'href="#([^"]+)"', page) if h not in ids})
    external = re.findall(r'(?:src|href)="(?!#|data:|https?:)([^"]+)"', page)
    print(f'{OUT}\n{os.path.getsize(OUT) / 1048576:.1f} MB, {len(CHAPTERS)} chapters, {page.count("<img ")} images, '
          f'{page.count(chr(60) + "figure class=")} diagrams\nbroken internal links: {missing or "none"}\nreferences to local files: {external or "none"}')


main()
