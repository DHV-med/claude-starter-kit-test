"""Check that a workbook is in the spreadsheet look (look.py), and have Excel itself draw it.

    python -B check.py <file.xlsx>                  read the file back, then Excel opens it and draws every sheet
    ... --no-excel                                  the read-back only (no Excel on this PC, or a quick look)
    ... --shots <folder>                            where the pictures go (default: a "shots" folder beside the file)
    ... --expect "Sheet!B5=31"                      a cell Excel must compute to this value (repeatable)
    ... --timeout 300                               seconds before a stuck Excel is closed and the check refuses

1. Reads the file back and lists, per sheet, what the look asks for and the sheet lacks, including a row of
   wrapped text with no height in the file (Excel for the web shows it as one line; desktop Excel hides that).
2. Excel opens the file hidden and read-only, in an Excel of its own (never one the person has open): the tables
   Excel sees must be the tables in the file, no cell may hold a formula error, each --expect must hold, and
   every sheet is saved as a picture exactly as Excel shows it at 100%. Then Excel is asked how tall each
   row wants to be: a header that wraps to more than two lines, or a row too low for its text, refuses.
Exit 0 only when no sheet lacks anything and Excel agrees; otherwise it refuses with exit 1.

What it cannot see: a number too wide for its column (Excel shows ###), anything outside a table, and
rows past the first 500 of a table. Open the pictures.
"""
import argparse
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter, range_boundaries

sys.path.insert(0, str(Path(__file__).resolve().parent))
from look import CELL, FRAME, HEBREW, STYLE, _order  # noqa: E402  (the look's own values: one home for each)

MAX_ROWS = 60        # the picture shows at most this many rows of a sheet
MEASURED = 500       # Excel is asked for the wanted height of at most this many rows of a table


def width_of(ws, col):
    """A column's set width, or None. A saved file may store several columns as one run (min..max)."""
    for d in ws.column_dimensions.values():
        if d.min <= col <= d.max and d.customWidth:
            return d.width
    return None


def lacks_of(ws):
    """What the look asks for and this sheet lacks, plus the facts found (tables, cells looked at)."""
    lacks, facts = [], dict(tables=len(ws.tables), cells=0, heads=[], blocks=[])
    tables = sorted(ws.tables.values(), key=lambda t: range_boundaries(t.ref)[1])
    if ws.sheet_view.showGridLines is not False:
        lacks.append("the sheet's own faint gridlines are on")
    if not tables:
        first = [c.value for c in ws[ws.min_row]]
        if any(HEBREW.search(str(v or "")) for v in first) and not ws.sheet_view.rightToLeft:
            lacks.append("Hebrew sheet, but not right-to-left")
        if not ws.freeze_panes:
            lacks.append("no frozen header row")
        return ["not an Excel table"] + lacks, facts
    if ws.auto_filter.ref:
        lacks.append("a sheet filter beside the table (Excel repairs such a file)")
    top = range_boundaries(tables[0].ref)[1]
    if ws.freeze_panes != f"A{top + 1}":
        lacks.append(f"header row not frozen (panes at {ws.freeze_panes}, want A{top + 1})")

    for t in tables:
        c1, r1, c2, r2 = range_boundaries(t.ref)
        cols = range(c1, c2 + 1)
        info = t.tableStyleInfo
        if not info or info.name != STYLE or not info.showRowStripes:
            lacks.append(f"table {t.displayName}: style {info.name if info else 'none'}, not {STYLE} with striped rows")
        heads = [ws.cell(r1, c).value for c in cols]
        facts["heads"] += heads
        texts = [h.strip().lower() for h in heads if isinstance(h, str) and h.strip()]
        if len(texts) != len(heads) or len(set(texts)) != len(texts):
            lacks.append(f"table {t.displayName}: an empty, non-text or repeated header (Excel repairs such a file)")
        if any(HEBREW.search(str(h or "")) for h in heads) and not ws.sheet_view.rightToLeft:
            lacks.append("Hebrew sheet, but not right-to-left")
        painted = [c for c in cols if ws.cell(r1, c).fill.fill_type or ws.cell(r1, c)._style.fontId != 0]
        if painted:
            lacks.append(f"table {t.displayName}: {len(painted)} header cells carry their own fill or font over the table's blue header")
        loose = [c for c in cols if not (ws.cell(r1, c).alignment.wrap_text and ws.cell(r1, c).alignment.horizontal == "center")]
        if loose:
            lacks.append(f"table {t.displayName}: {len(loose)} header cells not centred and wrapped")
        unset = [get_column_letter(c) for c in cols if width_of(ws, c) is None]
        if unset:
            lacks.append(f"table {t.displayName}: no width set for column {', '.join(unset)}")

        # The summary rows: rows directly under the table that carry the grid's side lines.
        last = r2
        while all(_line(ws.cell(last + 1, c).border.left) and _line(ws.cell(last + 1, c).border.right) for c in cols):
            last += 1
        facts["summary_rows"] = facts.get("summary_rows", 0) + last - r2
        facts["blocks"].append((r1, last))       # header row .. last summary row, for Excel's row-height pass
        unlined = frame_gaps = undirected = 0
        open_rows = []
        for r in range(r1, last + 1):
            d = ws.row_dimensions.get(r)                         # .get: looking a row up with [] would create it
            if (d is None or (d.height is None and not d.hidden)) and any(
                    ws.cell(r, c).value is not None and ws.cell(r, c).alignment.wrap_text for c in cols):
                open_rows.append(r)
            for c in cols:
                cell = ws.cell(r, c)
                b = cell.border
                facts["cells"] += 1
                if not all(_line(s) for s in (b.top, b.bottom, b.left, b.right)):
                    unlined += 1
                for side, on_edge in ((b.top, r == r1), (b.bottom, r == last), (b.left, c == c1), (b.right, c == c2)):
                    want = FRAME if on_edge else CELL
                    if _line(side) and (side.style != want.style or _rgb(side) != want.color.rgb[-6:]):
                        frame_gaps += 1
                v = cell.value
                if r > r1 and isinstance(v, str) and not v.startswith("="):
                    order = cell.alignment.readingOrder
                    if not order or (order == 1 and _order(v) == 2):     # left to Excel's guess, or Hebrew forced the wrong way
                        undirected += 1
        if unlined:
            lacks.append(f"table {t.displayName}: {unlined} cells without a line on every side")
        if frame_gaps:
            lacks.append(f"table {t.displayName}: {frame_gaps} lines that are not the look's (thin black between cells, navy frame)")
        if undirected:
            lacks.append(f"table {t.displayName}: {undirected} text cells with no reading direction set, or Hebrew set left-to-right (they can flip)")
        if open_rows:
            lacks.append(f"table {t.displayName}: {len(open_rows)} rows of wrapped text with no height in the file, so Excel for the web "
                         f"shows each as one line (desktop Excel fits them, the web never does): rows {open_rows[:10]}. "
                         "Save the workbook with look.save()")
    return lacks, facts


