# Looking at the Studio

The owner judges by looking. These are the small scripts used to look before showing him anything. They drive Chrome against a Studio that is already running and write screenshots; read the screenshots.

Run them from `packages/journey-studio/` (they need its `playwright-core`), with the Studio on `http://127.0.0.1:4777`.

| Script | What it does |
| --- | --- |
| `node scripts/look/walk.mjs <base> <keyfile or -> <outPrefix> <width> "/route::name" …` | Opens each route and pictures it. With a key file it signs in first (a served Studio). Prints console errors. |
| `node scripts/look/step.mjs <journey> <row> <outPrefix> [markIndex]` | Opens a journey's storyboard, selects a row of the rail (0 is the start), pictures the stage at rest, and with `markIndex` again while pointing at that check mark. `WAIT` and `MID` (milliseconds) take an extra picture mid-playback. |
| `node scripts/look/burst.mjs <journey> <row> <outPrefix> <count> <everyMs> [delayMs]` | A run of pictures after selecting a row: the only way to see motion. |
| `node scripts/look/new.mjs <outPrefix> [width] [height]` | Opens the new-journey dialog (or the screen at `ROUTE`, such as `/data?s=kitchen/empty`) and pictures it at rest, then after each step in `STEPS` (`name::code using page`, separated by `;;`). `SCHEME=dark` for the dark theme. |
| `node scripts/look/film.mjs <outDir> [everyMs]` | Films the making of a journey (open the dialog, choose a page, change size, find, record) as numbered pictures per scene, then removes the journey it made. `RECORD=<n>` sets how many pictures follow the press of Record. |
| `node scripts/look/sheet.mjs <dir> <scene> [columns] [everyNth] [x,y,w,h]` | Lays one filmed scene out on a single sheet, optionally cropped: read it left to right to see the motion. |
| `python3 scripts/look/audit-marks.py` (from the project folder, e.g. `frontend/`) | Checks every stored check mark against its picture's own element map. Must end with `not on their words: 0 | outside any picture: 0`. |

For anything that changes a journey, make a throwaway copy first (`POST /api/journey/duplicate?id=…`), work on the copy, and delete it. A copy has no pictures until it has run.
