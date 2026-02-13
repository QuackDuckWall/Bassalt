// deno-lint-ignore-file no-explicit-any
// Bassalt → JavaScript Transpiler (Full Feature Set)
// Compiles all Bassalt features to JavaScript with runtime type checking
// and C#/Python-style error messages.

import type {
  ArrayLiteral, AssignmentExpr, BinaryExpr, CallExpr, CastExpr,
  CharLiteral, ClassDeclaration, ConditionalExpr, EnumDeclaration,
  Expr, ForEachStatement, ForStatement, FunctionDeclaration,
  Identifier, IfStatement, MemberExpr, NewExpr, NumericLiteral,
  ObjectLiteral, Program, Property, ReturnStatement, Stmt,
  StringLiteral, SwitchStatement, TryCatchStatement, UnaryExpr,
  VarDeclaration, WhileStatement,
} from "../Frontend/ast.ts";

// Option to embed SDL2 binary data for standalone builds
let _embedSDL2 = false;
let _sdl2Base64 = "";
let _sdl2Ext = "dll";

export function setEmbedSDL2(embed: boolean, sdlPath?: string, preEncodedBase64?: string, ext?: string) {
  _embedSDL2 = embed;
  if (ext) _sdl2Ext = ext;

  // Use pre-encoded data if provided (from sdl2_data.ts)
  if (embed && preEncodedBase64) {
    _sdl2Base64 = preEncodedBase64;
    return;
  }

  // Or read from file path
  if (embed && sdlPath) {
    try {
      const data = Deno.readFileSync(sdlPath);
      const chunks: string[] = [];
      const chunkSize = 32768;
      for (let i = 0; i < data.length; i += chunkSize) {
        const slice = data.subarray(i, Math.min(i + chunkSize, data.length));
        chunks.push(String.fromCharCode(...slice));
      }
      _sdl2Base64 = btoa(chunks.join(""));
    } catch {
      _embedSDL2 = false;
    }
  }
}

export function transpile(program: Program): string {
  const usings = new Set<string>();
  for (const stmt of program.body) {
    if (stmt.kind === "UsingStatement") {
      // deno-lint-ignore no-explicit-any
      usings.add((stmt as any).namespace);
    }
  }

  const out: string[] = [];
  out.push(PREAMBLE);

  if (usings.has("System")) out.push(STD_SYSTEM);
  if (usings.has("System.IO")) out.push(STD_SYSTEM_IO);
  if (usings.has("System.Collections")) out.push(STD_SYSTEM_COLLECTIONS);

  if (usings.has("System.Graphics")) {
    if (_embedSDL2 && _sdl2Base64) {
      // Emit embedded SDL2: extract DLL from base64 at runtime
      out.push(`\n// ---- Embedded SDL2 (no external DLL needed) ----`);
      out.push(`const __sdl2Data = "${_sdl2Base64}";`);
      out.push(`const __sdl2Bytes = Uint8Array.from(atob(__sdl2Data), c => c.charCodeAt(0));`);
      out.push(`const __sdl2TmpDir = Deno.makeTempDirSync();`);
      const libName = _sdl2Ext === "dylib" ? "libSDL2.dylib" : _sdl2Ext === "so" ? "libSDL2.so" : "SDL2.dll";
      out.push(`const __sdl2TmpPath = __sdl2TmpDir + "/${libName}";`);
      out.push(`Deno.writeFileSync(__sdl2TmpPath, __sdl2Bytes);`);
      // Replace the SDL path finder with the temp path
      const graphicsWithEmbedPath = STD_SYSTEM_GRAPHICS.replace(
        /const __sdlPath = \(\(\) => \{[\s\S]*?\}\)\(\);/,
        `const __sdlPath = __sdl2TmpPath;`
      );
      out.push(graphicsWithEmbedPath);
    } else {
      out.push(STD_SYSTEM_GRAPHICS);
    }
  }

  for (const stmt of program.body) out.push(emitStmt(stmt, 0));
  return out.join("\n");
}


// ======================== RUNTIME PREAMBLE ========================

const PREAMBLE = `"use strict";
// ---- Bassalt Runtime ----
class BassaltError extends Error {
  constructor(type, message, hint) {
    super(message);
    this.type = type;
    this.hint = hint || "";
  }
}
function __err(type, msg, hint) { throw new BassaltError(type, msg, hint); }
function __typeErr(varname, expected, got) {
  __err("TypeError",
    "Cannot assign a '" + got + "' value to '" + varname + "' (declared as '" + expected + "'). The types are incompatible.",
    "Check that the value matches the declared type.");
}
function __constErr(name) {
  __err("ConstError",
    "Cannot reassign '" + name + "' because it was declared as a constant.",
    "Use 'var' instead of 'const' if you need to reassign.");
}
function __boundsErr(type, idx, len) {
  __err("IndexError",
    type + " index " + idx + " is out of bounds. " + type + " has " + len + " element(s) (valid indices: 0 to " + (len - 1) + ").",
    "Make sure the index is between 0 and " + (len - 1) + ".");
}
function __undefErr(name) {
  __err("NameError",
    "'" + name + "' is not defined.",
    "Check for typos or make sure it's declared before use.");
}
function __divZero() {
  __err("ArithmeticError",
    "Division by zero. The divisor cannot be 0.",
    "Check that the divisor is not zero before dividing.");
}
function __abstractErr(name) {
  __err("TypeError",
    "Cannot instantiate abstract class '" + name + "'.",
    "Create a subclass that implements all abstract methods.");
}
function __methodErr(cls, method, argc) {
  __err("MethodError",
    "Method '" + method + "' with " + argc + " argument(s) not found on '" + cls + "'.",
    "Check the method name and number of arguments.");
}


// ---- Type checking helpers ----
function __checkType(val, type, name) {
  if (type === "var" || type === "void") return val;
  const t = typeof val;
  if (type === "int" && (t !== "number" || !Number.isInteger(val))) __typeErr(name, "int", t === "number" ? "float" : t);
  if ((type === "float" || type === "double") && t !== "number") __typeErr(name, type, t);
  if (type === "string" && t !== "string") __typeErr(name, "string", t);
  if (type === "char" && t !== "string") __typeErr(name, "char", t);
  if (type === "bool" && t !== "boolean") __typeErr(name, "bool", t);
  return val;
}
function __checkBounds(arr, idx, type) {
  if (idx < 0 || idx >= arr.length) __boundsErr(type || "Array", idx, arr.length);
  return idx;
}
function __safeDiv(a, b) { if (b === 0) __divZero(); return a / b; }

// ---- Built-in functions ----
const __print = (...args) => console.log(...args);
const __time = () => Date.now();
const __sleep = (ms) => { const s = Date.now(); while (Date.now() - s < ms); };
const __random = () => Math.random();
const __randomInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const __toInt = (v) => { const r = parseInt(String(v)); if (isNaN(r)) __err("CastError", "Cannot convert '" + v + "' to int.", "The value must be a valid integer string."); return r; };
const __toFloat = (v) => { const r = parseFloat(String(v)); if (isNaN(r)) __err("CastError", "Cannot convert '" + v + "' to float.", "The value must be a valid number string."); return r; };
const __toString = (v) => String(v);
const __input = (p) => { if (typeof Deno !== "undefined" && Deno.stdin.isTerminal()) { return prompt(p) ?? ""; } const b = new Uint8Array(1); let l = ""; if (p) Deno.stdout.writeSync(new TextEncoder().encode(p)); while (true) { const n = Deno.stdin.readSync(b); if (!n) break; const c = String.fromCharCode(b[0]); if (c === "\\n") break; if (c !== "\\r") l += c; } return l; };

// ---- String polyfills ----
String.prototype.toUpper = function() { return this.toUpperCase(); };
String.prototype.toLower = function() { return this.toLowerCase(); };
String.prototype.contains = function(s) { return this.includes(s); };

// ---- Array polyfills ----
Array.prototype.contains = function(v) { return this.includes(v); };
Array.prototype.removeAt = function(i) { return this.splice(i, 1)[0]; };

// ---- List class ----
class __List {
  constructor() { this.elements = []; }
  get Count() { return this.elements.length; }
  Add(v) { this.elements.push(v); }
  Remove(v) { const i = this.elements.indexOf(v); if (i >= 0) { this.elements.splice(i, 1); return true; } return false; }
  RemoveAt(i) { this.elements.splice(i, 1); }
  Contains(v) { return this.elements.includes(v); }
  IndexOf(v) { return this.elements.indexOf(v); }
  Clear() { this.elements.length = 0; }
  Sort() { this.elements.sort((a, b) => a < b ? -1 : a > b ? 1 : 0); }
  Reverse() { this.elements.reverse(); }
  ToArray() { return [...this.elements]; }
  AddRange(a) { if (a instanceof __List) this.elements.push(...a.elements); else if (Array.isArray(a)) this.elements.push(...a); }
  toString() { return "List[" + this.elements.join(", ") + "]"; }
}

// ---- Thread simulation ----
const __Thread = {
  Run(fn) {
    const t = { name: "Thread-" + Date.now(), task: fn, result: null, started: true, completed: false,
      get IsAlive() { return this.started && !this.completed; },
      get IsCompleted() { return this.completed; },
      get Name() { return this.name; },
      Join() { if (!this.completed) { this.result = this.task(); this.completed = true; } return this.result; },
      Start() {}, toString() { return "Thread(" + this.name + ", completed=" + this.completed + ")"; }
    }; return t;
  },
  Sleep(ms) { const s = Date.now(); while (Date.now() - s < ms); }
};

// ---- Coroutine support ----
class __Coroutine {
  constructor(genFn, ...args) {
    this._gen = genFn(...args);
    this._done = false;
    this._value = undefined;
  }
  resume(sendVal) {
    if (this._done) return { value: undefined, done: true };
    const result = this._gen.next(sendVal);
    this._done = result.done;
    this._value = result.value;
    return result;
  }
  get value() { return this._value; }
  get done() { return this._done; }
  get IsDone() { return this._done; }
  get Value() { return this._value; }
  Resume(val) { return this.resume(val); }
  toString() { return "Coroutine(done=" + this._done + ")"; }
}
function __createCoroutine(fn, ...args) { return new __Coroutine(fn, ...args); }

// ---- Co-coroutines (bidirectional communication) ----
class __CoCoroutine {
  constructor(genFn) { this._gen = genFn(this); this._done = false; this._value = undefined; this._partner = null; }
  link(other) { this._partner = other; other._partner = this; }
  send(val) {
    if (this._done) return undefined;
    const r = this._gen.next(val);
    this._done = r.done; this._value = r.value;
    return r.value;
  }
  get IsDone() { return this._done; }
  get Value() { return this._value; }
  Resume(val) { return this.send(val); }
  toString() { return "CoCoroutine(done=" + this._done + ")"; }
}
function __createCoCoroutine(fn) { return new __CoCoroutine(fn); }
function __linkCoroutines(a, b) { a.link(b); }

// ---- FFI system (call any native C library) ----
const __ffiLibs = {};
function __ffi(lib, func, args) {
  if (!__ffiLibs[lib]) {
    const paths = ["./" + lib, lib];
    let p = null;
    for (const path of paths) { try { Deno.statSync(path); p = path; break; } catch {} }
    if (!p) throw new BassaltError("FFIError", "Library '" + lib + "' not found.", "Place the DLL/SO in your project directory.");
    __ffiLibs[lib] = { path: p, symbols: {} };
  }
  // Note: FFI functions need to be pre-declared. Use FFI.Load() for typed bindings.
  throw new BassaltError("FFIError", "Use FFI.Load() for typed function bindings.", "See documentation for FFI usage.");
}
const FFI = {
  Load(path, symbols) {
    const lib = Deno.dlopen(path, symbols);
    return lib.symbols;
  }
};

// ---- Real threading via Workers ----
const __Worker = {
  Spawn(fn) {
    const code = "(" + fn.toString() + ")()";
    const blob = new Blob([code], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url, { type: "module" });
    return {
      _worker: worker,
      OnMessage(callback) { worker.onmessage = (e) => callback(e.data); },
      PostMessage(data) { worker.postMessage(data); },
      Terminate() { worker.terminate(); URL.revokeObjectURL(url); },
      toString() { return "Worker"; }
    };
  }
};
`;