def _line(side):
    """Is a line drawn on this side of the cell? A saved file may hold no side at all."""
    return side is not None and bool(side.style)


def _rgb(side):
    return side.color.rgb[-6:] if side.color is not None and isinstance(side.color.rgb, str) else None


def excel_pass(path, shots, want_tables, blocks, expects, limit):
    """Excel's own reading of the file. Returns (lines to print, ok)."""
    import pythoncom
    import win32com.client
    import win32process
    from PIL import ImageGrab

    pythoncom.CoInitialize()
    xl = win32com.client.DispatchEx("Excel.Application")     # an Excel of its own, never one the person has open
    pid = win32process.GetWindowThreadProcessId(xl.Hwnd)[1]
    shots.mkdir(parents=True, exist_ok=True)
    (shots / "excel.pid").write_text(str(pid))

    def stuck():                                              # a repair prompt or a hang: close Excel, refuse
        subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True)
        (shots / "excel.pid").unlink(missing_ok=True)
        print(f"REFUSE: Excel did not finish in {limit} seconds (a repair prompt?). It was closed.", flush=True)
        import os
        os._exit(1)

    watchdog = threading.Timer(limit, stuck)
    watchdog.daemon = True
    watchdog.start()
    lines, ok = [], True
    try:
        xl.Visible = False
        xl.DisplayAlerts = False
        xl.AutomationSecurity = 3                             # no macro runs
        wb = xl.Workbooks.Open(str(path), ReadOnly=True, UpdateLinks=0)
        try:
            for i in range(1, wb.Worksheets.Count + 1):
                ws = wb.Worksheets(i)
                used = ws.UsedRange
                rows, cols = used.Row + used.Rows.Count - 1, used.Column + used.Columns.Count - 1
                try:
                    errors = used.SpecialCells(-4123, 16).Count        # formula cells whose result is an error
                except Exception:
                    errors = 0                                         # Excel raises when there are none
                tables = ws.ListObjects.Count
                shown = min(rows, MAX_ROWS)
                crop = ws.Range(ws.Cells(1, 1), ws.Cells(shown + 1, cols + 1))   # + one empty row and column
                img = None
                for _ in range(10):                                    # the clipboard can lag a moment behind the copy
                    crop.CopyPicture(Appearance=1, Format=2)           # 1 = as on screen, 2 = bitmap
                    time.sleep(0.3)
                    img = ImageGrab.grabclipboard()
                    if img is not None and not isinstance(img, list):
                        break
                picture = shots / f"{path.stem}-{i}.png"
                good = errors == 0 and tables == want_tables.get(ws.Name, 0) and img is not None and not isinstance(img, list)
                if img is not None and not isinstance(img, list):
                    img.convert("RGB").save(picture)
                ok = ok and good
                lines.append(f"  {ws.Name}: tables {tables} (file has {want_tables.get(ws.Name, 0)}), formula errors {errors}, "
                             + (f"picture {img.size[0]}x{img.size[1]} of rows 1-{shown}" + ("" if shown == rows else f" of {rows}")
                                + f" -> {picture}" if img is not None and not isinstance(img, list) else "NO PICTURE"))
                # After the picture (this changes heights, in memory only): how tall does Excel want each row?
                one_line, cut, measured = ws.StandardHeight, [], 0
                for r1, last in blocks.get(ws.Name, []):
                    for r in range(r1, min(last, r1 + MEASURED) + 1):
                        row = ws.Rows(r)
                        has = row.RowHeight
                        row.AutoFit()
                        wants = row.RowHeight
                        measured += 1
                        if r == r1 and wants > 2 * one_line + 2:
                            ok = False
                            lines.append(f"    row {r}: a header wraps to about {round(wants / one_line)} lines; "
                                         "two is the most (a filter arrow hides the end of a third)")
                        elif wants > has + 0.5:
                            cut.append(r)
                if cut:
                    ok = False
                    lines.append(f"    {len(cut)} rows too low for their text, so it is cut off: rows {cut[:10]}")
                elif measured:
                    lines.append(f"    {measured} rows asked: none too low for its text, no header over two lines")
            for sheet, cell, want in expects:
                got = wb.Worksheets(sheet).Range(cell).Value
                same = got == want or (isinstance(got, (int, float)) and _number(want) == got)
                ok = ok and same
                lines.append(f"  {sheet}!{cell}: Excel computes {got!r}, expected {want}" + ("" if same else "  <-- DIFFERENT"))
        finally:
            wb.Close(SaveChanges=False)
    finally:
        watchdog.cancel()
        xl.Quit()
        (shots / "excel.pid").unlink(missing_ok=True)
    return lines, ok


