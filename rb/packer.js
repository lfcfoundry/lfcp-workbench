// LFCP Workbench rebuild test: dedicated Save packer worker (#dpack). Receives pieces from every owner, assembles, packs.
'use strict';
if ((/Android/.test((self.navigator || {}).userAgent || '') || /[#,&]wmax/.test(location.hash)) && !/nowmax/.test(location.hash)) importScripts(new URL('memcap.js', self.location.href).href);   // Android: small memory maximums, see memcap.js
importScripts('../vendor/lfcp/' + (/t18/.test(location.hash) ? '1.8.0d' : (/savetier/.test(location.hash) ? '1.7.2t' : /lib172/.test(location.hash) ? '1.7.2' : /lib181/.test(location.hash) ? '1.8.1' : '1.8.3') + (/zprof/.test(location.hash) ? 'p' : '')) + '/lfc-pack-format1.js', 'save.js');
if (!/noshmod/.test(location.hash)) { const _i = LfcPack.init; let res; const got = new Promise((r) => { res = r; }); LfcPack.init = (o) => got.then((mods) => _i(Object.assign({}, o || {}, { modules: mods }))); self.__lfcmods = res; }
self.onmessage = (ev) => { const m = ev.data; if (m.t === 'lfcmods') { self.__lfcmods && self.__lfcmods(m.mods); return; } if (m.t === 'svPorts') RbSave.ownerPorts(m); else if (m.t === 'svStop') RbSave.stopJob(m.sid); else if (m.t === 'pkJob') RbSave.packerJob(m, (x, tr) => self.postMessage(x, tr)); };
if (/pkwarm/.test(location.hash)) LfcPack.init().then(() => LfcPack.warmShared && LfcPack.warmShared(16384)).catch(() => {});
