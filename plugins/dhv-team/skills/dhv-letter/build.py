# -*- coding: utf-8 -*-
"""Build a DHVmed-branded, right-to-left Hebrew letter (.docx) from a content JSON.

Reuses a colleague's DHV minutes compiler (bundled in vendor/) for the brand colours, logo, footer strip and RTL helpers
(imported, never edited). Schema: see SKILL.md.

    python build.py content.json "out.docx"            # dry run: counts + checks, writes nothing
    python build.py content.json "out.docx" --write    # writes the file
    python build.py content.json "out.docx" --write --render DIR   # + PDF->PNG page images in DIR
"""
import json, sys, pathlib
from collections import Counter
from docx import Document
from docx.shared import Mm

COMPILER = pathlib.Path(__file__).resolve().parent / "vendor" / "templates" / "meeting-summary"  # bundled copy, see vendor/README.md
sys.path.insert(0, str(COMPILER))
import mom_compiler as m  # brand tokens + _para_rtl/_txt/_tbl/_cell/_extra_table

BODY = 11
TYPES = {"to", "subject", "p", "heading", "list", "table", "signoff", "note", "space"}


def check(c):
    """Return (counts, problems). counts are what the file will hold; compared with c['expect']."""
    blocks = c.get("blocks", [])
    n = Counter(b.get("type") for b in blocks)
    counts = {"p": n["p"], "list_items": sum(len(b["items"]) for b in blocks if b.get("type") == "list"),
              "table_rows": sum(len(b["rows"]) for b in blocks if b.get("type") == "table")}
    probs = []
    bad = sorted({b.get("type") for b in blocks} - TYPES)
    if bad:
        probs.append(f"unknown block types {bad}")
    raw = json.dumps(c, ensure_ascii=False)
    if "–" in raw or "—" in raw:
        probs.append("en/em dash present - house rule is a plain '-'")
    exp = c.get("expect")
    if not exp:
        probs.append("no 'expect' counts - write them from the source dump")
    else:
        for k, v in exp.items():
            if counts.get(k) != v:
                probs.append(f"{k}: expected {v}, content has {counts.get(k)}")
    if len(c.get("strip", [])) not in (0, 3):
        probs.append("strip must have 3 values or be absent")
    return counts, probs


def para(doc, text="", size=BODY, color=None, bold=False, sb=0, sa=4, line=1.2):
    p = doc.add_paragraph()
    m._para_rtl(p, sb=sb, sa=sa, line=line)
    if text:
        m._txt(p, text, size=size, color=color or m.INK, bold=bold)
    return p


