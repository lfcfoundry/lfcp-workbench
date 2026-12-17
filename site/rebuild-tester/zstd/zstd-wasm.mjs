// ../dl/zw/package/dist/web/zstd.js
var __awaiter = function(thisArg, _arguments, P, generator) {
  function adopt(value) {
    return value instanceof P ? value : new P(function(resolve) {
      resolve(value);
    });
  }
  return new (P || (P = Promise))(function(resolve, reject) {
    function fulfilled(value) {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    }
    function rejected(value) {
      try {
        step(generator["throw"](value));
      } catch (e) {
        reject(e);
      }
    }
    function step(result) {
      result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected);
    }
    step((generator = generator.apply(thisArg, _arguments || [])).next());
  });
};
var createZstdModule = (() => {
  var _a, _b;
  var _scriptName = (_b = (_a = globalThis.document) === null || _a === void 0 ? void 0 : _a.currentScript) === null || _b === void 0 ? void 0 : _b.src;
  return function() {
    return __awaiter(this, arguments, void 0, function* (moduleArg = {}) {
      var _a2, _b2;
      var Module2 = moduleArg;
      var ENVIRONMENT_IS_WEB = !!globalThis.window;
      var ENVIRONMENT_IS_WORKER = !!globalThis.WorkerGlobalScope;
      ((_b2 = (_a2 = globalThis.process) === null || _a2 === void 0 ? void 0 : _a2.versions) === null || _b2 === void 0 ? void 0 : _b2.node) && globalThis.process;
      var quit_ = (status, toThrow) => {
        throw toThrow;
      };
      if (ENVIRONMENT_IS_WORKER)
        _scriptName = self.location.href;
      var scriptDirectory = "";
      function locateFile(path) {
        return scriptDirectory + path;
      }
      var readAsync, readBinary;
      if (ENVIRONMENT_IS_WEB || ENVIRONMENT_IS_WORKER) {
        try {
          scriptDirectory = new URL(".", _scriptName).href;
        } catch (_c) {
        }
        if (ENVIRONMENT_IS_WORKER)
          readBinary = (url) => {
            var xhr = new XMLHttpRequest();
            xhr.open("GET", url, false);
            xhr.responseType = "arraybuffer";
            xhr.send(null);
            return new Uint8Array(xhr.response);
          };
        readAsync = (url) => __awaiter(this, void 0, void 0, function* () {
          var response = yield fetch(url, { credentials: "same-origin" });
          if (response.ok)
            return response.arrayBuffer();
          throw new Error(response.status + " : " + response.url);
        });
      }
      console.log.bind(console);
      var err = console.error.bind(console);
      var wasmBinary;
      var ABORT = false;
      var EXITSTATUS;
      function getMemoryBuffer() {
        return wasmMemory.buffer;
      }
      function updateMemoryViews() {
        var _a3;
        if ((_a3 = HEAP8 === null || HEAP8 === void 0 ? void 0 : HEAP8.buffer) === null || _a3 === void 0 ? void 0 : _a3.resizable)
          return;
        var b = getMemoryBuffer();
        Module2["HEAP8"] = HEAP8 = new Int8Array(b);
        Module2["HEAPU8"] = HEAPU8 = new Uint8Array(b);
      }
      function preRun() {
      }
      function initRuntime() {
        0;
        wasmExports["g"]();
      }
      function postRun() {
      }
      function abort(what) {
        what = `Aborted(${what})`;
        err(what);
        ABORT = true;
        what += ". Build with -sASSERTIONS for more info.";
        throw new WebAssembly.RuntimeError(what);
      }
      var wasmBinaryFile;
      function findWasmBinary() {
        return locateFile("zstd.wasm");
      }
      function getBinarySync(file) {
        if (file == wasmBinaryFile && wasmBinary)
          return new Uint8Array(wasmBinary);
        if (readBinary)
          return readBinary(file);
        throw "both async and sync fetching of the wasm failed";
      }
      function getWasmBinary(binaryFile) {
        return __awaiter(this, void 0, void 0, function* () {
          if (!wasmBinary)
            try {
              return yield readAsync(binaryFile);
            } catch (_a3) {
            }
          return getBinarySync(binaryFile);
        });
      }
      function instantiateArrayBuffer(binaryFile, imports) {
        return __awaiter(this, void 0, void 0, function* () {
          try {
            var binary = yield getWasmBinary(binaryFile);
            var instance = yield WebAssembly.instantiate(binary, imports);
            return instance;
          } catch (reason) {
            err(`failed to asynchronously prepare wasm: ${reason}`);
            abort(reason);
          }
        });
      }
      function instantiateAsync(binary, binaryFile, imports) {
        return __awaiter(this, void 0, void 0, function* () {
          if (!binary)
            try {
              var response = fetch(binaryFile, { credentials: "same-origin" });
              var instantiationResult = yield WebAssembly.instantiateStreaming(response, imports);
              return instantiationResult;
            } catch (reason) {
              err(`wasm streaming compile failed: ${reason}`);
              err("falling back to ArrayBuffer instantiation");
            }
          return instantiateArrayBuffer(binaryFile, imports);
        });
      }
      function getWasmImports() {
        var imports = { a: wasmImports };
        return imports;
      }
      class ExitStatus {
        constructor(status) {
          this.name = "ExitStatus";
          this.message = `Program terminated with exit(${status})`;
          this.status = status;
        }
      }
      var HEAP8;
      var handleException = (e) => {
        if (e instanceof ExitStatus || e == "unwind")
          return EXITSTATUS;
        quit_(0, e);
      };
      var keepRuntimeAlive = () => true;
      var _proc_exit = (code) => {
        EXITSTATUS = code;
        if (!keepRuntimeAlive())
          ABORT = true;
        quit_(0, new ExitStatus(code));
      };
      var maybeExit = () => {
        if (!keepRuntimeAlive())
          try {
            _exit(EXITSTATUS);
          } catch (e) {
            handleException(e);
          }
      };
      var callUserCallback = (func, ...args) => {
        if (ABORT)
          return;
        try {
          return func(...args);
        } catch (e) {
          handleException(e);
        } finally {
          maybeExit();
        }
      };
      var timers = /* @__PURE__ */ new Map();
      var _emscripten_get_now = () => performance.now();
      var HEAPU8;
      var alignMemory = (size, alignment) => Math.ceil(size / alignment) * alignment;
      var getHeapMax = () => 2147483648;
      var growMemory = (size) => {
        var oldHeapSize = wasmMemory.buffer.byteLength;
        var pages = (size - oldHeapSize + 65535) / 65536 | 0;
        try {
          wasmMemory.grow(pages);
          updateMemoryViews();
          return 1;
        } catch (e) {
        }
      };
      var _exit = (status) => {
        EXITSTATUS = status;
        _proc_exit(status);
      };
      if (Module2["wasmBinary"])
        wasmBinary = Module2["wasmBinary"];
      var __emscripten_timeout, wasmMemory;
      function assignWasmExports(wasmExports2) {
        Module2["_ZSTD_isError"] = wasmExports2["h"];
        Module2["_ZSTD_compressBound"] = wasmExports2["i"];
        Module2["_ZSTD_createCCtx"] = wasmExports2["j"];
        Module2["_ZSTD_freeCCtx"] = wasmExports2["k"];
        Module2["_ZSTD_compress_usingDict"] = wasmExports2["l"];
        Module2["_ZSTD_compress"] = wasmExports2["m"];
        Module2["_ZSTD_createDCtx"] = wasmExports2["n"];
        Module2["_ZSTD_freeDCtx"] = wasmExports2["o"];
        Module2["_ZSTD_getFrameContentSize"] = wasmExports2["p"];
        Module2["_ZSTD_decompress_usingDict"] = wasmExports2["q"];
        Module2["_ZSTD_decompress"] = wasmExports2["r"];
        Module2["_malloc"] = wasmExports2["s"];
        Module2["_free"] = wasmExports2["t"];
        __emscripten_timeout = wasmExports2["u"];
        wasmMemory = wasmExports2["f"];
        wasmExports2["__indirect_function_table"];
      }
      var wasmImports = {
        e: () => abort(""),
        d: () => {
          0;
        },
        a: (which, timeout_ms) => {
          if (timers.has(which)) {
            clearTimeout(timers.get(which));
            timers.delete(which);
          }
          if (!timeout_ms)
            return 0;
          var id = setTimeout(() => {
            timers.delete(which);
            callUserCallback(__emscripten_timeout, which, _emscripten_get_now());
          }, timeout_ms);
          timers.set(which, id);
          return 0;
        },
        b: (requestedSize) => {
          var oldSize = HEAPU8.length;
          requestedSize >>>= 0;
          var maxHeapSize = getHeapMax();
          if (requestedSize > maxHeapSize)
            return false;
          for (var cutDown = 1; cutDown <= 4; cutDown *= 2) {
            var overGrownHeapSize = oldSize * (1 + 0.2 / cutDown);
            overGrownHeapSize = Math.min(overGrownHeapSize, requestedSize + 100663296);
            var newSize = Math.min(maxHeapSize, alignMemory(Math.max(requestedSize, overGrownHeapSize), 65536));
            var replacement = growMemory(newSize);
            if (replacement)
              return true;
          }
          return false;
        },
        c: _proc_exit
      };
      var wasmExports;
      wasmExports = yield (function() {
        return __awaiter(this, void 0, void 0, function* () {
          var info = getWasmImports();
          wasmBinaryFile !== null && wasmBinaryFile !== void 0 ? wasmBinaryFile : wasmBinaryFile = findWasmBinary();
          var result = yield instantiateAsync(wasmBinary, wasmBinaryFile, info);
          result.module;
          return (function(instance) {
            wasmExports = instance.exports;
            assignWasmExports(wasmExports);
            updateMemoryViews();
            return wasmExports;
          })(result.instance);
        });
      })();
      yield (function() {
        return __awaiter(this, void 0, void 0, function* () {
          preRun();
          if (ABORT)
            return;
          initRuntime();
          postRun();
        });
      })();
      return Module2;
    });
  };
})();
var zstd_default = createZstdModule;

