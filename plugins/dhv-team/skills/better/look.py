"""The spreadsheet look: one module every build script calls, instead of styling its own sheet.

    import sys
    sys.path.insert(0, r"<the better skill's folder>")
    from look import dress

    ws.append(headers)                               # write the cells as usual...
    for row in rows:
        ws.append(row)
    dress(ws, name="People", widths=[10, 16, 30])    # ...then put the sheet in the look
    save(wb, out)                                    # ...and save it with every row's height written in

The look is the DHV team's default, chosen on 8 Dec 2026: a real Excel table, so the blue
header, the stripes and the filter arrows are Excel's own, with a thin black border round every cell (what
Excel's All Borders button draws) and a navy frame round the table. Two layers, so a script can take one without the other:

    grid_table()   the look itself: the table, the lines, the frame
    tidy()         the defaults around it: direction, frozen header, alignment, row heights, widths
    dress()        both, for a sheet that is one table starting at A1
    save()         the last move of every build: Excel fits the rows tidy() left open, and the file
                   is saved with those heights in it (Excel for the web never fits a row itself)

Neither layer sets a font, a fill or a number format. Those say something about the data (a total in
bold, a value over its limit in red), so they stay with the script. Check a finished file with
check.py, beside this file.
"""
import math
import re
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

from openpyxl.styles import Alignment, Border, Side
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.worksheet.table import Table, TableStyleInfo

STYLE = "TableStyleMedium2"                      # Excel's own blue header and striped rows
CELL = Side(style="thin", color="000000")        # the border between cells: thin black, as Excel's All Borders button draws it.
                                                 # Grey (A6A6A6) was tried first: it read as gridlines, not borders.
FRAME = Side(style="medium", color="212457")     # the line round the table: DHV navy
HEAD, BODY = 56, 20                              # row heights in points; 56 holds two header lines clear of the filter arrows.
                                                 # A lower header (32) was tried: a one-line header ran into its arrow.
MAX_WIDTH = 45                                   # a column wider than this wraps instead
AIR = 6                                          # points added to the height Excel fits: Excel for the web wraps a little
                                                 # wider than desktop Excel
TALLEST = 409                                    # Excel's tallest row, in points: text past it is hidden for good

HEBREW = re.compile(r"[\u0590-\u05FF]")
NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def dress(ws, name, ref=None, widths=None, summary_rows=0, rtl=None):
    """Put a sheet in the look: tidy() then grid_table(). `name` is the Excel table's name (letters,
    digits and _; unique in the workbook). `ref` is the header row plus the data rows, without the
    summary rows; left out, it is everything from A1 down to the last row above the summary rows.
    `summary_rows` is how many rows of totals sit directly under the table: they get the lines and the
    frame, but stay outside the table so sorting and filtering never move them."""
    if ref is None:
        ref = f"A1:{get_column_letter(ws.max_column)}{ws.max_row - summary_rows}"
    _guard(ws, ref, name)                        # refuse before anything is changed
    tidy(ws, ref, widths=widths, summary_rows=summary_rows, rtl=rtl)
    return grid_table(ws, ref, name, summary_rows=summary_rows)


def grid_table(ws, ref, name, summary_rows=0):
    """The look itself. Turns `ref` into a real Excel table (Format as Table), draws a thin black border
    round every cell and a navy frame round the table and its summary rows, and hides the sheet's own faint
    gridlines."""
    _guard(ws, ref, name)
    c1, r1, c2, r2 = range_boundaries(ref)
    last = r2 + summary_rows
    ws.auto_filter.ref = None                    # the table brings its own filter; a second one on the sheet breaks the file
    ws.sheet_view.showGridLines = False
    for r in range(r1, last + 1):
        for c in range(c1, c2 + 1):
            ws.cell(r, c).border = Border(top=FRAME if r == r1 else CELL, bottom=FRAME if r == last else CELL,
                                          left=FRAME if c == c1 else CELL, right=FRAME if c == c2 else CELL)
    table = Table(displayName=name, ref=ref)
    table.tableStyleInfo = TableStyleInfo(name=STYLE, showRowStripes=True)
    ws.add_table(table)
    return table


