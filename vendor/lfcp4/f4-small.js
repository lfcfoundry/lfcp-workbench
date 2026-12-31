// LFCP format 4: the whole background shrink in one call: recipe columns, then value lists, reordered rows and the strong squeeze. Copyright (c) 2026 LFC Foundry. MIT License.
// Load after f4-squeeze.js. const job = F4Small(quickFile, {base, f4, workers, noRecipes, noOrder}); const {blob, recipes, recipeError} = await job.done;
// job.pause(), resume(), cancel(), hurry() and progress work as they do for F4Squeeze. The search for recipes is one worker of its own and cannot rest part-way.
// Recipes only make the file smaller, so any fault in the search means "no recipes" and the file is finished without them (recipeError says why).
(function (root) {
  'use strict';
  root.F4Small = function (file, opt) {
    opt = opt || {}; const base = opt.base || ''; let job = null, w = null, over = false, held = 0, rush = false, stop; const stopped = new Promise((_, r) => { stop = r; }); stopped.catch(() => {});
    const find = mod => new Promise((res, rej) => {
      w = new Worker(base + 'rc.js', { name: 'rc' }); const t = setTimeout(() => rej(Error('recipes: took too long')), opt.recipeMs || 300000), end = f => x => { clearTimeout(t); if (w) w.terminate(); w = null; f(x); };
      w.onmessage = e => e.data.err ? end(rej)(Error(e.data.err)) : end(res)(e.data); w.onerror = e => { if (e.preventDefault) e.preventDefault(); end(rej)(Error(e.message || 'recipes: did not start')); }; stopped.catch(end(rej)); w.postMessage({ file, mod, opt: opt.recipe });
    });
    const main = (async () => {
      const zmodule = opt.zmodule || await WebAssembly.compileStreaming(fetch(base + 'f4-shrink.wasm')); let src = file, recipes = 0, recipeError = null;
      if (!opt.noRecipes) try { const r = await find(zmodule); if (r.take.length) { src = r.blob; recipes = r.take.length; } } catch (e) { recipeError = String(e && e.message || e); }
      if (over) throw Error('squeeze: stopped');
      const go = src => { job = root.F4Squeeze(src, { ...opt, zmodule }); for (let i = 0; i < held; i++) job.pause(); if (rush) job.hurry(); return job.done; };
      let r; try { r = await go(src); } catch (e) { if (over || src === file) throw e; recipeError = String(e && e.message || e); recipes = 0; r = await go(file); }
      if (r.kept || r.blob.size >= file.size) { r.blob = file; r.kept = true; recipes = 0; }
      return { ...r, recipes, recipeError };
    })(); main.catch(() => {});
    const done = Promise.race([main, stopped]); done.catch(() => {});
    return { done, nudge: () => job && job.nudge(), cancel: () => { over = true; if (job) job.cancel(); stop(Error('squeeze: stopped')); }, pause: () => { held++; if (job) job.pause(); }, resume: () => { held = Math.max(0, held - 1); if (job) job.resume(); }, hurry() { rush = true; if (job) job.hurry(); return done; }, get progress() { return job ? job.progress : 0; } };
  };
})(typeof self !== 'undefined' ? self : this);
