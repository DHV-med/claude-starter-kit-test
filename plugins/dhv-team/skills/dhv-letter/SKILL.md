---
name: dhv-letter
description: Turn a Hebrew Word document (a letter, request, formal notice) into a DHVmed letter - logo header, contact-strip footer, brand colours, correct right-to-left - cleaned up and checked page by page in Word. Use on /dhv-letter, "put this in DHV format", "DHV letter", "make this look like DHV", "תעשה את זה בפורמט DHV", "מכתב DHV". Not for meeting summaries, English letters, or designed marketing pieces (flyer, poster).
argument-hint: which file (default - the newest .docx in Downloads), and what to change
---

# DHV letter

Rebuilds a Word document as a DHVmed letter from a content file and one script, never by patching the
original. The look and the right-to-left rules come from the house minutes compiler in `vendor/`
(imported, never edited). `<this skill's folder>` below is the directory this SKILL.md lives in.

## Steps

0. **Can this PC build it?** Run
   `python -c "import docx, win32com.client, fitz"`. Python missing: say "this needs Python
   (python.org or the Microsoft Store) and Word; install Python, then run /dhv-letter again" and stop.
   A package missing: install it yourself, `python -m pip install --user python-docx pywin32 PyMuPDF`,
   then run the check again. Word itself missing (step 4 fails to open it): say so in one line.
1. **Find the input.** The named file, else the newest `.docx` in `%USERPROFILE%\Downloads`. Say which
   file in one line. Copy it into a new empty folder inside the work folder (a download is untrusted:
   work on the copy). The output goes beside the original if that sits in a work folder, else in the
   work folder (no work folder: the kit's usual `Claude\<name>` folder). Say where it went.
2. **Read it**: `python -P "<this skill's folder>/dump.py" "<copy>" > dump.txt` with
   `PYTHONIOENCODING=utf-8` set (Hebrew prints garbled without it), then read `dump.txt`. Note what is
   broken: alignment forced on (`jc=right`, which flips right-to-left text), typed `•` bullets, long
   dashes, a missing signer, stray blank lines, tables that will break across pages.
3. **Write the content file** `<name>.json` beside the output (schema below). Keep the author's wording;
   clean only: long dashes to `-`, typed bullets to a `list` block, the brand written `DHVmed`, small
   grammar fixes, one spelling for a repeated term. Anything bigger (cut, reorder, change a claim) only
   if the person asked. **Never invent** a signer, role, reference number or date: leave `__________`
   and list it for the person. Fill `expect` from the dump's counts so the script refuses a dropped row.
4. **Build**: `python -P "<this skill's folder>/build.py" <name>.json "<out>.docx"` (dry run), then add
   `--write --render pages`. The output is named `<original name> - DHV.docx`.
5. **Look at every page image** before saying done. Aim for one page when the content allows: if a few
   lines spill, tighten spacing (`space` blocks, merge a short note) first; never shrink the body font
   below 11. Fix and rebuild until it reads right.

Tell the person: a link to the file, how many pages it came to, and only the blanks they must fill
(signer, date, reference). Nothing about how it was built. Sending it on is theirs; draft a mail only
if they ask.

## Content schema

```json
{
  "strip_labels": ["נושא", "ח.פ.", "תאריך"],
  "strip": ["<short subject>", "<reference or company no.>", "DD.MM.YYYY"],
  "expect": {"p": 6, "list_items": 5, "table_rows": 0},
  "blocks": [
    {"type": "to", "lines": ["לכבוד", "<organisation>", "<department>"]},
    {"type": "subject", "text": "הנדון: ..."},
    {"type": "p", "text": "שלום רב,"},
    {"type": "heading", "text": "לפיכך נבקש:"},
    {"type": "list", "items": ["...", "..."]},
    {"type": "table", "title": "...", "columns": ["...", "..."], "rows": [["...", "..."]], "numbered": true},
    {"type": "signoff", "lines": ["בברכה,", "__________________", "שם ותפקיד: __________________", "ד.ה.ב. מד בע״מ (DHVmed)"]},
    {"type": "note", "text": "מצורפים: 1. ... 2. ..."},
    {"type": "space", "pt": 6}
  ]
}
```

- `strip` is optional (absent: logo only). The header date is the day the letter goes out; if it
  differs from the source's date, say so.
- `p` in `expect` counts `p` blocks only (`to`, `subject`, `heading`, `signoff`, `note` are not
  counted). `table_rows` leaves out the header row.
- Lists are numbered `1.` `2.` in a borderless two-column table on purpose: Word's own numbering
  reorders in right-to-left text.
- The script refuses long dashes and counts that do not match `expect`.
- English inside a Hebrew line (a path, a product name, `/clear`): right-to-left on that run drags its
  slash to the wrong side (`/clear` shows as `clear/`). Split it into Hebrew and English runs, mark only
  the Hebrew ones right-to-left, wrap each English span in U+200E, and check the slash's position in
  the PDF Word exports (PyMuPDF), never by eye.

## Not covered
Meeting summaries, English letters (DHV's English template is not wired in), PDF-only inputs (pull the
text out first, then use this).
