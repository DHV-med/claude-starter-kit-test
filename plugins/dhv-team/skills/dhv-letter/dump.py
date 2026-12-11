# -*- coding: utf-8 -*-
"""Print a Word file's text, tables and the formatting that matters for the DHV letter pass.

    python -P dump.py "<file.docx>" > dump.txt     (set PYTHONIOENCODING=utf-8 first)

Per paragraph: index, style, RTL marker present (bidi), forced alignment (jc), bold, size, text.
Ends with counts to copy into the content file's "expect".
"""
import sys
import docx
from docx.oxml.ns import qn

d = docx.Document(sys.argv[1])
s = d.sections[0]
print(f"page {s.page_width.mm:.0f}x{s.page_height.mm:.0f}mm, section RTL: {s._sectPr.find(qn('w:bidi')) is not None}")
for kind in ("header", "footer"):
    h = getattr(s, kind)
    print(kind, [p.text for p in h.paragraphs if p.text], "images:", len(h._element.findall('.//' + qn('w:drawing'))))

body = d.element.body
n_p = 0
for el in body.iterchildren():
    if el.tag == qn("w:p"):
        p = docx.text.paragraph.Paragraph(el, d)
        if not p.text.strip():
            continue
        n_p += 1
        pPr = el.pPr
        bidi = pPr is not None and pPr.find(qn("w:bidi")) is not None
        jc = pPr.find(qn("w:jc")) if pPr is not None else None
        bold = any(r.bold for r in p.runs)
        size = {r.font.size.pt for r in p.runs if r.font.size}
        print(f"P{n_p:02d} [{p.style.name}] bidi={bidi} jc={jc.get(qn('w:val')) if jc is not None else '-'}"
              f" bold={bold} size={sorted(size) or '-'} | {p.text}")
    elif el.tag == qn("w:tbl"):
        t = docx.table.Table(el, d)
        print(f"TABLE {len(t.rows)} rows x {len(t.columns)} cols")
        for r in t.rows:
            print("   " + " | ".join(c.text for c in r.cells))
print(f"COUNTS non-empty paragraphs={n_p} tables={len(d.tables)} "
      f"table_rows={[len(t.rows) for t in d.tables]} images={len(d.inline_shapes)}")
