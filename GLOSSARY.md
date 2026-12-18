# Glossary

Shared names for the parts of jotsum, so issues, reviews and conversations
mean the same thing. One term per object; synonyms listed under *Not* are
avoided in code, docs and commit messages. The German column is the word we
use when talking in German.

## Page

| Term | What it is | German | Code | Not |
|---|---|---|---|---|
| **header** | The bar at the top with the sidebar button, breadcrumb and header actions. Stays visible while scrolling. | Kopfzeile | `.site-header`, `.wrap` | toolbar, top bar |
| **breadcrumb** | `jotsum / <sheet name>` in the header. | Brotkrume | `.breadcrumb`, `#current-sheet-name` | title |
| **sidebar button** | Far-left header button that opens the drawer, with the **sheet count badge**. | Seitenleisten-Knopf | `#drawer-toggle`, `#sheet-count` | hamburger |
| **header actions** | **New sheet** (`+`), **Share**, **More menu** (`⋯`). | Kopfzeilen-Knöpfe | `#header-actions` | |
| **more menu** | The `⋯` menu: import, export, decimals, paste-convert, quick help, keyboard shortcuts, offline download, about, version. | Menü „⋯“ | `#more-toggle`, `#more-actions` | settings |
| **sheet column** | The centred column, at most 760 px wide, that holds the sheet; header and total align to it. | Blattspalte | `--sheet-w`, `.content` | page width |

## Sidebar

| Term | What it is | German | Code | Not |
|---|---|---|---|---|
| **sidebar** | The **Saved sheets** panel. Opens as a **drawer** over the sheet, or is **pinned** beside it (700 px and wider). | Seitenleiste | `#sidebar` | |
| **drawer** | The sidebar while it overlays the sheet, with a **backdrop**. | Schublade | `.sidebar`, `#drawer-backdrop` | popup |
| **pin** | The button that keeps the sidebar beside the sheet. | Pin, anpinnen | `#pin-sidebar`, `body.sidebar-pinned` | |
| **sheet list** | The list of saved sheets; each **entry** shows name, total and a delete icon. The open sheet's entry is highlighted. | Blattliste, Eintrag | `#shortsave-list` | |

## Sheet

| Term | What it is | German | Code | Not |
|---|---|---|---|---|
| **sheet** | One document of lines. Saved automatically as a **shortsave**. | Blatt | `jo-sheet`, `#sheet` | note, page, file |
| **shortsave** | The stored form of a sheet in this browser's localStorage. In the UI only "saved sheet". | Shortsave, gespeichertes Blatt | `load_store`, `STORE_STORAGE_KEY` | |
| **line** | One line of input text, left in the **text column**, with its **result** on the right. | Zeile | `jo-line` | row, cell |
| **result** | The value of one line, right in the **result column**, in its **result cell**. | Ergebnis | `jo-sum` | sum (except in code), line total |
| **active line** | The line with the cursor: lighter background and green bar on the left. | aktive Zeile | `jo-line.is-active` | selected line |
| **hint** | The greyed example on an empty sheet; disappears when typing. | Beispiel-Hinweis | `.is-placeholder` | placeholder (in prose) |

## Line types

| Term | What it is | German | Example | Code |
|---|---|---|---|---|
| **calculation** | A line with numbers and operators; text between them is dropped. | Rechnung, Rechenzeile | `Coffee 2 * 8.50` | type `value` |
| **text line** | A line without numbers; result 0, counts nothing. | Textzeile | `here we go.` | |
| **heading** | A line starting with `#`; labels a section, counts nothing. | Überschrift | `# Rent 2026` | `.is-heading` |
| **definition** | Assigns a **variable**; italic and blue, line and result. | Definition | `:rate = 85` | `.is-definition` |
| **variable** | A name starting with `:` used in later lines. | Variable | `12 * :rate` | |
| **:PREV** | The nearest result above. Reserved name. | `:PREV` | `:PREV * 0.19` | |
| **separator** | A line of three or more `-`; shows the **subtotal** of the block above, text after the dashes is its **label**. | Trennzeile | `--- Rent` | `.is-separator` |
| **subtotal** | The sum shown on a separator line, bold. | Zwischensumme | | |
| **escaped number** | A number prefixed with `'`, kept out of the calculation. | maskierte Zahl | `Invoice '2024` | |
| **error** | A line whose structure cannot be resolved; result `?`, reason in the tooltip, excluded from the total. | Fehler, Fehlerzeile | `1 1` | `.is-error` |