// ======================== STANDARD LIBRARY NAMESPACES ========================

const STD_SYSTEM = `
// ---- using System ----
const Math = globalThis.Math;
Math.Clamp = (val, min, max) => Math.min(Math.max(val, min), max);
Math.Lerp = (a, b, t) => a + (b - a) * t;
Math.Sign = (x) => x > 0 ? 1 : x < 0 ? -1 : 0;

const Console = {
  Write(text) { if (typeof Deno !== "undefined") Deno.stdout.writeSync(new TextEncoder().encode(String(text))); },
  WriteLine(text) { console.log(text !== undefined ? text : ""); },
  ReadLine() { return __input(""); },
  Clear() { console.clear(); },
  ForegroundColor: "white",
  SetColor(color) { Console.ForegroundColor = color; },
};

const Environment = {
  get CurrentDirectory() { return typeof Deno !== "undefined" ? Deno.cwd() : "."; },
  get NewLine() { return "\\n"; },
  get OSVersion() { return typeof Deno !== "undefined" ? Deno.build.os : "unknown"; },
  Exit(code) { if (typeof Deno !== "undefined") Deno.exit(code || 0); },
  GetEnvironmentVariable(name) { return typeof Deno !== "undefined" ? Deno.env.get(name) : undefined; },
  get TickCount() { return Date.now(); },
};

const Convert = {
  ToInt(v) { return __toInt(v); },
  ToFloat(v) { return __toFloat(v); },
  ToString(v) { return String(v); },
  ToBool(v) { return !!v; },
  ToChar(v) { return String(v).charAt(0); },
};

const Stopwatch = {
  StartNew() {
    const sw = { _start: Date.now(), _elapsed: 0, _running: true,
      Stop() { if (this._running) { this._elapsed = Date.now() - this._start; this._running = false; } },
      get ElapsedMilliseconds() { return this._running ? Date.now() - this._start : this._elapsed; },
      Restart() { this._start = Date.now(); this._running = true; this._elapsed = 0; },
      toString() { return this.ElapsedMilliseconds + "ms"; }
    };
    return sw;
  }
};

const DateTime = {
  get Now() {
    const d = new Date();
    return { Year: d.getFullYear(), Month: d.getMonth() + 1, Day: d.getDate(),
      Hour: d.getHours(), Minute: d.getMinutes(), Second: d.getSeconds(),
      toString() { return d.toISOString(); }
    };
  },
  get Today() {
    const d = new Date();
    return { Year: d.getFullYear(), Month: d.getMonth() + 1, Day: d.getDate(), toString() { return d.toLocaleDateString(); } };
  }
};
`;

const STD_SYSTEM_IO = `
// ---- using System.IO ----
const File = {
  ReadAllText(path) { return Deno.readTextFileSync(path); },
  WriteAllText(path, content) { Deno.writeTextFileSync(path, content); },
  Exists(path) { try { Deno.statSync(path); return true; } catch { return false; } },
  Delete(path) { Deno.removeSync(path); },
  ReadAllLines(path) { return Deno.readTextFileSync(path).split("\\n"); },
  WriteAllLines(path, lines) { Deno.writeTextFileSync(path, lines.join("\\n")); },
  AppendAllText(path, content) { Deno.writeTextFileSync(path, (File.Exists(path) ? Deno.readTextFileSync(path) : "") + content); },
  Copy(src, dst) { Deno.copyFileSync(src, dst); },
};

const Directory = {
  Exists(path) { try { const s = Deno.statSync(path); return s.isDirectory; } catch { return false; } },
  CreateDirectory(path) { Deno.mkdirSync(path, { recursive: true }); },
  Delete(path) { Deno.removeSync(path, { recursive: true }); },
  GetFiles(path) { return [...Deno.readDirSync(path)].filter(e => e.isFile).map(e => e.name); },
  GetDirectories(path) { return [...Deno.readDirSync(path)].filter(e => e.isDirectory).map(e => e.name); },
};

const Path = {
  Combine(...parts) { return parts.join("/"); },
  GetFileName(p) { return p.split("/").pop() || p.split("\\\\").pop() || p; },
  GetExtension(p) { const i = p.lastIndexOf("."); return i >= 0 ? p.substring(i) : ""; },
  GetDirectoryName(p) { return p.replace(/[/\\\\][^/\\\\]*$/, ""); },
  GetFileNameWithoutExtension(p) { const f = Path.GetFileName(p); const i = f.lastIndexOf("."); return i >= 0 ? f.substring(0, i) : f; },
};
`;

