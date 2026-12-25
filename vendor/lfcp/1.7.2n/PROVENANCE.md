# lfc-pack 1.7.2 format-1 vendor copy

- Source: https://github.com/lfcfoundry/JS-modules, modules/lfc-pack/lfc-pack-format1.js at main commit eab67b6 (2026-12-05).
- Version 1.7.2, API 1. MIT, Copyright (c) 2026 LFC Foundry (LICENSE-JS-modules.txt); bundled zstd notice in NOTICE-zstd.txt.
- Used by the rebuilt engine (rb/) and, on the rebuild branch, by app/worker.js, so files the rebuild stores open in the current engine too.
- sha256 of lfc-pack-format1.js: 593843517685ee357be60aee6059bed38418070f756d73006b4aafa3430b8cac

This folder (1.7.2n) is 1.7.2 with one change: maps keyed by column names are made without a prototype (`{}` became `Object.create(null)`), so columns named constructor, valueOf or hasOwnProperty keep their data. Same change as tools/build-single.mjs makes for the one-file page.