## Total

| Term | What it is | German | Code | Not |
|---|---|---|---|---|
| **total** | The sum of all contributing results. Bold. Copied by click or `Alt+C`. | Summe, Total | `#total`, `sheet_total` | grand total |
| **total line** | The line with the label `Total`, the total value and the **position arrow**. It is either the **total bottom line** or the **total top line**. | Summenzeile | | total row, total bar, footer |
| **total bottom line** | The total line directly below the last line of the sheet. Default. | Summenzeile unten | `#total-row` | |
| **total top line** | The total line fixed below the header. | Summenzeile oben | `.top-total`, `body.total-top` | |
| **total rule** | The thin rule between the sheet and the total line. | Schlussstrich | `border-top` of `#total-row`, `border-bottom` of `.top-total` | |
| **position arrow** | Small arrow right of the total; switches between total bottom line and total top line. Remembered per browser. | Pfeil | `#total-position`, `body.total-top` | toggle |
| **pill** | The floating `Σ …` bubble bottom right, shown while the total bottom line is out of view. Copies on click. | Schwebefeld, Badge | `#total-pill` | toast, badge (in code) |
| **config status line** | Small muted line below the word `Total`: decimals part (`.00` / `.000000`) and paste-convert part (`comma → dot` / `comma kept`). Clicking a part toggles that setting and shows a short message. Stays at the bottom when the total top line is used. | Config-Statuszeile | `#settings-hint`, `#decimals-hint`, `#paste-comma-hint` | settings hint, status bar |
| **paste-convert** | Setting that turns decimal commas in pasted or imported text into dots (`1,80` → `1.80`, `1.228,08` → `1228.08`). Default from the browser region; toggled in the more menu or the config status line. A conversion lights up the paste-convert part of the config status line; there is no Undo. Independent of it, English thousands commas in a certain format (`9,008.12`, `12,345,678`) are always removed, silently. | Paste-Convert | `paste_comma_enabled`, `convert_decimal_commas`, `PASTE_COMMA_STORAGE_KEY` | locale mode, auto-convert |

## Feedback and dialogs

| Term | What it is | German | Code | Not |
|---|---|---|---|---|
| **message** | Short overlay at the bottom with a tone (success, info, warning, error); confirmations vanish by themselves. | Meldung | `show_message`, `#messages` | toast, snackbar, alert |
| **dialog** | A modal window in jotsum's style: **quick help**, **keyboard shortcuts**, **delete dialog**. | Dialog | `<dialog>` | popup, alert |
| **delete dialog** | Asks before a sheet is deleted. | Lösch-Dialog | `#delete-sheet-dialog` | confirm |
| **tooltip** | The browser's hover text, e.g. the reason of an error. | Tooltip | `title` | |

## Sharing and files

| Term | What it is | German | Code |
|---|---|---|---|
| **share link** | A self-contained snapshot link; the sheet lives in the URL fragment `#s=`. | Teilen-Link | `share_sheet` |
| **URL text** | Text passed with `?text=`, opened as a sheet. | URL-Text | `handle_url_params` |
| **export / import** | A sheet as a `.txt` file, out and in. | Export / Import | `export_sheet`, `import_sheet_file` |
| **preview** | A build of an `objective/*` branch under `/jotsum/preview/<name>/`, with its own storage. | Vorschau | `storage_namespace` |
| **variant** | One design alternative in a preview round, named `R<round>` or `R<round>-V<n>`. | Variante | `<title>` |