const STD_SYSTEM_COLLECTIONS = `
// ---- using System.Collections ----
class Dictionary {
  constructor() { this._map = new Map(); }
  Add(key, value) { this._map.set(key, value); }
  Remove(key) { return this._map.delete(key); }
  ContainsKey(key) { return this._map.has(key); }
  ContainsValue(value) { for (const v of this._map.values()) if (v === value) return true; return false; }
  Get(key) { return this._map.get(key); }
  Set(key, value) { this._map.set(key, value); }
  get Count() { return this._map.size; }
  get Keys() { return [...this._map.keys()]; }
  get Values() { return [...this._map.values()]; }
  Clear() { this._map.clear(); }
  toString() { const entries = []; for (const [k, v] of this._map) entries.push(k + ": " + v); return "{" + entries.join(", ") + "}"; }
}

// Array functional extensions
Array.prototype.Map = function(fn) { return this.map(fn); };
Array.prototype.Filter = function(fn) { return this.filter(fn); };
Array.prototype.Find = function(fn) { return this.find(fn); };
Array.prototype.Reduce = function(fn, init) { return this.reduce(fn, init); };
Array.prototype.ForEach = function(fn) { this.forEach(fn); };
Array.prototype.Any = function(fn) { return fn ? this.some(fn) : this.length > 0; };
Array.prototype.All = function(fn) { return this.every(fn); };
Array.prototype.Count = function(fn) { return fn ? this.filter(fn).length : this.length; };
Array.prototype.Sum = function() { return this.reduce((a, b) => a + b, 0); };
Array.prototype.Average = function() { return this.length > 0 ? this.Sum() / this.length : 0; };
Array.prototype.Min = function() { return Math.min(...this); };
Array.prototype.Max = function() { return Math.max(...this); };
Array.prototype.Distinct = function() { return [...new Set(this)]; };
Array.prototype.Take = function(n) { return this.slice(0, n); };
Array.prototype.Skip = function(n) { return this.slice(n); };
Array.prototype.OrderBy = function(fn) { return [...this].sort((a, b) => { const va = fn ? fn(a) : a; const vb = fn ? fn(b) : b; return va < vb ? -1 : va > vb ? 1 : 0; }); };

// String extras
String.prototype.PadLeft = function(len, ch) { return this.padStart(len, ch || " "); };
String.prototype.PadRight = function(len, ch) { return this.padEnd(len, ch || " "); };
String.prototype.Repeat = function(n) { return this.repeat(n); };
String.prototype.ToCharArray = function() { return [...this]; };
String.prototype.IsNullOrEmpty = function() { return !this || this.length === 0; };
`;

