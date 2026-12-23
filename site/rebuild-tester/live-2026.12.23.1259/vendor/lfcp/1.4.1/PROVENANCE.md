# lfc-pack 1.4.1 format-1 vendor copy

- Source: https://github.com/lfcfoundry/JS-modules, modules/lfc-pack/lfc-pack-format1.js at main commit d583519 (2026-12-03).
- Version 1.4.1, API 1. MIT, Copyright (c) 2026 LFC Foundry (LICENSE-JS-modules.txt); bundled zstd notice in NOTICE-zstd.txt.
- lfc-pack without format 2: same global LfcPack, same format 1 bytes; packBlock and packStream take { numberTrial: false } (Workbench uses it for the internal import copy, for Parquet imports and for Save; the idle repack uses the default, which in 1.4.1 also tries the number format on plain-decimal columns).
- Workbench loads the older vendor/lfcp/0.14.10 copy only when its worker address carries #lib=old (tester link switch lib=old), to compare the two libraries on the same page.
- sha256 of lfc-pack-format1.js: 22883ca0748e7c3caf4ee69f0afd06a17fbb8497262f98b07014366bd311a588