def tidy(ws, ref, widths=None, summary_rows=0, rtl=None):
    """The defaults around the look. Only fills in what the script left unsaid: an alignment, a row
    height or a column width the script already set is kept.
    - direction: right-to-left when a header has Hebrew (or say rtl=True / False)
    - the header row stays in view when scrolling
    - header: centred, wrapped, in a row tall enough for two lines above the filter arrows
    - text: wrapped, on the sheet's reading side; Hebrew forced right-to-left, anything else (an email,
      a code) forced left-to-right, so neither flips
    - rows: a row whose every cell measures as one line gets a little air; any other row is left open
      here and save() has Excel fit it, so no text is cut off, in Excel for the web too
    - widths: the list given, else a guess from the longest cell"""
    c1, r1, c2, r2 = range_boundaries(ref)
    cols = range(c1, c2 + 1)
    heads = [ws.cell(r1, c).value for c in cols]
    if rtl is None:
        rtl = any(HEBREW.search(str(h or "")) for h in heads)
    ws.sheet_view.rightToLeft = rtl
    ws.freeze_panes = f"A{r1 + 1}"

    if widths is not None and len(widths) != len(cols):
        raise ValueError(f"{ws.title}: {len(widths)} widths given for {len(cols)} columns")
    width = {}
    for i, c in enumerate(cols):
        L = get_column_letter(c)
        if widths is not None:
            ws.column_dimensions[L].width = widths[i]
        elif L not in ws.column_dimensions:      # the script set none: guess from the longest cell
            longest = max((_units(ws.cell(r, c).value) for r in range(r1 + 1, r2 + summary_rows + 1)), default=0)
            ws.column_dimensions[L].width = min(MAX_WIDTH, max(8, math.ceil(max(longest, _units(heads[i]) / 2) + 3)))
        width[c] = ws.column_dimensions[L].width

    for i, c in enumerate(cols):
        ws.cell(r1, c).alignment = Alignment(horizontal="center", vertical="center", wrap_text=True,
                                             readingOrder=_order(heads[i]))
        if _units(heads[i]) > 2 * (width[c] - 1) / 0.8:     # too long even by a generous count
            raise ValueError(f"{ws.title}: the header '{heads[i]}' needs more than two lines at width {width[c]}: "
                             "shorten it or widen the column (a filter arrow hides the end of a third line)")
    if r1 not in ws.row_dimensions:
        ws.row_dimensions[r1].height = HEAD

    for r in range(r1 + 1, r2 + summary_rows + 1):
        fits = True
        for c in cols:
            cell = ws.cell(r, c)
            v, a = cell.value, cell.alignment
            if isinstance(v, str) and not v.startswith("="):
                cell.alignment = Alignment(horizontal=a.horizontal or ("right" if rtl else "left"),
                                           vertical=a.vertical or "center",
                                           wrap_text=True if a.wrap_text is None else a.wrap_text,
                                           readingOrder=a.readingOrder or _order(v),
                                           text_rotation=a.text_rotation, indent=a.indent)
                fits = fits and width[c] >= one_line_width(v, cell.font)
            else:                                # a number, a date, a formula: Excel's own side, only centred in the row
                cell.alignment = Alignment(horizontal=a.horizontal, vertical=a.vertical or "center",
                                           wrap_text=a.wrap_text, readingOrder=a.readingOrder,
                                           text_rotation=a.text_rotation, indent=a.indent)
        if fits and r not in ws.row_dimensions:  # a row with a long cell is left open: save() has Excel fit it
            ws.row_dimensions[r].height = BODY