const STD_SYSTEM_GRAPHICS = `
// ---- using System.Graphics (SDL2 via FFI) ----
const __sdlPath = (() => {
  const os = typeof Deno !== "undefined" ? Deno.build.os : "windows";
  const paths = os === "windows" ? ["SDL2.dll", "./SDL2.dll"]
    : os === "darwin" ? ["libSDL2.dylib", "/opt/homebrew/lib/libSDL2.dylib", "/usr/local/lib/libSDL2.dylib"]
    : ["libSDL2-2.0.so.0", "libSDL2.so", "/usr/lib/x86_64-linux-gnu/libSDL2-2.0.so.0"];
  for (const p of paths) { try { Deno.statSync(p); return p; } catch {} }
  // On Linux/macOS the system linker can find it by name even without full path
  if (os !== "windows") return paths[0];
  const hint = os === "darwin" ? "Run: brew install sdl2"
    : os === "linux" ? "Run: sudo apt install libsdl2-dev"
    : "Download SDL2.dll from github.com/libsdl-org/SDL/releases and place it in your project folder.";
  throw new BassaltError("RuntimeError", "SDL2 not found.", hint);
})();

const __sdl = Deno.dlopen(__sdlPath, {
  // Core
  SDL_Init:               { parameters: ["u32"], result: "i32" },
  SDL_InitSubSystem:      { parameters: ["u32"], result: "i32" },
  SDL_Quit:               { parameters: [], result: "void" },
  SDL_QuitSubSystem:      { parameters: ["u32"], result: "void" },
  SDL_GetError:           { parameters: [], result: "pointer" },
  SDL_GetVersion:         { parameters: ["pointer"], result: "void" },
  SDL_GetPlatform:        { parameters: [], result: "pointer" },
  SDL_GetCPUCount:        { parameters: [], result: "i32" },
  SDL_GetSystemRAM:       { parameters: [], result: "i32" },
  // Window
  SDL_CreateWindow:       { parameters: ["pointer", "i32", "i32", "i32", "i32", "u32"], result: "pointer" },
  SDL_DestroyWindow:      { parameters: ["pointer"], result: "void" },
  SDL_GetWindowSize:      { parameters: ["pointer", "pointer", "pointer"], result: "void" },
  SDL_SetWindowSize:      { parameters: ["pointer", "i32", "i32"], result: "void" },
  SDL_SetWindowTitle:     { parameters: ["pointer", "pointer"], result: "void" },
  SDL_SetWindowPosition:  { parameters: ["pointer", "i32", "i32"], result: "void" },
  SDL_SetWindowFullscreen:{ parameters: ["pointer", "u32"], result: "i32" },
  SDL_SetWindowBordered:  { parameters: ["pointer", "i32"], result: "void" },
  SDL_SetWindowResizable: { parameters: ["pointer", "i32"], result: "void" },
  SDL_MinimizeWindow:     { parameters: ["pointer"], result: "void" },
  SDL_MaximizeWindow:     { parameters: ["pointer"], result: "void" },
  SDL_RestoreWindow:      { parameters: ["pointer"], result: "void" },
  SDL_ShowWindow:         { parameters: ["pointer"], result: "void" },
  SDL_HideWindow:         { parameters: ["pointer"], result: "void" },
  SDL_RaiseWindow:        { parameters: ["pointer"], result: "void" },
  SDL_GetWindowFlags:     { parameters: ["pointer"], result: "u32" },
  SDL_SetWindowIcon:      { parameters: ["pointer", "pointer"], result: "void" },
  SDL_SetWindowOpacity:   { parameters: ["pointer", "f32"], result: "i32" },
  // Renderer
  SDL_CreateRenderer:     { parameters: ["pointer", "i32", "u32"], result: "pointer" },
  SDL_DestroyRenderer:    { parameters: ["pointer"], result: "void" },
  SDL_SetRenderDrawColor: { parameters: ["pointer", "u8", "u8", "u8", "u8"], result: "i32" },
  SDL_GetRenderDrawColor: { parameters: ["pointer", "pointer", "pointer", "pointer", "pointer"], result: "i32" },
  SDL_RenderClear:        { parameters: ["pointer"], result: "i32" },
  SDL_RenderPresent:      { parameters: ["pointer"], result: "void" },
  SDL_RenderFillRect:     { parameters: ["pointer", "pointer"], result: "i32" },
  SDL_RenderDrawRect:     { parameters: ["pointer", "pointer"], result: "i32" },
  SDL_RenderDrawLine:     { parameters: ["pointer", "i32", "i32", "i32", "i32"], result: "i32" },
  SDL_RenderDrawPoint:    { parameters: ["pointer", "i32", "i32"], result: "i32" },
  SDL_RenderCopy:         { parameters: ["pointer", "pointer", "pointer", "pointer"], result: "i32" },
  SDL_RenderCopyEx:       { parameters: ["pointer", "pointer", "pointer", "pointer", "f64", "pointer", "i32"], result: "i32" },
  SDL_SetRenderDrawBlendMode: { parameters: ["pointer", "i32"], result: "i32" },
  SDL_RenderSetLogicalSize:   { parameters: ["pointer", "i32", "i32"], result: "i32" },
  SDL_RenderSetViewport:  { parameters: ["pointer", "pointer"], result: "i32" },
  SDL_RenderSetClipRect:  { parameters: ["pointer", "pointer"], result: "i32" },
  SDL_RenderSetScale:     { parameters: ["pointer", "f32", "f32"], result: "i32" },
  SDL_SetRenderTarget:    { parameters: ["pointer", "pointer"], result: "i32" },
  // Textures
  SDL_CreateTexture:          { parameters: ["pointer", "u32", "i32", "i32", "i32"], result: "pointer" },
  SDL_CreateTextureFromSurface: { parameters: ["pointer", "pointer"], result: "pointer" },
  SDL_DestroyTexture:         { parameters: ["pointer"], result: "void" },
  SDL_SetTextureColorMod:     { parameters: ["pointer", "u8", "u8", "u8"], result: "i32" },
  SDL_SetTextureAlphaMod:     { parameters: ["pointer", "u8"], result: "i32" },
  SDL_SetTextureBlendMode:    { parameters: ["pointer", "i32"], result: "i32" },
  SDL_QueryTexture:           { parameters: ["pointer", "pointer", "pointer", "pointer", "pointer"], result: "i32" },
  SDL_LockTexture:            { parameters: ["pointer", "pointer", "pointer", "pointer"], result: "i32" },
  SDL_UnlockTexture:          { parameters: ["pointer"], result: "void" },
  // Surfaces / BMP
  SDL_LoadBMP_RW:         { parameters: ["pointer", "i32"], result: "pointer" },
  SDL_RWFromFile:         { parameters: ["pointer", "pointer"], result: "pointer" },
  SDL_FreeSurface:        { parameters: ["pointer"], result: "void" },
  SDL_ConvertSurfaceFormat: { parameters: ["pointer", "u32", "u32"], result: "pointer" },
  SDL_SetColorKey:        { parameters: ["pointer", "i32", "u32"], result: "i32" },
  SDL_MapRGB:             { parameters: ["pointer", "u8", "u8", "u8"], result: "u32" },
  // Events
  SDL_PollEvent:          { parameters: ["pointer"], result: "i32" },
  SDL_WaitEvent:          { parameters: ["pointer"], result: "i32" },
  SDL_PushEvent:          { parameters: ["pointer"], result: "i32" },
  // Input
  SDL_GetKeyboardState:   { parameters: ["pointer"], result: "pointer" },
  SDL_GetMouseState:      { parameters: ["pointer", "pointer"], result: "u32" },
  SDL_GetRelativeMouseState: { parameters: ["pointer", "pointer"], result: "u32" },
  SDL_SetRelativeMouseMode:  { parameters: ["i32"], result: "i32" },
  SDL_WarpMouseInWindow:  { parameters: ["pointer", "i32", "i32"], result: "void" },
  SDL_ShowCursor:         { parameters: ["i32"], result: "i32" },
  SDL_CaptureMouse:       { parameters: ["i32"], result: "i32" },
  // Joystick
  SDL_NumJoysticks:       { parameters: [], result: "i32" },
  SDL_JoystickOpen:       { parameters: ["i32"], result: "pointer" },
  SDL_JoystickClose:      { parameters: ["pointer"], result: "void" },
  SDL_JoystickGetAxis:    { parameters: ["pointer", "i32"], result: "i16" },
  SDL_JoystickGetButton:  { parameters: ["pointer", "i32"], result: "u8" },
  SDL_JoystickGetHat:     { parameters: ["pointer", "i32"], result: "u8" },
  SDL_JoystickNumAxes:    { parameters: ["pointer"], result: "i32" },
  SDL_JoystickNumButtons: { parameters: ["pointer"], result: "i32" },
  SDL_JoystickName:       { parameters: ["pointer"], result: "pointer" },
  // Gamepad
  SDL_IsGameController:       { parameters: ["i32"], result: "i32" },
  SDL_GameControllerOpen:     { parameters: ["i32"], result: "pointer" },
  SDL_GameControllerClose:    { parameters: ["pointer"], result: "void" },
  SDL_GameControllerGetAxis:  { parameters: ["pointer", "i32"], result: "i16" },
  SDL_GameControllerGetButton:{ parameters: ["pointer", "i32"], result: "u8" },
  // Timer
  SDL_Delay:              { parameters: ["u32"], result: "void" },
  SDL_GetTicks:           { parameters: [], result: "u32" },
  SDL_GetPerformanceCounter:  { parameters: [], result: "u64" },
  SDL_GetPerformanceFrequency:{ parameters: [], result: "u64" },
  // Clipboard
  SDL_GetClipboardText:   { parameters: [], result: "pointer" },
  SDL_SetClipboardText:   { parameters: ["pointer"], result: "i32" },
  SDL_HasClipboardText:   { parameters: [], result: "i32" },
  // Audio
  SDL_OpenAudioDevice:    { parameters: ["pointer", "i32", "pointer", "pointer", "i32"], result: "u32" },
  SDL_CloseAudioDevice:   { parameters: ["u32"], result: "void" },
  SDL_PauseAudioDevice:   { parameters: ["u32", "i32"], result: "void" },
  SDL_QueueAudio:         { parameters: ["u32", "pointer", "u32"], result: "i32" },
  SDL_ClearQueuedAudio:   { parameters: ["u32"], result: "void" },
  SDL_GetQueuedAudioSize: { parameters: ["u32"], result: "u32" },
  // Misc
  SDL_GetBasePath:        { parameters: [], result: "pointer" },
  SDL_GetPrefPath:        { parameters: ["pointer", "pointer"], result: "pointer" },
});

// SDL constants
const SDL_INIT_VIDEO = 0x00000020;
const SDL_INIT_AUDIO = 0x00000010;
const SDL_INIT_JOYSTICK = 0x00000200;
const SDL_INIT_GAMECONTROLLER = 0x00002000;
const SDL_INIT_EVERYTHING = 0x0000FFFF;
const SDL_WINDOWPOS_CENTERED = 0x2FFF0000;
const SDL_WINDOWPOS_UNDEFINED = 0x1FFF0000;
const SDL_WINDOW_SHOWN = 0x00000004;
const SDL_WINDOW_HIDDEN = 0x00000008;
const SDL_WINDOW_BORDERLESS = 0x00000010;
const SDL_WINDOW_RESIZABLE = 0x00000020;
const SDL_WINDOW_MINIMIZED = 0x00000040;
const SDL_WINDOW_MAXIMIZED = 0x00000080;
const SDL_WINDOW_FULLSCREEN = 0x00000001;
const SDL_WINDOW_FULLSCREEN_DESKTOP = 0x00001001;
const SDL_WINDOW_ALWAYS_ON_TOP = 0x00008000;
const SDL_RENDERER_ACCELERATED = 0x00000002;
const SDL_RENDERER_PRESENTVSYNC = 0x00000004;
const SDL_RENDERER_SOFTWARE = 0x00000001;
const SDL_BLENDMODE_NONE = 0;
const SDL_BLENDMODE_BLEND = 1;
const SDL_BLENDMODE_ADD = 2;
const SDL_BLENDMODE_MOD = 4;
const SDL_TEXTUREACCESS_STATIC = 0;
const SDL_TEXTUREACCESS_STREAMING = 1;
const SDL_TEXTUREACCESS_TARGET = 2;
const SDL_PIXELFORMAT_RGBA8888 = 0x16462004;
const SDL_PIXELFORMAT_ARGB8888 = 0x16362004;
const SDL_FLIP_NONE = 0;
const SDL_FLIP_HORIZONTAL = 1;
const SDL_FLIP_VERTICAL = 2;
const SDL_HAT_UP = 1;
const SDL_HAT_RIGHT = 2;
const SDL_HAT_DOWN = 4;
const SDL_HAT_LEFT = 8;
const SDL_AUDIO_S16SYS = 0x8010;

// Event types
const SDL_QUIT_EVENT = 0x100;
const SDL_KEYDOWN = 0x300;
const SDL_KEYUP = 0x301;
const SDL_MOUSEMOTION = 0x400;
const SDL_MOUSEBUTTONDOWN = 0x401;
const SDL_MOUSEBUTTONUP = 0x402;

// Scancode constants (common keys)
const Key = {
  Up: 82, Down: 81, Left: 80, Right: 79,
  Space: 44, Enter: 40, Escape: 41, Tab: 43, Backspace: 42,
  A: 4, B: 5, C: 6, D: 7, E: 8, F: 9, G: 10, H: 11, I: 12, J: 13,
  K: 14, L: 15, M: 16, N: 17, O: 18, P: 19, Q: 20, R: 21, S: 22,
  T: 23, U: 24, V: 25, W: 26, X: 27, Y: 28, Z: 29,
  Num0: 39, Num1: 30, Num2: 31, Num3: 32, Num4: 33,
  Num5: 34, Num6: 35, Num7: 36, Num8: 37, Num9: 38,
  F1: 58, F2: 59, F3: 60, F4: 61, F5: 62, F6: 63,
  F7: 64, F8: 65, F9: 66, F10: 67, F11: 68, F12: 69,
  LShift: 225, RShift: 229, LCtrl: 224, RCtrl: 228,
};

// Color presets
const Color = {
  Black: [0, 0, 0, 255], White: [255, 255, 255, 255],
  Red: [255, 0, 0, 255], Green: [0, 255, 0, 255], Blue: [0, 0, 255, 255],
  Yellow: [255, 255, 0, 255], Cyan: [0, 255, 255, 255], Magenta: [255, 0, 255, 255],
  Orange: [255, 165, 0, 255], Purple: [128, 0, 128, 255],
  Gray: [128, 128, 128, 255], DarkGray: [64, 64, 64, 255], LightGray: [192, 192, 192, 255],
  RGB(r, g, b) { return [r, g, b, 255]; },
  RGBA(r, g, b, a) { return [r, g, b, a]; },
};

// Shared buffers
const __eventBuf = new Uint8Array(64);
const __eventPtr = Deno.UnsafePointer.of(__eventBuf);
const __rectBuf = new Int32Array(4);
const __rectPtr = Deno.UnsafePointer.of(new Uint8Array(__rectBuf.buffer));
const __intBuf1 = new Int32Array(1);
const __intBuf2 = new Int32Array(1);
const __intPtr1 = Deno.UnsafePointer.of(new Uint8Array(__intBuf1.buffer));
const __intPtr2 = Deno.UnsafePointer.of(new Uint8Array(__intBuf2.buffer));

// Initialize SDL
if (__sdl.symbols.SDL_Init(SDL_INIT_VIDEO) < 0) {
  throw new BassaltError("RuntimeError", "SDL2 failed to initialize.", "Make sure SDL2.dll is in your project directory.");
}

// Event state
let __lastEventType = 0;
let __lastKeyCode = 0;
let __mouseX = 0, __mouseY = 0;
let __mouseButtons = 0;

// ---- SDL wrapper object ----
const SDL = {
  PollEvent() {
    const r = __sdl.symbols.SDL_PollEvent(__eventPtr);
    if (r) {
      const view = new DataView(__eventBuf.buffer);
      __lastEventType = view.getUint32(0, true);
      if (__lastEventType === SDL_KEYDOWN || __lastEventType === SDL_KEYUP) {
        __lastKeyCode = view.getUint32(16, true); // scancode at offset 16
      }
    }
    return r !== 0;
  },
  get EventType() { return __lastEventType; },
  get KeyCode() { return __lastKeyCode; },
  get QUIT() { return SDL_QUIT_EVENT; },
  get KEYDOWN() { return SDL_KEYDOWN; },
  get KEYUP() { return SDL_KEYUP; },
  get MOUSEMOTION() { return SDL_MOUSEMOTION; },
  get MOUSEBUTTONDOWN() { return SDL_MOUSEBUTTONDOWN; },
  get MOUSEBUTTONUP() { return SDL_MOUSEBUTTONUP; },
  Delay(ms) { __sdl.symbols.SDL_Delay(ms); },
  GetTicks() { return __sdl.symbols.SDL_GetTicks(); },
  IsKeyDown(scancode) {
    const statePtr = __sdl.symbols.SDL_GetKeyboardState(null);
    if (!statePtr) return false;
    const view = new Deno.UnsafePointerView(statePtr);
    return view.getUint8(scancode) !== 0;
  },
  get MouseX() { __sdl.symbols.SDL_GetMouseState(__intPtr1, __intPtr2); return __intBuf1[0]; },
  get MouseY() { __sdl.symbols.SDL_GetMouseState(__intPtr1, __intPtr2); return __intBuf2[0]; },
  get MouseLeft() { return (__sdl.symbols.SDL_GetMouseState(null, null) & 1) !== 0; },
  get MouseRight() { return (__sdl.symbols.SDL_GetMouseState(null, null) & 4) !== 0; },
  Quit() { __sdl.symbols.SDL_Quit(); },
};

// ---- Texture support ----
class Texture {
  constructor(renderer, width, height) {
    this._renderer = renderer;
    this._width = width;
    this._height = height;
    this._pixels = new Uint8Array(width * height * 4); // RGBA
  }
  SetPixel(x, y, r, g, b, a) {
    if (x < 0 || x >= this._width || y < 0 || y >= this._height) return;
    const i = (y * this._width + x) * 4;
    if (Array.isArray(r)) { this._pixels[i] = r[0]; this._pixels[i+1] = r[1]; this._pixels[i+2] = r[2]; this._pixels[i+3] = r[3] || 255; }
    else { this._pixels[i] = r; this._pixels[i+1] = g||0; this._pixels[i+2] = b||0; this._pixels[i+3] = a||255; }
  }
  GetPixel(x, y) { const i = (y * this._width + x) * 4; return [this._pixels[i], this._pixels[i+1], this._pixels[i+2], this._pixels[i+3]]; }
  Clear(r, g, b, a) {
    for (let i = 0; i < this._pixels.length; i += 4) {
      this._pixels[i] = r||0; this._pixels[i+1] = g||0; this._pixels[i+2] = b||0; this._pixels[i+3] = a||255;
    }
  }
  get Width() { return this._width; }
  get Height() { return this._height; }
}

// ---- Simple audio (beep via system) ----
const Audio = {
  Beep() { if (typeof Deno !== "undefined") { try { new Deno.Command("cmd", { args: ["/c", "echo \\x07"] }).outputSync(); } catch {} } },
};

// ---- Sprite helper ----
class Sprite {
  constructor(x, y, w, h, color) {
    this.x = x; this.y = y; this.width = w; this.height = h;
    this.color = color || Color.White;
    this.velocityX = 0; this.velocityY = 0;
    this.visible = true;
  }
  Update(dt) { this.x += this.velocityX * dt; this.y += this.velocityY * dt; }
  Draw(renderer) {
    if (!this.visible) return;
    renderer.SetColor(this.color);
    renderer.FillRect(~~this.x, ~~this.y, this.width, this.height);
  }
  CollidesWith(other) {
    return this.x < other.x + other.width && this.x + this.width > other.x &&
           this.y < other.y + other.height && this.y + this.height > other.y;
  }
  get CenterX() { return this.x + this.width / 2; }
  get CenterY() { return this.y + this.height / 2; }
  toString() { return "Sprite(" + ~~this.x + "," + ~~this.y + "," + this.width + "x" + this.height + ")"; }
}

// ---- Window class ----
class Window {
  constructor(title, width, height, flags) {
    this._title = title;
    this._width = width;
    this._height = height;
    const titleBuf = new TextEncoder().encode(title + "\\0");
    const titlePtr = Deno.UnsafePointer.of(titleBuf);
    this._ptr = __sdl.symbols.SDL_CreateWindow(
      titlePtr, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED,
      width, height, flags || SDL_WINDOW_SHOWN
    );
    if (!this._ptr) throw new BassaltError("RuntimeError", "Failed to create window.", "Check SDL2 installation.");
  }
  get Width() { __sdl.symbols.SDL_GetWindowSize(this._ptr, __intPtr1, __intPtr2); return __intBuf1[0]; }
  get Height() { __sdl.symbols.SDL_GetWindowSize(this._ptr, __intPtr1, __intPtr2); return __intBuf2[0]; }
  get Title() { return this._title; }
  SetTitle(t) { const b = new TextEncoder().encode(t+"\\0"); __sdl.symbols.SDL_SetWindowTitle(this._ptr, Deno.UnsafePointer.of(b)); this._title = t; }
  SetSize(w, h) { __sdl.symbols.SDL_SetWindowSize(this._ptr, w, h); }
  SetPosition(x, y) { __sdl.symbols.SDL_SetWindowPosition(this._ptr, x, y); }
  SetFullscreen(mode) { __sdl.symbols.SDL_SetWindowFullscreen(this._ptr, mode ? SDL_WINDOW_FULLSCREEN_DESKTOP : 0); }
  ToggleFullscreen() { const f = __sdl.symbols.SDL_GetWindowFlags(this._ptr); this.SetFullscreen(!(f & SDL_WINDOW_FULLSCREEN_DESKTOP)); }
  SetBorderless(b) { __sdl.symbols.SDL_SetWindowBordered(this._ptr, b ? 0 : 1); }
  SetResizable(r) { __sdl.symbols.SDL_SetWindowResizable(this._ptr, r ? 1 : 0); }
  SetOpacity(o) { __sdl.symbols.SDL_SetWindowOpacity(this._ptr, o); }
  Minimize() { __sdl.symbols.SDL_MinimizeWindow(this._ptr); }
  Maximize() { __sdl.symbols.SDL_MaximizeWindow(this._ptr); }
  Restore() { __sdl.symbols.SDL_RestoreWindow(this._ptr); }
  Show() { __sdl.symbols.SDL_ShowWindow(this._ptr); }
  Hide() { __sdl.symbols.SDL_HideWindow(this._ptr); }
  Focus() { __sdl.symbols.SDL_RaiseWindow(this._ptr); }
  CreateRenderer(flags) { return new Renderer(this, flags); }
  Close() { if (this._ptr) { __sdl.symbols.SDL_DestroyWindow(this._ptr); this._ptr = null; } }
}

// ---- Renderer class ----
class Renderer {
  constructor(window, flags) {
    this._ptr = __sdl.symbols.SDL_CreateRenderer(
      window._ptr, -1, flags || (SDL_RENDERER_ACCELERATED | SDL_RENDERER_PRESENTVSYNC)
    );
    if (!this._ptr) throw new BassaltError("RuntimeError", "Failed to create renderer.", "Check GPU drivers.");
  }
  SetColor(r, g, b, a) {
    if (Array.isArray(r)) { __sdl.symbols.SDL_SetRenderDrawColor(this._ptr, r[0], r[1], r[2], r[3] || 255); }
    else { __sdl.symbols.SDL_SetRenderDrawColor(this._ptr, r, g || 0, b || 0, a || 255); }
  }
  Clear(r, g, b) {
    if (r !== undefined) { if (Array.isArray(r)) this.SetColor(r); else this.SetColor(r, g || 0, b || 0, 255); }
    __sdl.symbols.SDL_RenderClear(this._ptr);
  }
  Present() { __sdl.symbols.SDL_RenderPresent(this._ptr); }
  FillRect(x, y, w, h) { __rectBuf[0] = x; __rectBuf[1] = y; __rectBuf[2] = w; __rectBuf[3] = h; __sdl.symbols.SDL_RenderFillRect(this._ptr, __rectPtr); }
  DrawRect(x, y, w, h) { __rectBuf[0] = x; __rectBuf[1] = y; __rectBuf[2] = w; __rectBuf[3] = h; __sdl.symbols.SDL_RenderDrawRect(this._ptr, __rectPtr); }
  DrawLine(x1, y1, x2, y2) { __sdl.symbols.SDL_RenderDrawLine(this._ptr, x1, y1, x2, y2); }
  DrawPoint(x, y) { __sdl.symbols.SDL_RenderDrawPoint(this._ptr, x, y); }
  // Draw circle (Bresenham algorithm — SDL2 doesn't have native circle)
  DrawCircle(cx, cy, r) {
    let x = r, y = 0, d = 1 - r;
    while (x >= y) {
      this.DrawPoint(cx+x,cy+y); this.DrawPoint(cx-x,cy+y); this.DrawPoint(cx+x,cy-y); this.DrawPoint(cx-x,cy-y);
      this.DrawPoint(cx+y,cy+x); this.DrawPoint(cx-y,cy+x); this.DrawPoint(cx+y,cy-x); this.DrawPoint(cx-y,cy-x);
      y++; if (d <= 0) { d += 2*y+1; } else { x--; d += 2*y-2*x+1; }
    }
  }
  FillCircle(cx, cy, r) {
    for (let y = -r; y <= r; y++) { const w = ~~Math.sqrt(r*r - y*y); this.DrawLine(cx-w, cy+y, cx+w, cy+y); }
  }
  // Texture rendering
  DrawTexture(tex, dx, dy, dw, dh) {
    if (dw === undefined) { dw = tex._w; dh = tex._h; }
    const src = null; // full texture
    __rectBuf[0] = ~~dx; __rectBuf[1] = ~~dy; __rectBuf[2] = ~~dw; __rectBuf[3] = ~~dh;
    __sdl.symbols.SDL_RenderCopy(this._ptr, tex._ptr, src, __rectPtr);
  }
  DrawTextureEx(tex, dx, dy, dw, dh, angle, flip) {
    __rectBuf[0] = ~~dx; __rectBuf[1] = ~~dy; __rectBuf[2] = ~~dw; __rectBuf[3] = ~~dh;
    __sdl.symbols.SDL_RenderCopyEx(this._ptr, tex._ptr, null, __rectPtr, angle || 0, null, flip || SDL_FLIP_NONE);
  }
  DrawTexturePart(tex, sx, sy, sw, sh, dx, dy, dw, dh) {
    const srcBuf = new Int32Array([~~sx, ~~sy, ~~sw, ~~sh]);
    const srcPtr = Deno.UnsafePointer.of(new Uint8Array(srcBuf.buffer));
    __rectBuf[0] = ~~dx; __rectBuf[1] = ~~dy; __rectBuf[2] = ~~dw; __rectBuf[3] = ~~dh;
    __sdl.symbols.SDL_RenderCopy(this._ptr, tex._ptr, srcPtr, __rectPtr);
  }
  SetBlendMode(mode) { __sdl.symbols.SDL_SetRenderDrawBlendMode(this._ptr, mode); }
  SetLogicalSize(w, h) { __sdl.symbols.SDL_RenderSetLogicalSize(this._ptr, w, h); }
  SetViewport(x, y, w, h) { __rectBuf[0]=x; __rectBuf[1]=y; __rectBuf[2]=w; __rectBuf[3]=h; __sdl.symbols.SDL_RenderSetViewport(this._ptr, __rectPtr); }
  ResetViewport() { __sdl.symbols.SDL_RenderSetViewport(this._ptr, null); }
  SetScale(sx, sy) { __sdl.symbols.SDL_RenderSetScale(this._ptr, sx, sy); }
  SetTarget(tex) { __sdl.symbols.SDL_SetRenderTarget(this._ptr, tex ? tex._ptr : null); }
  Destroy() { if (this._ptr) { __sdl.symbols.SDL_DestroyRenderer(this._ptr); this._ptr = null; } }
}

// ---- BMP Texture loading ----
class BMPTexture {
  constructor(renderer, path) {
    const pathBuf = new TextEncoder().encode(path + "\\0");
    const modeBuf = new TextEncoder().encode("rb\\0");
    const rw = __sdl.symbols.SDL_RWFromFile(Deno.UnsafePointer.of(pathBuf), Deno.UnsafePointer.of(modeBuf));
    if (!rw) throw new BassaltError("RuntimeError", "Cannot open file: " + path, "Check the file path.");
    const surface = __sdl.symbols.SDL_LoadBMP_RW(rw, 1);
    if (!surface) throw new BassaltError("RuntimeError", "Cannot load BMP: " + path, "Make sure the file is a valid BMP.");
    this._ptr = __sdl.symbols.SDL_CreateTextureFromSurface(renderer._ptr, surface);
    __sdl.symbols.SDL_FreeSurface(surface);
    if (!this._ptr) throw new BassaltError("RuntimeError", "Cannot create texture from: " + path, "GPU texture creation failed.");
    // Query size
    const wBuf = new Int32Array(1), hBuf = new Int32Array(1);
    __sdl.symbols.SDL_QueryTexture(this._ptr, null, null, Deno.UnsafePointer.of(new Uint8Array(wBuf.buffer)), Deno.UnsafePointer.of(new Uint8Array(hBuf.buffer)));
    this._w = wBuf[0]; this._h = hBuf[0];
  }
  get Width() { return this._w; }
  get Height() { return this._h; }
  SetAlpha(a) { __sdl.symbols.SDL_SetTextureAlphaMod(this._ptr, a); }
  SetColorMod(r, g, b) { __sdl.symbols.SDL_SetTextureColorMod(this._ptr, r, g, b); }
  SetBlendMode(mode) { __sdl.symbols.SDL_SetTextureBlendMode(this._ptr, mode); }
  Destroy() { if (this._ptr) { __sdl.symbols.SDL_DestroyTexture(this._ptr); this._ptr = null; } }
}

// ---- Gamepad ----
class Gamepad {
  constructor(index) {
    this._index = index || 0;
    this._ptr = null;
    if (__sdl.symbols.SDL_IsGameController(this._index)) {
      this._ptr = __sdl.symbols.SDL_GameControllerOpen(this._index);
    }
  }
  get IsConnected() { return this._ptr !== null; }
  GetAxis(axis) { return this._ptr ? __sdl.symbols.SDL_GameControllerGetAxis(this._ptr, axis) / 32767.0 : 0; }
  GetButton(btn) { return this._ptr ? __sdl.symbols.SDL_GameControllerGetButton(this._ptr, btn) !== 0 : false; }
  get LeftX() { return this.GetAxis(0); }
  get LeftY() { return this.GetAxis(1); }
  get RightX() { return this.GetAxis(2); }
  get RightY() { return this.GetAxis(3); }
  get LeftTrigger() { return this.GetAxis(4); }
  get RightTrigger() { return this.GetAxis(5); }
  get A() { return this.GetButton(0); }
  get B() { return this.GetButton(1); }
  get X() { return this.GetButton(2); }
  get Y() { return this.GetButton(3); }
  get Back() { return this.GetButton(4); }
  get Guide() { return this.GetButton(5); }
  get Start() { return this.GetButton(6); }
  get LeftStick() { return this.GetButton(7); }
  get RightStick() { return this.GetButton(8); }
  get LeftBumper() { return this.GetButton(9); }
  get RightBumper() { return this.GetButton(10); }
  get DPadUp() { return this.GetButton(11); }
  get DPadDown() { return this.GetButton(12); }
  get DPadLeft() { return this.GetButton(13); }
  get DPadRight() { return this.GetButton(14); }
  Close() { if (this._ptr) { __sdl.symbols.SDL_GameControllerClose(this._ptr); this._ptr = null; } }
}

// ---- Audio (raw PCM tones) ----
class AudioDevice {
  constructor(freq, channels) {
    this._freq = freq || 44100;
    this._channels = channels || 1;
    // Create audio spec buffer (SDL_AudioSpec is 32 bytes)
    const specBuf = new ArrayBuffer(32);
    const specView = new DataView(specBuf);
    specView.setInt32(0, this._freq, true); // freq
    specView.setUint16(4, SDL_AUDIO_S16SYS, true); // format
    specView.setUint8(6, this._channels); // channels
    specView.setUint8(7, 0); // silence
    specView.setUint16(8, 4096, true); // samples
    const specPtr = Deno.UnsafePointer.of(new Uint8Array(specBuf));
    this._dev = __sdl.symbols.SDL_OpenAudioDevice(null, 0, specPtr, null, 0);
    if (this._dev > 0) __sdl.symbols.SDL_PauseAudioDevice(this._dev, 0);
  }
  PlayTone(freq, durationMs, volume) {
    if (this._dev <= 0) return;
    const v = (volume || 0.3) * 32767;
    const samples = ~~(this._freq * durationMs / 1000);
    const buf = new Int16Array(samples);
    for (let i = 0; i < samples; i++) {
      buf[i] = ~~(Math.sin(2 * Math.PI * freq * i / this._freq) * v);
    }
    const ptr = Deno.UnsafePointer.of(new Uint8Array(buf.buffer));
    __sdl.symbols.SDL_QueueAudio(this._dev, ptr, buf.byteLength);
  }
  PlaySquareWave(freq, durationMs, volume) {
    if (this._dev <= 0) return;
    const v = (volume || 0.3) * 32767;
    const samples = ~~(this._freq * durationMs / 1000);
    const period = ~~(this._freq / freq);
    const buf = new Int16Array(samples);
    for (let i = 0; i < samples; i++) { buf[i] = (i % period < period/2) ? ~~v : ~~(-v); }
    __sdl.symbols.SDL_QueueAudio(this._dev, Deno.UnsafePointer.of(new Uint8Array(buf.buffer)), buf.byteLength);
  }
  Clear() { if (this._dev > 0) __sdl.symbols.SDL_ClearQueuedAudio(this._dev); }
  Close() { if (this._dev > 0) { __sdl.symbols.SDL_CloseAudioDevice(this._dev); this._dev = 0; } }
}

// ---- Clipboard ----
const Clipboard = {
  GetText() { const p = __sdl.symbols.SDL_GetClipboardText(); return p ? new Deno.UnsafePointerView(p).getCString() : ""; },
  SetText(text) { const b = new TextEncoder().encode(text + "\\0"); __sdl.symbols.SDL_SetClipboardText(Deno.UnsafePointer.of(b)); },
  HasText() { return __sdl.symbols.SDL_HasClipboardText() !== 0; },
};

// ---- System info ----
const SystemInfo = {
  get CPUCount() { return __sdl.symbols.SDL_GetCPUCount(); },
  get RAM() { return __sdl.symbols.SDL_GetSystemRAM(); },
  get Platform() { const p = __sdl.symbols.SDL_GetPlatform(); return p ? new Deno.UnsafePointerView(p).getCString() : "unknown"; },
};
`;

