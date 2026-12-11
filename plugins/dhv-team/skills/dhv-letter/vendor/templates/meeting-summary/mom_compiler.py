# -*- coding: utf-8 -*-
"""
DHVmed Hebrew Meeting-Summary (MoM) compiler.
Location: dhvmed-design/templates/meeting-summary/mom_compiler.py

Turns a content dict into a branded, RTL-correct .docx that matches the
DHVmed house MoM: logo left / info-strip right in a real Word header,
contact strip in the footer (both repeat per page), 36pt blue title,
metadata table, numbered topic table (repeating header row), an action
table, an optional open-items block, and a closing note.

RTL is applied per the hebrew-docx rules: <w:bidi/> on every paragraph,
<w:rtl/> on every run, NO <w:jc>, section-level <w:bidi/>, and complex-
script fonts + szCs so Hebrew never falls back to a default face.

Usage
-----
    from mom_compiler import build_mom
    build_mom(content, "/mnt/user-data/outputs/summary.docx")

Or from JSON:
    python mom_compiler.py content.json out.docx

See meeting-summary-docx.md for the content schema and house rules.
"""
import json
import sys
import pathlib
from docx import Document
from docx.shared import Pt, Mm, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

# ---- brand tokens (dhvmed-design) ----
BLUE = "0096FF"      # single accent
NAVY = "212457"      # ink
INK = "272727"
HDRBLUE = "35A2FF"   # table header fill
ZEBRA = "F2F2F2"
BORDER = "CFD2DE"
GREYTXT = "5A5A5A"
INFERRED = "7030A0"  # purple: a meta value inferred from the transcript, not given
FONT = "Calibri"     # Word deliverables use Calibri

# assets resolved relative to the skill root (…/dhvmed-design/)
_SKILL_ROOT = pathlib.Path(__file__).resolve().parents[2]
LOGO_PNG = str(_SKILL_ROOT / "assets/logo/dhvmed-logo-color.png")
FOOTER_PNG = str(_SKILL_ROOT / "assets/brand/footer-strip-contact.png")

# A4 text width = 210 - right(20) - left(22.5)
TEXT_W = 167.5

# label sets for the header info-strip, keyed by meeting type
STRIP_LABELS = {
    "project": ["פרויקט", "מס׳ פרויקט", "תאריך"],
    "forum":   ["פורום", "מפגש מס׳", "תאריך"],
}


# ---------------- OOXML helpers ----------------
def _el(tag, **attrs):
    e = OxmlElement(tag)
    for k, v in attrs.items():
        e.set(qn("w:" + k), str(v))
    return e


def _para_rtl(p, sb=0, sa=0, line=None):
    pPr = p._p.get_or_add_pPr()
    jc = pPr.find(qn("w:jc"))
    if jc is not None:
        pPr.remove(jc)               # never <w:jc> in RTL
    pPr.insert(0, _el("w:bidi"))     # RTL paragraph
    pf = p.paragraph_format
    pf.space_before = Pt(sb)
    pf.space_after = Pt(sa)
    if line:
        pf.line_spacing = line
    return p


def _run(run, size=None, color=None, bold=False, font=FONT):
    rPr = run._r.get_or_add_rPr()
    rFonts = rPr.get_or_add_rFonts()
    for a in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rFonts.set(qn(a), font)
    if bold:
        run.bold = True
        rPr.find(qn("w:b")).addnext(_el("w:bCs"))
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    if size:
        run.font.size = Pt(size)
        rPr.find(qn("w:sz")).addnext(_el("w:szCs", val=str(int(size * 2))))
    rPr.append(_el("w:rtl"))
    rPr.append(_el("w:lang", bidi="he-IL"))
    return run


def _txt(p, t, **kw):
    return _run(p.add_run(t), **kw)