// ../dl/zw/package/dist/web/module.js
var Module;
var initialization;
var initialize = (loadBinary) => {
  initialization !== null && initialization !== void 0 ? initialization : initialization = loadBinary().then((wasmBinary) => zstd_default({ wasmBinary })).then((module) => {
    Module = module;
  }).catch((error) => {
    initialization = void 0;
    throw error;
  });
  return initialization;
};

// ../dl/zw/package/dist/web/errors/index.js
var isError = (code) => {
  const _isError = Module["_ZSTD_isError"];
  return _isError(code);
};

// ../dl/zw/package/dist/web/simple/decompress.js
var getFrameContentSize = (src, size) => {
  const getSize = Module["_ZSTD_getFrameContentSize"];
  return Number(getSize(src, size));
};
var decompress = (buf, opts = { defaultHeapSize: 1024 * 1024 }) => {
  var _a;
  const malloc = Module["_malloc"];
  const src = malloc(buf.byteLength);
  Module.HEAP8.set(buf, src);
  const contentSize = getFrameContentSize(src, buf.byteLength);
  const size = contentSize === -1 ? (_a = opts.defaultHeapSize) !== null && _a !== void 0 ? _a : 0 : contentSize;
  const free = Module["_free"];
  const heap = malloc(size);
  try {
    const _decompress = Module["_ZSTD_decompress"];
    const sizeOrError = _decompress(heap, size, src, buf.byteLength);
    if (isError(sizeOrError)) {
      throw new Error(`Failed to compress with code ${sizeOrError}`);
    }
    const data = new Uint8Array(Module.HEAPU8.buffer, heap, sizeOrError).slice();
    free(heap, size);
    free(src, buf.byteLength);
    return data;
  } catch (e) {
    free(heap, size);
    free(src, buf.byteLength);
    throw e;
  }
};

