# site/

The only folder published to GitHub Pages. `index.html` is the one-file Workbench page, built with `node tools/build-single.mjs site/index.html` (not the test build). Rebuild it whenever `app/`, `src/`, `vendor/lfcp/1.4.1/` or the builder changes; `node tests/site-page.test.mjs` (also run on every pull request) fails if it was not.