def save(wb, out, timeout=300):
    """Save the workbook to `out`, with a height written for every row that holds wrapped text and has
    none: the rows tidy() leaves open. Excel itself fits them (a private, hidden Excel, never one the person has
    open), and each gets that height plus AIR. Desktop Excel would fit such a row when the file opens, but
    Excel for the web never does: on 9 Dec a SharePoint copy showed every long row as one line.
    A height the script set is kept. Refuses (ValueError, nothing written) a row Excel cannot make tall
    enough for its text. With no row to fit, Excel is not opened. Saves beside `out` and then swaps the
    file in, so a crash leaves the last good file. Returns how many rows Excel fitted."""
    out = Path(out)
    todo = {ws.title: _open_rows(ws) for ws in wb.worksheets}
    todo = {title: rows for title, rows in todo.items() if rows}
    if todo:
        folder = Path(tempfile.mkdtemp(prefix="better-"))    # the copy Excel measures: never beside `out`, which may be a synced folder
        try:
            copy = folder / "measure.xlsx"
            wb.save(copy)
            fitted = _excel_fit(copy, todo, timeout)
        finally:
            shutil.rmtree(folder, ignore_errors=True)
        over = [(title, r) for (title, r), h in fitted.items() if h + AIR > TALLEST]
        if over:
            raise ValueError("these rows need more than Excel's tallest row (409 points), so their end would be hidden: "
                             "split or shorten the text\n  " + "\n  ".join(
                                 f"{title}, row {r}: {_first_text(wb[title], r)}" for title, r in over[:10]))
        for (title, r), h in fitted.items():
            wb[title].row_dimensions[r].height = max(BODY, round(h + AIR, 2))
    out.parent.mkdir(parents=True, exist_ok=True)
    building = out.with_name(f"~building-{out.name}")
    wb.save(building)
    building.replace(out)
    return sum(len(rows) for rows in todo.values())


def _open_rows(ws):
    """Rows that hold a wrapped, non-empty cell and have no height of their own (hidden rows left alone).
    Read with .get: looking a row up with [] would create it."""
    rows = []
    for r in range(1, ws.max_row + 1):
        d = ws.row_dimensions.get(r)
        if d is not None and (d.height is not None or d.hidden):
            continue
        if any(c.value is not None and c.alignment.wrap_text for c in ws[r]):
            rows.append(r)
    return rows


def _first_text(ws, r):
    text = next((str(c.value) for c in ws[r] if isinstance(c.value, str) and len(c.value) > 40), "")
    return f"'{text[:40]}...'" if text else ""


def excel_pids():
    """The process ids of every Excel running now. save() takes these before it starts its own Excel, so it
    can never close one that was already open."""
    p = subprocess.run(["tasklist", "/FI", "IMAGENAME eq EXCEL.EXE", "/FO", "CSV", "/NH"],
                       capture_output=True, text=True)
    pids = set()
    for line in p.stdout.splitlines():
        parts = [x.strip('"') for x in line.split('","')]   # "EXCEL.EXE","11024","Console",...
        if len(parts) > 1 and parts[0].lower() == "excel.exe" and parts[1].isdigit():
            pids.add(int(parts[1]))
    return pids


def _excel_fit(path, todo, timeout):
    """{(sheet title, row): the height Excel fits it to}, from a private, hidden Excel that is closed after."""
    import pythoncom
    import win32com.client
    import win32process

    before = excel_pids()
    pythoncom.CoInitialize()
    xl = win32com.client.DispatchEx("Excel.Application")    # an Excel of its own, never one the person has open
    pid = win32process.GetWindowThreadProcessId(xl.Hwnd)[1]
    stuck = threading.Event()

    def close():                                             # only ever the Excel this call started
        if pid and pid not in before:
            subprocess.run(["taskkill", "/F", "/PID", str(pid), "/FI", "IMAGENAME eq EXCEL.EXE"], capture_output=True)

    def hang():                                              # a repair prompt or a hang: close it, refuse below
        stuck.set()
        close()

    watchdog = threading.Timer(timeout, hang)
    watchdog.daemon = True
    watchdog.start()
    fitted = {}
    try:
        xl.Visible = False
        xl.DisplayAlerts = False
        xl.AutomationSecurity = 3                            # no macro runs
        book = xl.Workbooks.Open(str(path), ReadOnly=True, UpdateLinks=0)
        try:
            for title, rows in todo.items():
                sheet = book.Worksheets(title)
                for r in rows:
                    sheet.Rows(r).AutoFit()
                    fitted[(title, r)] = sheet.Rows(r).RowHeight
        finally:
            book.Close(SaveChanges=False)
    except Exception:
        if stuck.is_set():
            raise RuntimeError(f"Excel did not finish fitting the rows in {timeout} seconds (a repair prompt?). "
                               "It was closed; nothing was written.") from None
        raise
    finally:
        watchdog.cancel()
        try:
            xl.Quit()
        except Exception:
            pass
        xl = None
        close()
    return fitted