def _tbl(table, widths, borders=True):
    tblPr = table._tbl.tblPr
    style = tblPr.find(qn("w:tblStyle"))
    tblPr.insert(1 if style is not None else 0, _el("w:bidiVisual"))  # cell 0 = rightmost
    tblPr.append(_el("w:tblLayout", type="fixed"))
    mar = OxmlElement("w:tblCellMar")
    for side, v in (("top", 60), ("start", 170), ("bottom", 60), ("end", 170)):
        mar.append(_el("w:" + side, w=v, type="dxa"))
    tblPr.append(mar)
    look = tblPr.find(qn("w:tblLook"))
    if look is not None:               # keep tblLook last (schema order)
        tblPr.remove(look)
        tblPr.append(look)
    table.autofit = False
    for row in table.rows:
        row._tr.get_or_add_trPr().append(_el("w:cantSplit"))
        for cell, w in zip(row.cells, widths):
            cell.width = Mm(w)
    for col, w in zip(table.columns, widths):
        col.width = Mm(w)
    if borders:
        for row in table.rows:
            for cell in row.cells:
                _cell_borders(cell)
    return table


def _cell_borders(cell, color=BORDER, sz=6):
    tcPr = cell._tc.get_or_add_tcPr()
    b = OxmlElement("w:tcBorders")
    for s in ("top", "start", "bottom", "end"):
        b.append(_el("w:" + s, val="single", sz=sz, space=0, color=color))
    tcPr.append(b)


def _no_borders(cell):
    tcPr = cell._tc.get_or_add_tcPr()
    b = OxmlElement("w:tcBorders")
    for s in ("top", "start", "bottom", "end"):
        b.append(_el("w:" + s, val="none", sz=0, space=0, color="auto"))
    tcPr.append(b)


def _shade(cell, fill):
    cell._tc.get_or_add_tcPr().append(_el("w:shd", val="clear", color="auto", fill=fill))


def _repeat_header(row):
    row._tr.get_or_add_trPr().append(_el("w:tblHeader"))


def _cell(cell, t, size=10.5, color=INK, bold=False, line=1.15, sb=1, sa=1):
    """t is a string, or a list of parts: a string prints in `color`,
    {"inferred": text} prints in INFERRED purple."""
    p = cell.paragraphs[0]
    _para_rtl(p, sb=sb, sa=sa, line=line)
    for part in (t if isinstance(t, list) else [t]):
        if isinstance(part, dict):
            _txt(p, part["inferred"], size=size, color=INFERRED, bold=bold)
        else:
            _txt(p, part, size=size, color=color, bold=bold)
    return p


def _extra_table(doc, x):
    """A titled table in the action table's style: blue header row that repeats,
    zebra rows. The first column is narrow when the first header is a number
    label; the rest share the width."""
    cols, rows = x["columns"], x.get("rows", [])
    p = doc.add_paragraph()
    _para_rtl(p, sb=12, sa=3)
    _txt(p, x.get("title", ""), size=11, color=NAVY, bold=True)
    n = len(cols)
    numbered = str(cols[0]).strip().strip(".").lower() in ("מס׳", "מס'", "מס", "#", "no")
    first = 14 if n > 1 and numbered else None
    rest = (TEXT_W - first) / (n - 1) if first else TEXT_W / n
    widths = ([first] + [rest] * (n - 1)) if first else [rest] * n
    t = doc.add_table(rows=len(rows) + 1, cols=n)
    _tbl(t, widths)
    for j, lab in enumerate(cols):
        c = t.cell(0, j)
        _shade(c, HDRBLUE)
        _cell(c, lab, size=10.5, color="FFFFFF", bold=True, sb=1.1, sa=1.1)
    _repeat_header(t.rows[0])
    for i, row in enumerate(rows, start=1):
        for j, v in enumerate(row[:n]):
            c = t.cell(i, j)
            if i % 2 == 0:
                _shade(c, ZEBRA)
            _cell(c, v, size=10.5, color=INK, line=1.28, sb=1.1, sa=1.1)