def _number(text):
    try:
        return float(text)
    except ValueError:
        return None


def main():
    ap = argparse.ArgumentParser(description="Check a workbook against the spreadsheet look.")
    ap.add_argument("file")
    ap.add_argument("--no-excel", action="store_true")
    ap.add_argument("--shots")
    ap.add_argument("--expect", action="append", default=[], metavar="SHEET!CELL=VALUE")
    ap.add_argument("--timeout", type=int, default=300)
    a = ap.parse_args()
    path = Path(a.file).resolve()
    expects = []
    for e in a.expect:
        m = re.fullmatch(r"(.+)!([A-Za-z]+\d+)=(.*)", e)
        if not m:
            sys.exit(f"REFUSE: --expect '{e}' is not SHEET!CELL=VALUE")
        expects.append(m.groups())

    wb = load_workbook(path)                       # formulas as text, styles as saved
    ok, want_tables, blocks, total = True, {}, {}, dict(sheets=0, tables=0, cells=0)
    print(f"File: {path.name}")
    for ws in wb.worksheets:
        if ws.max_row == 1 and ws.max_column == 1 and ws["A1"].value is None:
            print(f"  {ws.title}: empty, skipped")
            continue
        lacks, facts = lacks_of(ws)
        want_tables[ws.title] = facts["tables"]
        blocks[ws.title] = facts["blocks"]
        total["sheets"] += 1
        total["tables"] += facts["tables"]
        total["cells"] += facts["cells"]
        if lacks:
            ok = False
            print(f"  {ws.title}: LACKS")
            for item in lacks:
                print(f"    - {item}")
        else:
            extra = f", {facts['summary_rows']} summary rows" if facts.get("summary_rows") else ""
            print(f"  {ws.title}: in the look ({facts['tables']} table, {facts['cells']} cells with their lines{extra})")
    print(f"Read back: {total['sheets']} sheets, {total['tables']} tables, {total['cells']} cells.")

    if not a.no_excel:
        shots = Path(a.shots).resolve() if a.shots else path.parent / "shots"
        lines, excel_ok = excel_pass(path, shots, want_tables, blocks, expects, a.timeout)
        print("Excel:", *lines, sep="\n")
        ok = ok and excel_ok
        print("Not checked: a number too wide for its column (###), anything outside a table. Open the pictures.")
    else:
        if expects:
            sys.exit("REFUSE: --expect needs Excel; drop --no-excel")
        print("Not checked without Excel: formula errors, header lines, cut-off text, the picture.")
    if not ok:
        sys.exit("REFUSE: this file is not in the look, or Excel disagrees with it (see above).")
    print("OK: every sheet is in the look" + ("" if a.no_excel else " and Excel agrees") + ".")


if __name__ == "__main__":
    main()
