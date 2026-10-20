#!/usr/bin/env python3
"""
Render the audit's Markdown files into ONE self-contained HTML page (no external assets), for reading in any browser
and printing to PDF. Standard library only; handles the Markdown the report uses: headings, paragraphs, bullet and
numbered lists (nested by indentation), pipe tables, fenced code blocks, block quotes, horizontal rules, **bold**,
*italic*, `code`, [links](url) and footnote-style superscripts left as text.

  python3 product-audit/scripts/md2html.py --out product-audit/BENCHMARK_REPORT.html \
      product-audit/BENCHMARK_REPORT.md product-audit/report/01-bust-results.md ... product-audit/HOSTING_ESTIMATE.md
"""
import argparse
import html
import os
import re

ap = argparse.ArgumentParser()
ap.add_argument('--out', required=True)
ap.add_argument('--title', default='Engine audit report')
ap.add_argument('files', nargs='+')
a = ap.parse_args()

slugs = {}


def slug(text):
    s = re.sub(r'[^a-z0-9]+', '-', re.sub(r'<[^>]+>', '', text).lower()).strip('-') or 'section'
    n = slugs.get(s, 0)
    slugs[s] = n + 1
    return s if n == 0 else f'{s}-{n}'


LINK_MAP = {}  # markdown file path -> anchor of its first heading (cross-document links become in-page links)


def inline(t):
    # code spans become placeholders first, so bold/italic/link markup may span across them
    codes = []

    def keep(m):
        codes.append(f'<code>{html.escape(m.group(1))}</code>')
        return f'\x00{len(codes) - 1}\x00'

    p = re.sub(r'`([^`]+)`', keep, t)
    p = html.escape(p, quote=False)

    def link(m):
        label, url = m.group(1), m.group(2)
        base = url.split('#')[0]
        key = os.path.basename(base)
        if key in LINK_MAP:
            url = '#' + (url.split('#')[1] if '#' in url else LINK_MAP[key])
        return f'<a href="{html.escape(url, quote=True)}">{label}</a>'

    p = re.sub(r'\[([^\]]+)\]\(([^)\s]+)\)', link, p)
    p = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', p)
    p = re.sub(r'(?<![\w*])\*([^*\n]+)\*(?![\w*])', r'<em>\1</em>', p)
    return re.sub('\x00(\\d+)\x00', lambda m: codes[int(m.group(1))], p)


def is_table_sep(line):
    return bool(re.match(r'^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$', line))


def cells(line):
    s = line.strip()
    if s.startswith('|'):
        s = s[1:]
    if s.endswith('|'):
        s = s[:-1]
    # split on | not inside backticks
    res, cur, tick = [], '', False
    for ch in s:
        if ch == '`':
            tick = not tick
        if ch == '|' and not tick:
            res.append(cur)
            cur = ''
        else:
            cur += ch
    res.append(cur)
    return [c.strip() for c in res]


def convert(md, toc):
    lines = md.split('\n')
    out = []
    i = 0
    para = []

    def flush():
        if para:
            out.append('<p>' + inline(' '.join(x.strip() for x in para)) + '</p>')
            para.clear()

    while i < len(lines):
        line = lines[i]
        if line.strip().startswith('```'):
            flush()
            j = i + 1
            buf = []
            while j < len(lines) and not lines[j].strip().startswith('```'):
                buf.append(lines[j])
                j += 1
            out.append('<pre><code>' + html.escape('\n'.join(buf)) + '</code></pre>')
            i = j + 1
            continue
        m = re.match(r'^(#{1,6})\s+(.*)$', line)
        if m:
            flush()
            level = len(m.group(1))
            text = inline(m.group(2).strip())
            sid = slug(m.group(2))
            if level <= 3:
                toc.append((level, sid, re.sub(r'<[^>]+>', '', text)))
            out.append(f'<h{level} id="{sid}">{text}</h{level}>')
            i += 1
            continue
        if re.match(r'^\s*(-{3,}|\*{3,}|_{3,})\s*$', line):
            flush()
            out.append('<hr>')
            i += 1
            continue
        if '|' in line and i + 1 < len(lines) and is_table_sep(lines[i + 1]):
            flush()
            head = cells(line)
            aligns = []
            for c in cells(lines[i + 1]):
                c = c.strip()
                aligns.append('right' if c.endswith(':') and not c.startswith(':') else 'center' if c.startswith(':') and c.endswith(':') else 'left')
            rows = []
            j = i + 2
            while j < len(lines) and '|' in lines[j] and lines[j].strip():
                rows.append(cells(lines[j]))
                j += 1
            t = ['<div class="tw"><table><thead><tr>']
            for k, h in enumerate(head):
                t.append(f'<th style="text-align:{aligns[k] if k < len(aligns) else "left"}">{inline(h)}</th>')
            t.append('</tr></thead><tbody>')
            for r in rows:
                t.append('<tr>' + ''.join(f'<td style="text-align:{aligns[k] if k < len(aligns) else "left"}">{inline(c)}</td>' for k, c in enumerate(r)) + '</tr>')
            t.append('</tbody></table></div>')
            out.append(''.join(t))
            i = j
            continue
        if re.match(r'^\s*>\s?', line):
            flush()
            buf = []
            while i < len(lines) and re.match(r'^\s*>\s?', lines[i]):
                buf.append(re.sub(r'^\s*>\s?', '', lines[i]))
                i += 1
            out.append('<blockquote>' + convert('\n'.join(buf), []) + '</blockquote>')
            continue
        lm = re.match(r'^(\s*)([-*+]|\d+[.)])\s+(.*)$', line)
        if lm:
            flush()
            # gather the whole list block (items + indented continuation lines)
            block = []
            while i < len(lines) and (re.match(r'^(\s*)([-*+]|\d+[.)])\s+', lines[i]) or (lines[i].startswith('  ') and lines[i].strip() and block)):
                block.append(lines[i])
                i += 1
            out.append(render_list(block))
            continue
        if not line.strip():
            flush()
            i += 1
            continue
        para.append(line)
        i += 1
    flush()
    return '\n'.join(out)


