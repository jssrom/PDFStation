# Adding a tool

A tool goes through nine places. TypeScript and the tests tell you when one is missing, so start at the top and follow the errors. The example is **Remove Clickable Links** (`strip-hyperlinks`), one of the simplest tools: search for that name and you see every step.

1. **What the tool needs.** Add an entry to the union in `src/core/types.<area>.ts`, for example `types.everyday.ts`: the tool's `id`, the document, its settings and the name of the new file.
2. **The work.** Write a function in `src/core/engines/<area>/`. It gets the file as an `ArrayBuffer` and returns the new file. Use `savePdfClean()` for saving, so that removed parts are really gone, and `onProgress()` for longer work. No React and no page in here: this runs in a worker.
3. **The worker.** In `src/core/workers/pdf.worker.ts`, load your function with `await import(...)` when the tool is asked for. This keeps the first page small.
4. **The list of tools.** Add a line to `src/core/registry/toolRegistry.ts`: name and purpose in Arabic and English, the group, and who it is for. The menu, the search and the tool's own web page come from this line. If it is a variation of another tool, use `foldedInto` and `modeTabs` instead of a new entry in the menu.
5. **A short guide.** One sentence in both languages in `src/core/utils/toolMicroGuides.ts`.
6. **The settings on the page.** Add the fields to the panel of the area (`src/ui/components/<Area>ToolPanels.tsx`) and their starting values to `src/core/state/workspaceDefaults.ts`. Good starting values matter most: many people only press the button.
7. **From the page to the worker.** Turn the settings into the entry from step 1 in `src/ui/workspace/buildToolOperation.ts`.
8. **Its drawing.** Add a small before-and-after scene to `src/site/pictures.ts` for a tool that has its own entry in the menu, then run `node scripts/link-pictures.mjs`. That makes the picture people see when the tool's address is shared.
9. **Tests.** Test the function with a small file in `tests/unit/`. Make the file in the test, or add one without personal data to `tests/fixtures/`. Open the result again and check what is in it, not only that something came back.

A tool that works on the page itself, such as Highlight & Comment (`mark-pdf`), can bring its own panel and button instead: add it to `PanelOnlyTool` and `PanelOperation` in `src/core/types.unified.ts`, load the panel in `ToolPanel.tsx`, and skip steps 6 and 7.

It also helps to add everyday words for the tool in `src/core/utils/toolSearch.ts`, in both languages.

## Rules that keep the app what it is

- **Nothing leaves the device.** No requests to other servers, no analytics, no fonts or scripts from elsewhere.
- **Both languages, always.** Write the Arabic and the English together, and look at the page in both directions.
- **Never change the person's own file.** Work on a copy.
- **Say what you cannot do.** If a tool turns pages into pictures or misses something, tell people before they press the button.
- **Plain words.** Write what a person would say, not what the file format calls it.

## Before you open a pull request

```bash
npm run verify        # types, lint, unit tests, build
npm run check:bundle  # the first load stays under 300 KB
npm run test:e2e      # browser tests
```
