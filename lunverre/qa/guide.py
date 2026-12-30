"""Build the offline user's guide. Run from the repository root with markdown-it-py."""
from base64 import b64encode
from pathlib import Path
import re
from markdown_it import MarkdownIt

release = "https://github.com/kyomi-ml/lunverre"
md = MarkdownIt("commonmark").enable("table")
sections = {
    "GUIDE.md": ("start", "Руководство"),
    "INSTALL.md": ("setup", "Установка"),
    "../PRIVACY.md": ("data", "Данные"),
    "AUDIT-3.2.0.md": ("tests", "Проверки 3.2"),
    "QA.md": ("history", "Архив 3.1"),
}
images = {}


def link(original):
    url = original.group(1)
    if url.startswith("https://"):
        return original[0]
    if url == "../README.md":
        return 'href="#top"'
    if url.startswith('docs/'):
        url = url[5:]
    if url in sections:
        return 'href="#' + sections[url][0] + '"'
    if url.endswith(".png"):
        return 'href="#' + Path(url).stem + '"'
    base = release + '/blob/v3.2.0/'
    return 'href="' + base + (url[3:] if url.startswith('../') else 'docs/' + url) + '"'


def image(url):
    path = (Path('docs') / url).resolve()
    assert Path('media').resolve() in path.parents
    images[path.stem] = True
    return 'id="' + path.stem + '" src="data:image/png;base64,' + b64encode(path.read_bytes()).decode() + '"'


def section(file):
    text = (Path('docs') / file).read_text(encoding="utf-8").replace("[!WARNING]", "**Важно**")
    result = re.sub('href="([^"]+)"', link, md.render(text))
    result = re.sub('src="([^"]+)"', lambda m: image(m[1]), result)
    result = result.replace('<table>', '<div class="table"><table>').replace('</table>', '</table></div>')
    return '<section id="' + sections[file][0] + '">' + result + '</section>'


nav = "".join(f'<a href="#{key}">{text}</a>' for key, text in sections.values())
html = """<!doctype html><html lang="ru"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'">
<title>Lunverre 3.2.0 · Руководство</title>
<style>
*{box-sizing:border-box}html{scroll-padding-top:80px;color-scheme:dark}
body{margin:auto;max-width:1120px;padding:0 24px 12vh;background:#0d0e10;color:#dbdce0;font:17px/1.62 "Segoe UI",sans-serif}
nav{display:flex;align-items:center;gap:24px;position:sticky;top:0;background:#0d0e10f7;padding:15px 0;overflow:auto;z-index:1}
nav a{text-decoration:none;white-space:nowrap}nav strong{margin-right:auto;letter-spacing:-.04em;font-size:21px}
a{color:white;text-underline-offset:.2em}a:focus-visible{outline:2px solid white;outline-offset:3px}
h1,h2,h3{color:white;line-height:1.16;letter-spacing:-.035em;margin-top:1.7em}h1{font-size:clamp(32px,5vw,50px)}
p,li{max-width:87ch}li+li{margin-top:8px}blockquote{margin:1rem 0;border-left:3px solid silver;padding:.25rem 1rem;background:#1a1b1e}
img{width:100%;border-radius:16px;display:block}table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:14px 12px;border-bottom:1px solid #37383d}th{background:#1c1d20}td{overflow-wrap:anywhere}
td:has(img){width:43%}td img{min-width:210px;border-radius:8px}td img:target{outline:2px solid silver}
code{font: .91em/1.6 Consolas,monospace;overflow-wrap:anywhere;color:white}pre{padding:16px;border-radius:14px;background:#1a1b1e}
pre,.table{overflow:auto}section{margin:42px 0 75px}
@media(max-width:670px){body{padding:0 15px;font-size:16px}nav{gap:15px;font-size:14px}nav strong{display:none}
table:has(img) tr,table:has(img) td{display:block;width:100%}table:has(img) thead{display:none}}
@media print{body,a,code,h1,h2,h3{color:black;background:white}nav{display:none}section{break-before:page}tr{break-inside:avoid}pre{white-space:pre-wrap}}
</style>
<body id="top"><nav><strong>Lunverre</strong>""" + nav + '</nav><main><img alt="Lunverre 3.2" ' + image('../media/cover.png') + '>'
html += ''.join(section(file) for file in sections) + '</main></body></html>'
assert len(images) == 13
Path("dist").mkdir(exist_ok=True)
Path("dist/Lunverre-3.2.0-Guide.html").write_text(html, encoding="utf-8")
