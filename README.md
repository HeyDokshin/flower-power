<p align="center"><img src="logo.png" width="160" alt="Flower Power logo: pixel flowers"></p>

# Flower Power

A wall of pixel flowers, one per news story. Every hour the headlines of N1, Danas, AP, DW and Al Jazeera are read and scored
against a word list: bad news grows dark flowers, good news bright ones, neutral news faded ones. Hover a flower
to read its headline, click to open the story.

The menu is the `…` button. It appears once you have been moving the mouse for 5 seconds and hides after 5 seconds of stillness.
It switches sources and captions on and off and shows, per source, the share of dark and bright stories.

## Files

| File | What it is |
|---|---|
| `index.html` | The page: flowers, wind, mouse, menu. No dependencies. |
| `scan.mjs` | Reads the feeds, scores them, writes `news.json`. Node 18+, no dependencies. |
| `lexicon.json` | The word list (English and Serbian). Edit it freely; its first entry explains the format. |
| `news.json` | The latest scan. Rewritten by the scanner. |
| `logo.png` | The logo, also used as the page icon. |
| `manifest.webmanifest`, `sw.js`, `icon-*.png` | Make the page installable as a full-screen app (Add to Home Screen). |
| `.github/workflows/scan.yml` | Runs the scanner every hour and commits `news.json`. |

## Publish on GitHub Pages

1. Create a repository and push these files to the `main` branch. On a free account the repository has to be public.
2. **Settings → Pages**: set *Source* to *Deploy from a branch*, branch `main`, folder `/ (root)`.
3. **Settings → Actions → General → Workflow permissions**: choose *Read and write permissions*.
4. **Actions → Scan news → Run workflow** to do the first scan right away. After that it runs by itself every hour.

## Run locally

```bash
node scan.mjs --serve
```

Then open http://127.0.0.1:4173. Run `node scan.mjs` to scan once and exit.

## Notes

- AP and DW are read through Google News, so only their headlines are scored and their links go through a Google redirect.
- The scoring is a word list, not a language model: it does not understand context and will sometimes be wrong.