_FONTS = {}


def one_line_width(text, font=None):
    """The narrowest column width at which `text` surely stays on one line, measured with the real font
    (Calibri, regular or bold, at the cell's size), plus a margin. Infinite when it cannot be measured
    (another font, no font file): the row then gets no fixed height and Excel fits it.
    A count of characters was tried first and lost: capitals and bold text are far wider than it guessed,
    and four rows came out cut off (selftest.py keeps that case)."""
    name, size, bold = (font.name, font.sz, font.b) if font is not None else (None, None, False)
    if name not in (None, "Calibri") or "\n" in text:
        return math.inf
    try:
        from PIL import ImageFont
        key = (bool(bold), size or 11)
        if key not in _FONTS:
            file = r"C:\Windows\Fonts\calibrib.ttf" if bold else r"C:\Windows\Fonts\calibri.ttf"
            _FONTS[key] = ImageFont.truetype(file, round((size or 11) * 96 / 72))    # points to pixels at 100%
        pixels = _FONTS[key].getlength(text)
    except Exception:
        return math.inf
    return (pixels * 1.06 + 8) / 7               # 6% and 8 pixels of margin; a width unit is 7 pixels


def _order(text):
    """Reading order for a text cell: 2 = right-to-left when it has any Hebrew, else 1 = left-to-right."""
    return 2 if HEBREW.search(str(text or "")) else 1


def _units(value):
    """Roughly how wide a value is, in Excel's column-width units (Calibri 11; one unit is one digit).
    A count of characters, good enough to guess a column width or refuse a hopeless header, and never
    used to decide a row's height (one_line_width() measures for that)."""
    if value is None:
        return 0
    text = str(value)
    if text.startswith("="):
        return 8                                 # a formula: its result, not its text
    return max(sum(0.85 if (HEBREW.match(ch) or ch == " ") else 1.0 for ch in line) for line in text.split("\n"))


def _guard(ws, ref, name):
    """Refuse what Excel would 'repair' on opening, before anything is written."""
    c1, r1, c2, r2 = range_boundaries(ref)
    if r2 <= r1:
        raise ValueError(f"{ws.title}: a table needs a header row and at least one row under it ({ref})")
    if not NAME.match(name):
        raise ValueError(f"table name '{name}': letters, digits and _ only, starting with a letter")
    for sheet in ws.parent.worksheets:
        for t in sheet.tables.values():
            if t.displayName.lower() == name.lower():
                raise ValueError(f"table name '{name}' is already used on sheet '{sheet.title}'")
            if sheet is ws:
                a1, b1, a2, b2 = range_boundaries(t.ref)
                if not (c2 < a1 or a2 < c1 or r2 < b1 or b2 < r1):
                    raise ValueError(f"{ws.title}: {ref} overlaps the table '{t.displayName}' ({t.ref})")
    heads = [ws.cell(r1, c).value for c in range(c1, c2 + 1)]
    bad = [get_column_letter(c1 + i) for i, h in enumerate(heads) if not isinstance(h, str) or not h.strip()]
    if bad:
        raise ValueError(f"{ws.title}: empty or non-text header in column {', '.join(bad)}")
    seen = [h.strip().lower() for h in heads]
    twice = sorted({h for h in heads if seen.count(h.strip().lower()) > 1})
    if twice:
        raise ValueError(f"{ws.title}: header used twice: {', '.join(twice)}")
