# Starter tasks

Small jobs for a first pull request. Each one is useful and can be done without knowing the whole app. Say in an issue which one you take, so that two people don't do the same.

| Task | Where | Done when |
|---|---|---|
| **Arabic counting of letters.** Check Redaction writes "4 حرفاً ورقماً", but Arabic counts 3 to 10 differently from 11 and up. | `describeSize` in `src/core/utils/redactionReportText.ts`, `src/core/utils/i18nHelpers.ts` | 1, 2, 3, 10, 11 and 100 read correctly, with a unit test |
| **Untranslated button names.** In "Images to PDF", the names for screen readers ("Move up", "Move down", "Remove image") are only in English. | `src/App.tsx`, search for `aria-label="Move up"` | Arabic pages have Arabic names |
| **Real icons on page buttons.** The buttons under a page use characters such as 🔍 and ⧉, which look different on every device. | `src/ui/components/VirtualizedThumbnailGrid.tsx`, `Icon.tsx` | The buttons use the app's own icons |
| **More everyday words for the search.** Pick five tools and add the words people use for them, in Arabic and English. | `src/core/utils/toolSearch.ts` | Each word finds its tool, with a unit test |
| **The list of features.** `docs/features.md` describes version 5.2. Most tools have changed since. | `docs/features.md`, `src/core/registry/toolRegistry.ts` | The list is made from the registry, or it is up to date |
| **Emoji in messages.** Several notes start with an emoji (💡, 🧹, 🔏). | `src/App.tsx`, `src/ui/components/ResultCard.tsx` | They use the app's icons, or none |

Know Arabic well? Reading the Arabic texts of a tool you use, and telling us what sounds odd, is just as welcome as code.