// ======================== CODE GENERATION ========================

function ind(depth: number): string { return "  ".repeat(depth); }

function emitStmt(stmt: Stmt, d: number): string {
  switch (stmt.kind) {
    case "VarDeclaration": return emitVarDecl(stmt as VarDeclaration, d);
    case "FunctionDeclaration": return emitFnDecl(stmt as FunctionDeclaration, d);
    case "ReturnStatement": { const s = stmt as ReturnStatement; return ind(d) + (s.value ? `return ${emitExpr(s.value)};` : `return;`); }
    case "IfStatement": return emitIf(stmt as IfStatement, d);
    case "WhileStatement": { const s = stmt as WhileStatement; return ind(d) + `while (${emitExpr(s.condition)}) {\n${s.body.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}}`; }
    case "ForStatement": return emitFor(stmt as ForStatement, d);
    case "ForEachStatement": { const s = stmt as ForEachStatement; return ind(d) + `for (let ${s.varName} of ${emitExpr(s.iterable)}) {\n${s.body.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}}`; }
    case "SwitchStatement": return emitSwitch(stmt as SwitchStatement, d);
    case "TryCatchStatement": { const s = stmt as TryCatchStatement; return ind(d) + `try {\n${s.tryBody.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}} catch (__e) {\n${ind(d + 1)}let ${s.catchParam} = (__e instanceof BassaltError) ? __e.message : (__e instanceof Error) ? __e.message : String(__e);\n${s.catchBody.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}}`; }
    case "EnumDeclaration": { const s = stmt as EnumDeclaration; const m = s.members.map(m => `${m.name}: ${m.value ?? 0}`).join(", "); return ind(d) + `const ${s.name} = Object.freeze({${m}});`; }
    case "ClassDeclaration": return emitClass(stmt as ClassDeclaration, d);
    case "InterfaceDeclaration": return ind(d) + `/* interface ${(stmt as any).name} */`;
    case "ImportStatement": return ind(d) + `/* import handled at compile time */`;
    case "UsingStatement": return ind(d) + `/* using ${(stmt as any).namespace} */`;
    case "YieldStatement": { const y = stmt as any; return ind(d) + (y.value ? `yield ${emitExpr(y.value)};` : `yield;`); }
    case "AwaitExprStatement": { const a = stmt as any; return ind(d) + `await ${emitExpr(a.value)};`; }
    default: return ind(d) + emitExpr(stmt as Expr) + ";";
  }
}