// ../dl/zw/package/dist/web/simple/compress.js
var compressBound = (size) => {
  const bound = Module["_ZSTD_compressBound"];
  return bound(size);
};
var compress = (buf, level) => {
  const bound = compressBound(buf.byteLength);
  const malloc = Module["_malloc"];
  const compressed = malloc(bound);
  const src = malloc(buf.byteLength);
  Module.HEAP8.set(buf, src);
  const free = Module["_free"];
  try {
    const _compress = Module["_ZSTD_compress"];
    const sizeOrError = _compress(compressed, bound, src, buf.byteLength, level !== null && level !== void 0 ? level : 3);
    if (isError(sizeOrError)) {
      throw new Error(`Failed to compress with code ${sizeOrError}`);
    }
    const data = new Uint8Array(Module.HEAPU8.buffer, compressed, sizeOrError).slice();
    free(compressed, bound);
    free(src, buf.byteLength);
    return data;
  } catch (e) {
    free(compressed, bound);
    free(src, buf.byteLength);
    throw e;
  }
};

// ../dl/zw/package/dist/web/simple/decompress_using_dict.js
var getFrameContentSize2 = (src, size) => {
  const getSize = Module["_ZSTD_getFrameContentSize"];
  return Number(getSize(src, size));
};
var createDCtx = () => {
  return Module["_ZSTD_createDCtx"]();
};
var freeDCtx = (dctx) => {
  return Module["_ZSTD_freeDCtx"](dctx);
};
var decompressUsingDict = (dctx, buf, dict, opts = { defaultHeapSize: 1024 * 1024 }) => {
  var _a;
  const malloc = Module["_malloc"];
  const src = malloc(buf.byteLength);
  Module.HEAP8.set(buf, src);
  const pdict = malloc(dict.byteLength);
  Module.HEAP8.set(dict, pdict);
  const contentSize = getFrameContentSize2(src, buf.byteLength);
  const size = contentSize === -1 ? (_a = opts.defaultHeapSize) !== null && _a !== void 0 ? _a : 0 : contentSize;
  const free = Module["_free"];
  const heap = malloc(size);
  try {
    const _decompress = Module["_ZSTD_decompress_usingDict"];
    const sizeOrError = _decompress(dctx, heap, size, src, buf.byteLength, pdict, dict.byteLength);
    if (isError(sizeOrError)) {
      throw new Error(`Failed to compress with code ${sizeOrError}`);
    }
    const data = new Uint8Array(Module.HEAPU8.buffer, heap, sizeOrError).slice();
    free(heap, size);
    free(src, buf.byteLength);
    free(pdict, dict.byteLength);
    return data;
  } catch (e) {
    free(heap, size);
    free(src, buf.byteLength);
    free(pdict, dict.byteLength);
    throw e;
  }
};