def render_list(block):
    # items with their indentation; continuation lines join the previous item
    items = []
    for ln in block:
        m = re.match(r'^(\s*)([-*+]|\d+[.)])\s+(.*)$', ln)
        if m:
            items.append([len(m.group(1).replace('\t', '    ')), m.group(2)[0].isdigit(), m.group(3)])
        elif items:
            items[-1][2] += ' ' + ln.strip()
    html_out = []
    stack = []  # (indent, ordered)
    for ind, ordered, text in items:
        while stack and ind < stack[-1][0]:
            html_out.append('</li></ol>' if stack[-1][1] else '</li></ul>')
            stack.pop()
        if not stack or ind > stack[-1][0]:
            html_out.append('<ol>' if ordered else '<ul>')
            stack.append((ind, ordered))
        else:
            html_out.append('</li>')
        html_out.append('<li>' + inline(text))
    while stack:
        html_out.append('</li></ol>' if stack[-1][1] else '</li></ul>')
        stack.pop()
    return ''.join(html_out)


bodies = []
toc = []
docs = [(f, open(f, encoding='utf-8').read()) for f in a.files]
# pre-compute the anchor of each document's first heading so cross-file links resolve inside the page
for f, md in docs:
    m = re.search(r'^#{1,6}\s+(.*)$', md, re.M)
    if m:
        s = re.sub(r'[^a-z0-9]+', '-', re.sub(r'<[^>]+>', '', m.group(1)).lower()).strip('-')
        LINK_MAP[os.path.basename(f)] = s
for f, md in docs:
    bodies.append(f'<section class="doc" data-src="{html.escape(f)}">' + convert(md, toc) + '</section>')
toc_html = '<nav class="toc"><div class="toc-title">Contents</div><ul>' + ''.join(
    f'<li class="l{lvl}"><a href="#{sid}">{html.escape(txt)}</a></li>' for lvl, sid, txt in toc) + '</ul></nav>'
CSS = """
:root{--bg:#ffffff;--fg:#1b1f24;--muted:#57606a;--line:#d0d7de;--soft:#f6f8fa;--accent:#0b5cad;--code:#eff2f5}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#0f1115;--fg:#e6e8eb;--muted:#9aa4af;--line:#30363d;--soft:#161b22;--accent:#6cb6ff;--code:#1f242c}}
:root[data-theme="dark"]{--bg:#0f1115;--fg:#e6e8eb;--muted:#9aa4af;--line:#30363d;--soft:#161b22;--accent:#6cb6ff;--code:#1f242c}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
.wrap{max-width:1080px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:1.9em;margin:.2em 0 .6em}h2{font-size:1.45em;margin:1.8em 0 .6em;padding-top:.4em;border-top:1px solid var(--line)}
h3{font-size:1.15em;margin:1.4em 0 .5em}h4{font-size:1em;margin:1.2em 0 .4em}
a{color:var(--accent)}code{background:var(--code);padding:.1em .35em;border-radius:4px;font:12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-word}
pre{background:var(--code);padding:12px;border-radius:6px;overflow-x:auto}pre code{padding:0;background:none}
.tw{overflow-x:auto;margin:.8em 0}table{border-collapse:collapse;font-size:13.5px;min-width:50%}
th,td{border:1px solid var(--line);padding:5px 8px;vertical-align:top}th{background:var(--soft)}
blockquote{margin:.8em 0;padding:.2em 1em;border-left:4px solid var(--line);color:var(--muted)}
.toc{background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:12px 16px;margin:0 0 24px}
.toc ul{list-style:none;margin:0;padding:0;columns:2;column-gap:28px}.toc li{margin:2px 0;break-inside:avoid}
.toc .l2{padding-left:12px}.toc .l3{padding-left:24px;font-size:.92em}.toc-title{font-weight:600;margin-bottom:6px}
.doc{margin-bottom:32px}.meta{color:var(--muted);font-size:.9em}
@media (max-width:700px){.toc ul{columns:1}}
@media print{.toc{break-after:page}h2{break-before:page}a{color:inherit}}
"""
page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(a.title)}</title><style>{CSS}</style></head><body><div class="wrap">
<p class="meta">Rendered from {len(a.files)} Markdown file(s) of the engine audit (product-audit/). Print to PDF from the browser if needed.</p>
{toc_html}
{''.join(bodies)}
</div></body></html>"""
open(a.out, 'w', encoding='utf-8').write(page)
print(f'wrote {a.out} ({len(page):,} bytes, {len(toc)} headings)')