# ---------------- public API ----------------
def build_mom(content, out_path):
    """
    content schema (all Hebrew strings; use '-' never en/em dashes):

      meeting_type : "project" | "forum"            (selects strip labels)
      strip        : [v1, v2, v3]                   (values for the 3 strip rows)
      strip_labels : optional [l1, l2, l3]          (override STRIP_LABELS)
      title        : big blue title (default "סיכום פגישה")
      subtitle     : one-line subtitle under the title
      meta         : [[key, value], ...]            (מועד / מיקום / נוכחים / תפוצה / רשם)
                     value is a string, or a list of parts mixing strings and
                     {"inferred": text}; inferred parts print purple
      agenda       : [["s", "1.", "כותרת נושא"],     ("s" = section header row)
                      ["i", "1.1", "טקסט הסעיף"], …] ("i" = item row)
      tasks        : [[num, task, owner, due], …]   (every row: one owner + one due)
      open_items   : optional [str, …]              (unowned questions; kept honest)
      note         : closing note (default provided)

    Optional, for a sender who asks for a different structure. Absent, the
    output is the house default unchanged:

      headings     : {"agenda_cols": [2], "tasks_title": str,
                      "tasks_cols": [4], "open_title": str}   any subset
      extra_tables : [{"title": str, "columns": [..], "rows": [[..], ..],
                       "after": "agenda" | "tasks"}, …]
                     any column count; first column narrow when it is a number.
                     "after" defaults to "tasks". Use for a status table of
                     previous action items, a per-discipline breakdown, etc.

    Returns the output path.
    """
    mt = content.get("meeting_type", "project")
    labels = content.get("strip_labels") or STRIP_LABELS.get(mt, STRIP_LABELS["project"])
    strip = content["strip"]
    title = content.get("title", "סיכום פגישה")
    subtitle = content.get("subtitle", "")
    meta = content.get("meta", [])
    agenda = content.get("agenda", [])
    tasks = content.get("tasks", [])
    open_items = content.get("open_items", [])
    note = content.get("note",
                       "סיכום זה משקף את הבנת רושם הסיכום. הערות יתקבלו עד 7 ימים ממועד ההפצה, "
                       "ולאחר מכן ייחשב הסיכום כמאושר.")
    hd = content.get("headings", {})
    extra = content.get("extra_tables", [])

    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Mm(210), Mm(297)
    sec.top_margin, sec.bottom_margin = Mm(32), Mm(28)
    sec.right_margin, sec.left_margin = Mm(20), Mm(22.5)
    sec.header_distance, sec.footer_distance = Mm(10), Mm(10)
    sec._sectPr.append(_el("w:bidi"))

    # header: info-strip (right) + logo (left), via a 3-col table (bidiVisual -> col0 rightmost)
    hdr = sec.header
    hdr.is_linked_to_previous = False
    for p in list(hdr.paragraphs):
        p._p.getparent().remove(p._p)
    ht = hdr.add_table(rows=3, cols=3, width=Mm(TEXT_W))
    _tbl(ht, [24, 55, 88.5], borders=False)
    for i in range(3):
        _cell(ht.cell(i, 0), labels[i], size=8.5, color=BLUE, bold=True, sb=0.5, sa=0.5)
        _cell(ht.cell(i, 1), strip[i], size=8.5, color=INK, sb=0.5, sa=0.5)
        _cell_borders(ht.cell(i, 0))
        _cell_borders(ht.cell(i, 1))
    ht.cell(0, 2).merge(ht.cell(2, 2))
    lc = ht.cell(0, 2)
    _no_borders(lc)
    lp = lc.paragraphs[0]
    _para_rtl(lp)
    lp.add_run().add_picture(LOGO_PNG, height=Mm(14))

    # footer: contact strip
    ftr = sec.footer
    ftr.is_linked_to_previous = False
    fp = ftr.paragraphs[0]
    _para_rtl(fp)
    fp.add_run().add_picture(FOOTER_PNG, width=Mm(TEXT_W))

    # title + subtitle
    p = doc.add_paragraph()
    _para_rtl(p, sa=2, line=1.05)
    _txt(p, title, size=36, color=BLUE)
    if subtitle:
        p = doc.add_paragraph()
        _para_rtl(p, sa=14, line=1.25)
        _txt(p, subtitle, size=17, color=INK)

    # metadata table
    if meta:
        m = doc.add_table(rows=len(meta), cols=2)
        _tbl(m, [20, TEXT_W - 20])
        for i, (k, v) in enumerate(meta):
            _cell(m.cell(i, 0), k, size=11, color=BLUE, bold=True, sb=1.4, sa=1.4)
            _cell(m.cell(i, 1), v, size=10.5, color=INK, sb=1.4, sa=1.4, line=1.25)
        p = doc.add_paragraph()
        _para_rtl(p, sa=10)
        _txt(p, "", size=6)

    # numbered topic table with repeating header row
    if agenda:
        a = doc.add_table(rows=len(agenda) + 1, cols=2)
        _tbl(a, [14, TEXT_W - 14])
        for j, lab in enumerate(hd.get("agenda_cols", ["מס׳", "נושא"])):
            c = a.cell(0, j)
            _shade(c, HDRBLUE)
            _cell(c, lab, size=10.5, color="FFFFFF", bold=True, sb=1.2, sa=1.2)
        _repeat_header(a.rows[0])
        for i, (kind, num, body) in enumerate(agenda, start=1):
            c0, c1 = a.cell(i, 0), a.cell(i, 1)
            if kind == "s":
                _shade(c0, ZEBRA)
                _shade(c1, ZEBRA)
                _cell(c0, num, size=10.5, color=NAVY, bold=True, sb=1.2, sa=1.2)
                _cell(c1, body, size=10.5, color=NAVY, bold=True, sb=1.2, sa=1.2)
            else:
                _cell(c0, num, size=10.5, color=INK, sb=1.2, sa=1.2)
                _cell(c1, body, size=10.5, color=INK, line=1.28, sb=1.2, sa=1.2)

    for x in extra:
        if x.get("after") == "agenda":
            _extra_table(doc, x)

    # action table
    if tasks:
        p = doc.add_paragraph()
        _para_rtl(p, sb=12, sa=3)
        _txt(p, hd.get("tasks_title", "סיכום ומשימות"), size=11, color=NAVY, bold=True)
        t = doc.add_table(rows=len(tasks) + 1, cols=4)
        _tbl(t, [14, TEXT_W - 14 - 34 - 26, 34, 26])
        for j, lab in enumerate(hd.get("tasks_cols", ["מס׳", "משימה", "באחריות", "לו״ז"])):
            c = t.cell(0, j)
            _shade(c, HDRBLUE)
            _cell(c, lab, size=10.5, color="FFFFFF", bold=True, sb=1.1, sa=1.1)
        _repeat_header(t.rows[0])
        for i, row in enumerate(tasks, start=1):
            for j, v in enumerate(row):
                c = t.cell(i, j)
                if i % 2 == 0:
                    _shade(c, ZEBRA)
                _cell(c, v, size=10.5, color=INK, line=1.28, sb=1.1, sa=1.1)

    for x in extra:
        if x.get("after", "tasks") != "agenda":
            _extra_table(doc, x)

    # optional open-items block (for genuinely unowned questions - do NOT fabricate owners)
    if open_items:
        p = doc.add_paragraph()
        _para_rtl(p, sb=12, sa=3)
        _txt(p, hd.get("open_title", "נושאים פתוחים"), size=11, color=NAVY, bold=True)
        o = doc.add_table(rows=len(open_items), cols=2)
        _tbl(o, [10, TEXT_W - 10])
        for i, it in enumerate(open_items):
            _cell(o.cell(i, 0), "•", size=10.5, color=BLUE, bold=True, sb=1.1, sa=1.1)
            _cell(o.cell(i, 1), it, size=10.5, color=INK, line=1.28, sb=1.1, sa=1.1)

    # closing note
    p = doc.add_paragraph()
    _para_rtl(p, sb=12, sa=0, line=1.5)
    _txt(p, note, size=9, color=GREYTXT)

    out_path = pathlib.Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out_path)
    return str(out_path)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("usage: python mom_compiler.py <content.json> <out.docx>")
        sys.exit(1)
    cfg = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    print("saved", build_mom(cfg, sys.argv[2]))