// ../dl/zw/package/dist/web/simple/compress_using_dict.js
var compressBound2 = (size) => {
  const bound = Module["_ZSTD_compressBound"];
  return bound(size);
};
var createCCtx = () => {
  return Module["_ZSTD_createCCtx"]();
};
var freeCCtx = (cctx) => {
  return Module["_ZSTD_freeCCtx"](cctx);
};
var compressUsingDict = (cctx, buf, dict, level) => {
  const bound = compressBound2(buf.byteLength);
  const malloc = Module["_malloc"];
  const compressed = malloc(bound);
  const src = malloc(buf.byteLength);
  Module.HEAP8.set(buf, src);
  const pdict = malloc(dict.byteLength);
  Module.HEAP8.set(dict, pdict);
  const free = Module["_free"];
  try {
    const _compress = Module["_ZSTD_compress_usingDict"];
    const sizeOrError = _compress(cctx, compressed, bound, src, buf.byteLength, pdict, dict.byteLength, level !== null && level !== void 0 ? level : 3);
    if (isError(sizeOrError)) {
      throw new Error(`Failed to compress with code ${sizeOrError}`);
    }
    const data = new Uint8Array(Module.HEAPU8.buffer, compressed, sizeOrError).slice();
    free(compressed, bound);
    free(src, buf.byteLength);
    free(pdict, dict.byteLength);
    return data;
  } catch (e) {
    free(compressed, bound);
    free(src, buf.byteLength);
    free(pdict, dict.byteLength);
    throw e;
  }
};

// ../dl/zw/package/dist/web/index.web.js
var __awaiter2 = function(thisArg, _arguments, P, generator) {
  function adopt(value) {
    return value instanceof P ? value : new P(function(resolve) {
      resolve(value);
    });
  }
  return new (P || (P = Promise))(function(resolve, reject) {
    function fulfilled(value) {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    }
    function rejected(value) {
      try {
        step(generator["throw"](value));
      } catch (e) {
        reject(e);
      }
    }
    function step(result) {
      result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected);
    }
    step((generator = generator.apply(thisArg, _arguments || [])).next());
  });
};
var init = (path) => initialize(() => __awaiter2(void 0, void 0, void 0, function* () {
  const url = new URL(`./zstd.wasm`, import.meta.url).href;
  const response = yield fetch(path !== null && path !== void 0 ? path : url, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error(`Failed to load zstd.wasm: ${response.status} ${response.statusText}`);
  }
  return response.arrayBuffer();
}));
export {
  compress,
  compressUsingDict,
  createCCtx,
  createDCtx,
  decompress,
  decompressUsingDict,
  freeCCtx,
  freeDCtx,
  init
};
