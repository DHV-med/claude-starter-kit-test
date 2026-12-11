---
name: better
description: The DHV team's default look for every spreadsheet Claude builds - a real Excel table with its own blue header and filter arrows, a thin black border round every cell, a navy frame, the header row frozen, right-to-left when the headers are Hebrew - written by one shared helper (look.py) and checked through Excel itself (check.py). Use on /better, and whenever Claude is about to create an .xlsx ("make me a spreadsheet", "export this to Excel", "a table I can filter", "גיליון", "אקסל", "תכין טבלה באקסל"), unless the person names another look. Not for restyling a sheet someone sent, unless asked.
argument-hint: what the sheet holds, or a build script to switch to the look
---

# Better: the team's spreadsheet look

Every workbook Claude creates gets this look. **It wins over the built-in xlsx skill's own defaults**
(Arial, "match the existing file") for a workbook Claude creates; use the xlsx skill for reading a file,
editing a file someone else made, and its formula advice. `<this skill's folder>` below is the directory
this SKILL.md lives in.

| File | What it is |
|---|---|
| `look.py` | The look. `dress(ws, name=..., widths=..., summary_rows=...)` puts one table that starts at A1 in the look; `grid_table` and `tidy` are its two layers for a table elsewhere; `save(wb, out)` saves the finished workbook with every row's height written in |
| `check.py` | Reads the file back (table, lines, frame, direction, frozen header, widths), then Excel opens it hidden and draws a picture of every sheet. Exit 1 = not in the look |
| `example.py`, `example.toml` | The template: a content file and the script that builds it. Copy both for a new sheet |

## Steps

0. **Can this PC build it?** Run `python -c "import openpyxl, win32com.client, PIL"`. Python missing: say
   "this needs Python (python.org or the Microsoft Store) and Excel; install Python, then ask again" and
   stop. A package missing: install it yourself, `python -m pip install --user openpyxl pywin32 Pillow`,
   then run the check again. No Excel on the PC: build anyway and run the check with `--no-excel`, and say
   in one line that the pictures were skipped.
1. **The script.** A new sheet: copy `example.py` (and `example.toml`, if the words and numbers have no
   other home) beside where the file goes, as `build_<name>.py`, and write `<this skill's folder>` into its
   `sys.path.insert` line. An existing build script: keep it, delete its own borders, header fills,
   widths and freeze panes, and add one `dress(...)` call per table after the cells are written. Never
   style a sheet by hand.
2. **What stays with the script:** fonts, fills and number formats that say something about the data (a
   total in bold, a value over its limit in red, `0.0`). The look sets none of these.
3. **Build:** dry run first (prints the counts it expects, refuses on a mismatch), then `--write`. Save
   with `save(wb, out)` from `look.py`, never `wb.save`: **Excel for the web never fits a row's height,
   so `save()` has Excel fit each long row and writes the height into the file**. It refuses a row taller
   than Excel allows (409 points).
4. **Check:** `python -B "<this skill's folder>/check.py" <file.xlsx>`, adding `--expect "Sheet!B5=31"`
   for any total that matters. **Open every picture** it names: it cannot see a number too wide for its
   column (`###`) or anything outside a table. When the sheet holds people's names or client data and sits
   in a git repo, add `--shots <a folder git ignores>`, so the pictures are not committed.
5. **Hand back:** links to the script and the file, the rebuild command, and the pictures. Nothing about
   how it was built.

## Rules

- **One table per block, starting with one header row.** Headers are text, unique, never empty; at most
  two lines at the column's width (the helper refuses longer: shorten the words or widen the column).
- **Totals sit under the table as `summary_rows`**, never inside it: sorting and filtering never move them.
- **Reading direction:** the helper sets it per cell (Hebrew right-to-left, an email or code left-to-right).
  A cell written after `dress` gets none: write every cell first, then `dress`.
- **Never save with openpyxl a workbook that has charts or pivot tables**: openpyxl drops them. Change
  those through Excel itself.
- **A sheet someone sent is not restyled** unless the person asks.
- **Do not change `look.py`'s values**: the look is the team's, and changes come with a kit update.

## Not tried yet

A left-to-right sheet, a wide sheet (over about 10 columns), two tables on one sheet, and scripts
written with xlsxwriter (the helper is openpyxl only). Show the person the first one of these before
calling it done.