function emitVarDecl(v: VarDeclaration, d: number): string {
  const kw = v.constant ? "const" : "let";
  const t = v.declaredType;
  const hasType = t && t !== "var" && !t.endsWith("[]") && !t.startsWith("List<");
  if (v.value) {
    if (hasType && !v.constant) {
      return ind(d) + `${kw} ${v.identifier} = __checkType(${emitExpr(v.value)}, "${t}", "${v.identifier}");`;
    }
    return ind(d) + `${kw} ${v.identifier} = ${emitExpr(v.value)};`;
  }
  return ind(d) + `${kw} ${v.identifier};`;
}

function emitFnDecl(f: FunctionDeclaration, d: number): string {
  const params = f.parameters.map(p => p.name).join(", ");
  const star = f.isCoroutine ? "*" : "";
  return ind(d) + `function${star} ${f.name}(${params}) {\n${f.body.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}}`;
}

function emitIf(s: IfStatement, d: number): string {
  let out = ind(d) + `if (${emitExpr(s.condition)}) {\n${s.consequent.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}}`;
  if (s.alternate) {
    if (Array.isArray(s.alternate)) {
      out += ` else {\n${s.alternate.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}}`;
    } else {
      out += ` else ${emitIf(s.alternate, d)}`;
    }
  }
  return out;
}