def build(c, out):
    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    sec.top_margin, sec.bottom_margin = Mm(32), Mm(28)
    sec.right_margin, sec.left_margin = Mm(20), Mm(22.5)
    sec.header_distance, sec.footer_distance = Mm(10), Mm(10)
    sec._sectPr.append(m._el("w:bidi"))

    # header: logo on the left; optional 3-row info strip on the right (as in the house minutes)
    hdr = sec.header
    hdr.is_linked_to_previous = False
    for p in list(hdr.paragraphs):
        p._p.getparent().remove(p._p)
    ht = hdr.add_table(rows=3, cols=3, width=Mm(m.TEXT_W))
    m._tbl(ht, [24, 55, 88.5], borders=False)
    strip, labels = c.get("strip"), c.get("strip_labels", ["נושא", "סימוכין", "תאריך"])
    for i in range(3):
        if strip:
            m._cell(ht.cell(i, 0), labels[i], size=8.5, color=m.BLUE, bold=True, sb=0.5, sa=0.5)
            m._cell(ht.cell(i, 1), strip[i], size=8.5, color=m.INK, sb=0.5, sa=0.5)
            m._cell_borders(ht.cell(i, 0)); m._cell_borders(ht.cell(i, 1))
        else:
            m._no_borders(ht.cell(i, 0)); m._no_borders(ht.cell(i, 1))
    ht.cell(0, 2).merge(ht.cell(2, 2))
    lc = ht.cell(0, 2); m._no_borders(lc)
    lp = lc.paragraphs[0]; m._para_rtl(lp)
    lp.add_run().add_picture(m.LOGO_PNG, height=Mm(14))

    fp = sec.footer.paragraphs[0]
    m._para_rtl(fp)
    fp.add_run().add_picture(m.FOOTER_PNG, width=Mm(m.TEXT_W))

    for b in c["blocks"]:
        t = b["type"]
        if t == "to":            # first line plain ("לכבוד"), the rest bold navy
            for i, line in enumerate(b["lines"]):
                para(doc, line, color=m.NAVY, bold=i > 0, sa=0, sb=10 if i == 0 else 0)
            para(doc, sa=4)
        elif t == "subject":
            para(doc, b["text"], size=12, color=m.NAVY, bold=True, sa=10, line=1.25)
        elif t == "p":
            para(doc, b["text"], bold=b.get("bold", False))
        elif t == "heading":
            para(doc, b["text"], color=m.NAVY, bold=True, sb=6, sa=3)
        elif t == "list":        # numbered as a 2-column table: real Word numbering reorders in RTL
            rq = doc.add_table(rows=len(b["items"]), cols=2)
            m._tbl(rq, [10, m.TEXT_W - 10], borders=False)
            for i, it in enumerate(b["items"]):
                m._cell(rq.cell(i, 0), f"{i + 1}.", size=BODY, color=m.BLUE, bold=True)
                m._cell(rq.cell(i, 1), it, size=BODY, color=m.INK, line=1.2)
            para(doc, sa=2, line=1.0)
        elif t == "table":
            rows = [[str(i + 1)] + r for i, r in enumerate(b["rows"])] if b.get("numbered", True) else b["rows"]
            cols = (["מס׳"] if b.get("numbered", True) else []) + b["columns"]
            m._extra_table(doc, {"title": b.get("title", ""), "columns": cols, "rows": rows})
            if b.get("widths"):  # optional mm per column (right to left); the vendor helper splits evenly
                tb = doc.tables[-1]
                for row in tb.rows:
                    for cell, w in zip(row.cells, b["widths"]):
                        cell.width = Mm(w)
                for col, w in zip(tb.columns, b["widths"]):
                    col.width = Mm(w)
            # keep title + table on one page
            doc.paragraphs[-1].paragraph_format.keep_with_next = True
            for row in doc.tables[-1].rows[:-1]:
                for cell in row.cells:
                    for p in cell.paragraphs:
                        p.paragraph_format.keep_with_next = True
        elif t == "signoff":     # last line bold navy (the company); keep the block together
            lines = b["lines"]
            for i, line in enumerate(lines):
                p = para(doc, line, color=m.NAVY if i == len(lines) - 1 else m.INK,
                         bold=i == len(lines) - 1, sa=0, sb=8 if i == 0 else 0)
                p.paragraph_format.keep_with_next = i < len(lines) - 1
        elif t == "note":
            para(doc, b["text"], size=9, color=m.GREYTXT, sb=8, sa=0)
        elif t == "space":
            para(doc, sa=b.get("pt", 6))

    out.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out)


def render(docx, outdir):
    """Word -> PDF -> PNG per page (80 dpi). Returns the page count."""
    import win32com.client, fitz
    outdir = outdir.resolve()  # Word resolves a relative path against its own folder, not ours
    outdir.mkdir(parents=True, exist_ok=True)
    pdf = outdir / "preview.pdf"
    w = win32com.client.DispatchEx("Word.Application"); w.Visible = False
    try:
        d = w.Documents.Open(str(docx), False, True)
        d.ExportAsFixedFormat(str(pdf), 17); d.Close(False)
    finally:
        w.Quit()
    doc = fitz.open(pdf)
    for i, pg in enumerate(doc):
        pg.get_pixmap(dpi=80).save(str(outdir / f"page{i + 1}.png"))
    n = len(doc); doc.close(); pdf.unlink()
    return n


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    c = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8-sig"))  # -sig: PowerShell 5.1 writes a BOM
    out = pathlib.Path(sys.argv[2]).resolve()
    counts, probs = check(c)
    print("counts:", counts, "expected:", c.get("expect"))
    if probs:
        sys.exit("REFUSED:\n- " + "\n- ".join(probs))
    if "--write" not in sys.argv:
        print("dry run OK - rerun with --write")
        sys.exit(0)  # a passing dry run is not a failure; only a refusal exits non-zero
    build(c, out)
    print("saved", out)
    if "--render" in sys.argv:
        d = pathlib.Path(sys.argv[sys.argv.index("--render") + 1])
        print("pages:", render(out, d), "->", d)
