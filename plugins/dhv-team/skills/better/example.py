"""Build a workbook in the team's spreadsheet look from a content file: the template to copy for a new sheet.

    python -B example.py [content.toml] [out.xlsx]            dry run: prints what it expects, writes nothing
    python -B example.py [content.toml] [out.xlsx] --write    builds the file
    then: python -B check.py out.xlsx                          (check.py beside look.py, in the skill folder)

Defaults: example.toml beside this file, and example-out/example.xlsx in the current folder.
A script that reads its data elsewhere (a CSV, an API, another workbook) keeps the same three moves:
write the cells, call dress() once per table, then save(wb, out).
"""
import sys
import tomllib
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font

sys.path.insert(0, str(Path(__file__).resolve().parent))     # the skill folder, when this copy is the original
sys.path.insert(0, r"<the better skill's folder>")  # Claude writes the skill's folder here when it copies this file
from look import dress, save                                     # noqa: E402

args = [a for a in sys.argv[1:] if not a.startswith("--")]
content = Path(args[0]) if args else Path(__file__).resolve().parent / "example.toml"
out = Path(args[1]) if len(args) > 1 else Path("example-out/example.xlsx")

data = tomllib.loads(content.read_text(encoding="utf-8"))
sheets = data["sheet"]

# Dry run first: the counts this build expects, refused on any mismatch before a cell is written.
bad = []
for sh in sheets:
    found = len(sh["data"])
    print(f"{sh['title']}: {found} rows (expects {sh['rows']}), {len(sh['headers'])} columns,"
          f" {len(sh.get('summary', []))} summary rows")
    if found != sh["rows"]:
        bad.append(f"{sh['title']}: {found} rows, the content file says {sh['rows']}")
    bad += [f"{sh['title']}: row {i + 2} has {len(r)} cells for {len(sh['headers'])} columns"
            for i, r in enumerate(sh["data"] + sh.get("summary", [])) if len(r) != len(sh["headers"])]
if bad:
    sys.exit("REFUSE:\n  " + "\n  ".join(bad))
if "--write" not in sys.argv:
    print(f"Dry run: {len(sheets)} sheets. Add --write to build {out}")
    sys.exit(0)

wb = Workbook()
wb.remove(wb.active)
for sh in sheets:
    ws = wb.create_sheet(sh["title"])
    ws.append(sh["headers"])                                  # 1. write the cells, as usual
    for row in sh["data"] + sh.get("summary", []):
        ws.append(row)
    for head, fmt in sh.get("formats", {}).items():           # number formats say something about the data: the script's
        col = sh["headers"].index(head) + 1
        for r in range(2, ws.max_row + 1):
            ws.cell(r, col).number_format = fmt
    for r in range(ws.max_row - len(sh.get("summary", [])) + 1, ws.max_row + 1):
        for c in ws[r]:
            c.font = Font(bold=True)                          # a total in bold: also the script's, not the look's
    dress(ws, name=sh["table"], widths=sh.get("widths"),      # 2. then put the sheet in the look
          summary_rows=len(sh.get("summary", [])))

fitted = save(wb, out)                                        # 3. Excel fits the long rows and their heights go in the
                                                              #    file (Excel for the web never fits a row); saved beside, then swapped in
print(f"Wrote {out} ({len(sheets)} sheets, {fitted} rows fitted by Excel). Check: python -B {Path(__file__).resolve().parent / 'check.py'} \"{out}\"")