function emitFor(s: ForStatement, d: number): string {
  const init = emitStmt(s.init, 0).trim().replace(/;$/, "");
  return ind(d) + `for (${init}; ${emitExpr(s.condition)}; ${emitExpr(s.update)}) {\n${s.body.map(b => emitStmt(b, d + 1)).join("\n")}\n${ind(d)}}`;
}

function emitSwitch(s: SwitchStatement, d: number): string {
  let out = ind(d) + `switch (${emitExpr(s.discriminant)}) {\n`;
  for (const c of s.cases) {
    if (c.test) out += ind(d + 1) + `case ${emitExpr(c.test)}: {\n${c.body.map(b => emitStmt(b, d + 2)).join("\n")}\n${ind(d + 2)}break;\n${ind(d + 1)}}\n`;
    else out += ind(d + 1) + `default: {\n${c.body.map(b => emitStmt(b, d + 2)).join("\n")}\n${ind(d + 2)}break;\n${ind(d + 1)}}\n`;
  }
  return out + ind(d) + `}`;
}

function emitClass(cls: ClassDeclaration, d: number): string {
  const lines: string[] = [];
  const ext = cls.parentClass ? ` extends ${cls.parentClass}` : "";
  const abs = cls.isAbstract ? `\n${ind(d + 1)}static __abstract = true;` : "";
  lines.push(ind(d) + `class ${cls.name}${ext} {${abs}`);

  // Static fields
  for (const f of cls.fields) {
    if (f.isStatic) lines.push(ind(d + 1) + `static ${f.name} = ${f.defaultValue ? emitExpr(f.defaultValue) : "undefined"};`);
  }

  // Auto-properties
  for (const p of cls.properties) {
    if (p.isAuto) {
      lines.push(ind(d + 1) + `get ${p.name}() { return this.__prop_${p.name}; }`);
      if (p.setter) lines.push(ind(d + 1) + `set ${p.name}(value) { this.__prop_${p.name} = value; }`);
    } else {
      if (p.getter && p.getter.length > 0) lines.push(ind(d + 1) + `get ${p.name}() {\n${p.getter.map(s => emitStmt(s, d + 2)).join("\n")}\n${ind(d + 1)}}`);
      if (p.setter && p.setter.length > 0) lines.push(ind(d + 1) + `set ${p.name}(value) {\n${p.setter.map(s => emitStmt(s, d + 2)).join("\n")}\n${ind(d + 1)}}`);
    }
  }

  // Constructor(s)
  const fieldInits = cls.fields.filter(f => !f.isStatic).map(f => ind(d + 2) + `this.${f.name} = ${f.defaultValue ? emitExpr(f.defaultValue) : "undefined"};`);
  const propInits = cls.properties.filter(p => p.isAuto).map(p => ind(d + 2) + `this.__prop_${p.name} = undefined;`);
  const allInits = [...fieldInits, ...propInits];

  if (cls.constructors.length === 1) {
    const ctor = cls.constructors[0];
    lines.push(ind(d + 1) + `constructor(${ctor.params.map(p => p.name).join(", ")}) {`);
    if (cls.parentClass) {
      // Derived: body first (has super()), then only init unset fields
      for (const s of ctor.body) lines.push(emitStmt(s, d + 2));
      for (const f of cls.fields.filter(f => !f.isStatic)) {
        lines.push(ind(d + 2) + `if (this.${f.name} === undefined) this.${f.name} = ${f.defaultValue ? emitExpr(f.defaultValue) : "undefined"};`);
      }
    } else {
      // Base: field inits first, then body
      for (const i of allInits) lines.push(i);
      for (const s of ctor.body) lines.push(emitStmt(s, d + 2));
    }
    lines.push(ind(d + 1) + `}`);
  } else if (cls.constructors.length > 1) {
    const max = Math.max(...cls.constructors.map(c => c.params.length));
    lines.push(ind(d + 1) + `constructor(${Array.from({length: max}, (_, i) => `__a${i}`).join(", ")}) {`);
    if (cls.parentClass) {
      // Derived: each ctor body first, then shared field inits
      for (const ctor of cls.constructors) {
        lines.push(ind(d + 2) + `if (arguments.length === ${ctor.params.length}) {`);
        for (let i = 0; i < ctor.params.length; i++) lines.push(ind(d + 3) + `let ${ctor.params[i].name} = __a${i};`);
        for (const s of ctor.body) lines.push(emitStmt(s, d + 3));
        lines.push(ind(d + 2) + `}`);
      }
      for (const i of allInits) lines.push(i);
    } else {
      for (const i of allInits) lines.push(i);
      for (const ctor of cls.constructors) {
        lines.push(ind(d + 2) + `if (arguments.length === ${ctor.params.length}) {`);
        for (let i = 0; i < ctor.params.length; i++) lines.push(ind(d + 3) + `let ${ctor.params[i].name} = __a${i};`);
        for (const s of ctor.body) lines.push(emitStmt(s, d + 3));
        lines.push(ind(d + 2) + `}`);
      }
    }
    lines.push(ind(d + 1) + `}`);
  } else if (allInits.length > 0) {
    lines.push(ind(d + 1) + `constructor() {`);
    if (cls.parentClass) lines.push(ind(d + 2) + `super();`);
    for (const i of allInits) lines.push(i);
    lines.push(ind(d + 1) + `}`);
  }

  // Methods
  for (const m of cls.methods) {
    if (m.isAbstract) continue;
    const prefix = m.isStatic ? "static " : "";
    lines.push(ind(d + 1) + `${prefix}${m.name}(${m.params.map(p => p.name).join(", ")}) {`);
    for (const s of m.body) lines.push(emitStmt(s, d + 2));
    lines.push(ind(d + 1) + `}`);
  }

  lines.push(ind(d) + `}`);
  return lines.join("\n");
}

