# jotsum

jotsum lets you jot down notes with numbers, and it sums them up instantly.

It is a simple browser-based tool for quick, line-by-line calculations. You can freely mix text and numbers in each line, for example:

```
Tickets 2 * 49           98
Hotel 3 nights * 120    360
Fuel there and back      80
                        538
```

The numbers are extracted, calculated as a line result, and all line results are summed into a final total.

Try it directly in your browser: **[jerik.github.io/jotsum](https://jerik.github.io/jotsum/)** — no account, no installation. The page can be saved for offline use.

## Appearance

The page follows your system’s light/dark setting. It includes an app icon for installing jotsum as a web app.

---

## At a glance

| | |
| --- | --- |
| Line result | Each line is evaluated on its own; the result appears on the right, rounded to two decimals by default |
| Total | All contributing line results are summed in the total line below the sheet with a bold value. Its arrow moves the line below the header. |
| Escaping | `'2024` keeps a number out of the calculation |
| Headings | `# Rechnung 2024` labels a section without counting its numbers |
| Variables | `:rate = 85`, used later as `12 * :rate` |
| Subtotals | A `---` line shows the sum of the block above it |
| Previous result | `:PREV` references the nearest result above |
| Error hints | Structurally broken lines show `?` and stay out of the total |
| Input | Type, paste multiple lines at once, or pass text in the URL |

---

## Writing a calculation

A line is evaluated left to right with the usual precedence; parentheses work as expected. Text between the numbers is dropped before evaluation, so labels cost nothing.

```
Coffee beans 2 * 8.50     17
Filters 4.20            4.20
                       21.20
```

### Display

In the **⋯** menu, **Decimals: 2** (default) shows two decimal places for fractional results and none for whole numbers; **Decimals: 6** shows up to six, with trailing fractional zeros removed. Rounding is half away from zero (`1.005` → `1.01` with two decimals). The setting applies to all sheets in this browser; it is not stored in the sheet, shared link or `.txt` file.

Only the display is rounded — the calculation keeps full precision, so three lines of `1 / 3` each show `0.33` by default while the total shows `1`.

When you paste, import a `.txt` file or open a `?text=` link, jotsum silently removes thousands commas that would otherwise break the calculation. It does this even when decimal-comma conversion is off, but only for clear English formatting. Groups of three digits must be followed by a decimal point and digits (`9,008.12` → `9008.12`) or occur at least twice (`12,345,678` → `12345678`). The thousands rule leaves `9,008` alone because the comma could be a decimal separator.

**Paste 1,80 as 1.80** in the **⋯** menu converts decimal commas, including `1.228,08` → `1228.08` and `9,008` → `9.008`. With it off, these numbers stay as written. The setting starts on if your browser’s region uses a decimal comma. jotsum remembers your choice. Neither conversion applies while typing or opening a shared sheet (`#s=`). When you paste, only the incoming text is converted.

Click either part of the config status line below **Total** (for example, `.00 · comma → dot`) to toggle decimal places or decimal-comma conversion. The paste-convert part lights up for about two seconds only when a decimal comma changes to a dot. If you move the total to the top, the config status line stays below the last sheet line.

### Keeping numbers out

An apostrophe directly before a digit keeps that number out of the calculation:

```
Invoice '2024 Material 500     500
```

Only `500` is counted. The apostrophe has to sit directly in front of a digit, so words like `don't` are unaffected.

---

## Headings

Start a line with one to six `#` characters followed by a space (for example, `# Rechnung 2024` or `## Materials`). Headings appear larger and bold, with a line result of 0. Their numbers and expressions are excluded from the total and all subtotals. A heading does not start a new subtotal block; use `---` for that.

---

## Variables

A line of the form `:name = value` defines a variable. Any later line can read it as `:name`. Definition lines are greyed out and do not count towards the total.

```
:rate = 85                85
Consulting 12 * :rate   1020
Workshop 4 * :rate       340
                        1360
```

Variables are resolved in document order, so a definition has to come before its use. A name starts with a letter or `_` and continues with letters, digits and `_`; it never contains a `-`. So `:1Test = 5` is not a definition. Names are case-sensitive: `:Auto = 5` does not define `:auto`, which produces "Unknown variable :auto" when used. A dash is always the operator, so in `:total-50` the `-` is a subtraction.

A `:` in front of a digit never starts a variable. With a digit directly before and directly after it, the `:` is part of a time, and a time is text:

```
Price:100                100
Time 10:30                 0
                         100
```

`Price:100` counts as 100. `Time 10:30` yields no number and no error; like any text it shows 0.

---

## Previous result

`:PREV` uses the nearest line above with a result, including zero, a variable definition, or a subtotal. It skips blank lines, headings, and text with no unescaped numbers or resolved variables. If the nearest relevant line has an error, it reports “The line above has an error”. If there is no such line, it reports “No line above with a result”.

The name `:PREV` is case-insensitive and reserved. Defining it in any spelling reports “:PREV is reserved”.

## Subtotals

A separator line sums the line results since the previous separator and shows that subtotal. A line is a separator when it starts with three or more `-` followed by a space or the end of the line.

```
Design 12 * 85           1020
Development 30 * 85      2550
---                      3570
VAT :PREV * 0.19        678.30
                       4248.30
```

Use `:name = :PREV` directly below a separator to save its subtotal under a stable name.

A subtotal only reads lines that are already part of the total, so it is not added a second time.

Everything after the dashes is only a label:

```
Rent 800                  800
--- Miete                 800
Fee 20                     20
--- 5                      20
                          820
```

Both `--- Miete` and `--- 5` show the subtotal; the `5` counts nowhere. Without the space, `---5` is no separator but an ordinary line with a number.

---

## When a line is broken

Text alone is not an error: `apples` evaluates to 0 by design. A line is only flagged when its structure cannot be resolved. The sum column then shows `?`, the line is marked, and the reason appears in the tooltip. The line is excluded from the total; the rest of the sheet is unaffected.

| Case | Example |
| --- | --- |
| Missing operator between two numbers | `(2+3) (4+5)` |
| Operator without a value | `5 +` |
| Unbalanced parentheses | `(2+3` |
| Undefined variable | `12 * :rate` |
| Division by zero | `10 / 0` |

A line with an operator but no complete expression is an error too, for example `-`, `Lunch 12 + .` or `:rate = -`. It shows `?` and does not count towards the total. Text without numbers, like `make-love-not-war`, stays free of errors.

A broken definition leaves no valid value behind, even if the variable had one before. Every line that uses the variable then shows `?` as well:

```
:rate = 85                85
Before 2 * :rate         170
:rate = -                  ?
12 * :rate                 ?
                         170
```

No hint is shown while the caret is in the line, since a half-typed line is broken more often than not. It appears once the line loses focus.

---

## Input

**Paste.** Text goes at the cursor and replaces any selected text in the active line. Press `Ctrl+Z` to undo a single-line paste.

Pasting several lines splits the active line like a text editor. The first pasted line follows the text before the cursor. The rest become new lines below it. The text after the cursor moves to the end of the last pasted line, with the cursor just before it. jotsum skips blank lines and recalculates the results and total.

**Saved sheets.** Sheets are saved automatically in this browser. A tab can restore its own selection after a reload when sessionStorage is available; a tab without its own selection starts empty after migration. Several sheets are kept side by side; see [Shortsaves](#shortsaves) and [Working in multiple tabs](#working-in-multiple-tabs).

**URL.** `?text=...` opens the given text as a sheet of its own on load, with `%0A` as the line break. It becomes a new shortsave and does not overwrite any existing one; after a reload it is not imported again:

URL input preserves blank lines (including an empty `?text=`) and is decoded once, so literal `%` text is kept.

[`?text=3+apples+%2B+4+pears%0A2+bananas+*+7+melons`](https://jerik.github.io/jotsum/?text=3+apples+%2B+4+pears%0A2+bananas+*+7+melons)

**Shared fragment.** `#s=1d.<base64url>` contains UTF-8 text compressed with deflate-raw; `#s=1u.<base64url>` contains uncompressed UTF-8 when that is shorter. Base64url has no padding. Lines are joined with `\n`. Opening a fragment previews and calculates the sheet without saving; **Save to my sheets** (or editing) creates a new shortsave. Invalid links, encoded parts over 64 KB, decoded text over 256 KB, and more than 2000 lines are rejected.

**Text files.** Use **Export .txt** in the header’s **⋯** menu to download the open sheet as UTF-8 `.txt`, named after its display name with unsafe filename characters replaced by underscores and each remaining run of whitespace replaced by a single underscore. Use **Import .txt…** in that menu to choose a `.txt` file, or drop one onto the sheet. Each import opens a new shortsave and leaves existing sheets unchanged. Windows line endings are normalized; blank lines are preserved. Files larger than 256 KiB (262,144 bytes) or 2000 lines are rejected with a notice.

**Offline.** Saving the page stores one self-contained HTML file, including the script, so it runs without a connection.

---

## Sharing

Click **Share** in the header to copy a self-contained link. The sheet lives in the URL fragment, which browsers do not send to GitHub Pages; anyone with the link can open it. It is a snapshot, so later edits do not change the shared sheet. Links longer than 2000 characters show a warning because some messengers may cut them.

The compact header has icons for **Saved sheets**, **New sheet**, **Share**, and **⋯**, alongside the open sheet’s name. The menu offers text file import and export, decimals, **Paste 1,80 as 1.80**, quick help, keyboard shortcuts, offline download, **About / GitHub**, and the version. Changing either number setting closes the menu.

The total appears below the last line, with a thin separator and a bold value in the result column. Clicking the value copies it, like `Alt+C`. A floating pill shows the total when the total line scrolls out of view. The arrow moves the total line directly below the header and back. The browser remembers the choice.

## Messages

Messages appear as an overlay at the bottom. Confirmations disappear after 5 seconds and “Total copied” after 1.5 seconds. Hovering over a message or focusing it pauses the timer. Errors and messages with an action stay until dismissed. Press `Esc` to dismiss the newest message when the menu and drawer are closed, or use its **×** button. A failed save in this browser shows a message with **Export** to keep a copy.

## Shortsaves

Every sheet is a shortsave. It is saved automatically on every change; there is no save button.

**New sheet.** **New** in the header opens an empty sheet. All existing shortsaves are kept.

**Saved sheets.** The **Saved sheets** list shows every shortsave, named after its first nonblank line (a heading without its `#`, an empty sheet as `Untitled`). Right of the name, each entry shows the sheet's total, rounded like the sheet's total; a sheet without a number shows no total, and long names are shortened. The sheet that is open is highlighted. The far-left sidebar button or `Alt+B` (`Ctrl+B` also works) opens and closes the drawer; while the sidebar is pinned, it moves the focus between the list and the sheet instead. Its badge shows the sheet count, capped at `99+`. At widths of 700 px or more, the pin button keeps the sidebar beside the sheet; this preference is remembered. The heading also has a **+** button for a new sheet. An unpinned drawer closes with the sidebar button, backdrop, `Escape`, or by opening an entry. The header always shows the open sheet’s name. Tab visits pin, **+**, then the list as one stop. Inside the list, arrows move focus, Enter opens, and Delete asks to delete the focused sheet. `Alt+↑` / `Alt+↓` opens the previous / next saved sheet from anywhere, retaining focus in the editor or list.

**Open and edit.** Tap or click an entry to open it. You keep editing it in place, and every change lands in the same shortsave.

**Delete.** The delete icon next to an entry asks for confirmation in a dialog (“Delete sheet?”, **Cancel** is preselected) and then removes the saved sheet; there is no undo button. Deleting the sheet that is open leaves an empty sheet. Another tab still displaying it can restore it by continuing to type; see [A notice about another tab](#a-notice-about-another-tab).

**Only this browser.** Shortsaves live in the localStorage of this browser on this device. Nothing is synced, another browser or device does not see them, and clearing the site data deletes them. Single sheets can be exported and imported as text files; exporting all sheets at once is still open ([#7](https://github.com/jerik/jotsum/issues/7)).


## Working in multiple tabs

Each tab has its own sheet selection. Opening a saved sheet or choosing **New**
in one tab does not change what another tab has open. With available
sessionStorage, that selection survives a reload in the same tab. If
sessionStorage is unavailable, the selection falls back to memory for the
current page only; it cannot be retained across a reload.

The one-time migration preserves the old saved sheet and can select it in the
tab performing the migration. After migration, a tab without its own valid
selection starts with a new empty sheet, rather than taking another tab's
selection. Existing saved sheets remain available in **Saved sheets**. A
browser's duplicate-tab feature may copy sessionStorage, so a duplicated tab
can initially have the same selection.

There is no live synchronization of the open editor. The saved-sheet list can
update when another tab saves, but your displayed text and selection stay as
they are. Changes to different sheets are saved independently. If two tabs edit
the same sheet, the last successful save wins for the whole sheet; their text
is not merged. Reloading a tab with a retained selection reads the latest saved
version of that sheet. If it has been deleted, the tab opens an empty sheet.

### A notice about another tab

When another tab changes or deletes your open sheet, a notice explains what
happened without replacing your text:

| Action | Sheet changed in another tab | Sheet deleted in another tab |
| --- | --- | --- |
| **Reload** | Replaces your editor text with the latest saved version, including saves made after the notice appeared. Further typing saves to that same sheet. | Opens a new empty sheet. Further typing creates a new saved sheet with a new ID. |
| **Dismiss** | Hides the notice and keeps your text and selection. It does not save or accept the foreign version. | Hides the notice and keeps your text and its original sheet ID. It does not restore the deleted sheet by itself. |
| Continue typing, with the notice open or after closing it | Saves your current editor text over the foreign version of the same sheet. | Restores your current editor text as the same sheet under its original ID. |

Merely focusing the editor or moving the caret does not overwrite a foreign
change or restore a deleted sheet. **Reload** abandons your current editor
version, including any local edits that could not be saved. If the saved data
cannot be read, the editor and notice remain in place. A successful save after
continued typing dismisses the notice; a failed save leaves it visible.

---

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Alt + B` / `Ctrl + B` | Toggle saved sheets |
| `Alt + ↑` / `Alt + ↓` | Open previous / next saved sheet |
| `F1` | Toggle quick help |
| `F2` / `Ctrl + /` (also `Ctrl + ?`) | Toggle keyboard shortcuts |
| `Delete` in saved sheets | Delete the focused sheet, after confirmation |
| `↑` / `↓`, `Enter` in saved sheets | Move focus, open focused sheet |
| `Alt + N` | New sheet |
| `Escape` | Close help, the action menu, saved sheets drawer, or newest message |
| `Enter` | On the last line: new line. Otherwise: move down |
| `Ctrl + Enter` | Insert a new line below the current one |
| `Ctrl + Shift + Enter` | Insert a new line above the current one |
| `Ctrl + Delete` | Remove the current line |
| `↑` / `↓` | Move between lines |
| `Alt + C` | Copy the displayed total |

---

Source and issues on [GitHub](https://github.com/jerik/jotsum).

Released under the [MIT License](LICENSE).