// ======================== EXPRESSIONS ========================

function emitExpr(expr: Expr): string {
  switch (expr.kind) {
    case "NumericLiteral": return String((expr as NumericLiteral).value);
    case "StringLiteral": return JSON.stringify((expr as StringLiteral).value);
    case "CharLiteral": return JSON.stringify((expr as CharLiteral).value);
    case "NullLiteral": return "null";
    case "Identifier": return mapIdent((expr as Identifier).symbol);
    case "ThisExpr": return "this";
    case "BaseExpr": return "super";
    case "BinaryExpr": {
      const b = expr as BinaryExpr;
      if (b.operator === "/") return `__safeDiv(${emitExpr(b.left)}, ${emitExpr(b.right)})`;
      return `(${emitExpr(b.left)} ${b.operator} ${emitExpr(b.right)})`;
    }
    case "UnaryExpr": { const u = expr as UnaryExpr; return `(${u.operator}${emitExpr(u.operand)})`; }
    case "AssignmentExpr": {
      const a = expr as AssignmentExpr;
      return `${emitExpr(a.assigne)} = ${emitExpr(a.value)}`;
    }
    case "ConditionalExpr": {
      const c = expr as ConditionalExpr;
      return `(${emitExpr(c.condition)} ? ${emitExpr(c.consequent)} : ${emitExpr(c.alternate)})`;
    }
    case "CallExpr": return emitCall(expr as CallExpr);
    case "MemberExpr": {
      const m = expr as MemberExpr;
      if (m.computed) return `${emitExpr(m.object)}[${emitExpr(m.property)}]`;
      return `${emitExpr(m.object)}.${(m.property as Identifier).symbol}`;
    }
    case "ArrayLiteral": return `[${(expr as ArrayLiteral).elements.map(emitExpr).join(", ")}]`;
    case "ObjectLiteral": {
      const o = expr as ObjectLiteral;
      const props = o.properties.map((p: Property) => p.value ? `${p.key}: ${emitExpr(p.value)}` : p.key).join(", ");
      return `({${props}})`;
    }
    case "NewExpr": {
      const n = expr as NewExpr;
      if (n.className === "List") return `new __List()`;
      const args = n.args.map(emitExpr).join(", ");
      return `new ${n.className}(${args})`;
    }
    case "CastExpr": {
      const c = expr as CastExpr;
      switch (c.targetType) {
        case "int": return `(~~(${emitExpr(c.operand)}))`;
        case "float": case "double": return `(+(${emitExpr(c.operand)}))`;
        case "string": return `String(${emitExpr(c.operand)})`;
        case "bool": return `(!!(${emitExpr(c.operand)}))`;
        default: return emitExpr(c.operand);
      }
    }
    case "LambdaExpr": {
      const l = expr as any;
      const params = l.params.join(", ");
      if (Array.isArray(l.body)) {
        // Block body
        const body = l.body.map((s: any) => emitStmt(s, 0)).join("\n");
        return `((${params}) => {\n${body}\n})`;
      }
      // Single expression body
      return `((${params}) => ${emitExpr(l.body)})`;
    }
    case "AwaitExpr": return `(await ${emitExpr((expr as any).value)})`;
    case "FFICallExpr": {
      const f = expr as any;
      return `__ffi("${f.library}", "${f.funcName}", [${f.args.map(emitExpr).join(", ")}])`;
    }
    default: return `undefined /* ${expr.kind} */`;
  }
}

function emitCall(c: CallExpr): string {
  const args = c.args.map(emitExpr).join(", ");
  if (c.caller.kind === "Identifier") {
    const name = (c.caller as Identifier).symbol;
    const builtins: Record<string, string> = {
      print: "__print", time: "__time", sleep: "__sleep", random: "__random",
      randomInt: "__randomInt", toInt: "__toInt", toFloat: "__toFloat",
      toString: "__toString", input: "__input",
    };
    if (builtins[name]) return `${builtins[name]}(${args})`;
  }
  if (c.caller.kind === "MemberExpr") {
    const m = c.caller as MemberExpr;
    if (m.object.kind === "Identifier" && (m.object as Identifier).symbol === "Thread") {
      return `__Thread.${(m.property as Identifier).symbol}(${args})`;
    }
    if (m.object.kind === "BaseExpr") {
      return `super.${(m.property as Identifier).symbol}(${args})`;
    }
  }
  if (c.caller.kind === "BaseExpr") return `super(${args})`;
  return `${emitExpr(c.caller)}(${args})`;
}

function mapIdent(name: string): string {
  if (name === "Thread") return "__Thread";
  return name;
}
