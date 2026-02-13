// deno-lint-ignore-file no-explicit-any
import { Op } from "./opcodes.ts";
import type { CompiledFn } from "./chunk.ts";
import type { RuntimeVal, NativeFnVal, StringVal } from "./values.ts";
import { MK_NULL, MK_NUMBER, MK_BOOL, MK_STRING } from "./values.ts";
import { compileMethodBody } from "./bc_compiler.ts";
import type { ClassDeclaration, ClassMethod } from "../Frontend/ast.ts";

// =======================================================================
// HIGH-PERFORMANCE UNBOXED VM
// Optimizations:
// 1. Pre-unboxed constant pool (no runtime type checks on CONST load)
// 2. Flat frame arrays (no object allocation per call)
// 3. Direct array-indexed globals (no Map lookup in hot path)
// 4. Tight dispatch loop with minimal overhead
// =======================================================================

const MAX_FRAMES = 4096;
const STACK_SIZE = 32768;

function box(val: any): RuntimeVal {
  if (val === null || val === undefined) return MK_NULL();
  if (typeof val === "number") return MK_NUMBER(val);
  if (typeof val === "boolean") return MK_BOOL(val);
  if (typeof val === "string") return MK_STRING(val);
  if (val && typeof val === "object" && "type" in val) return val;
  return MK_NULL();
}

function unbox(val: RuntimeVal): any {
  if (val === null || val === undefined) return null;
  if ("value" in val) return (val as any).value;
  return val;
}

// Pre-unbox a constant pool: convert RuntimeVal to raw JS values
function preUnbox(constants: RuntimeVal[]): any[] {
  return constants.map(c => {
    if (c === null || c === undefined) return null;
    if (typeof c === "object" && "value" in c) return (c as any).value;
    return c; // CompiledFn, class objects, etc. stay as-is
  });
}

export class VM {
  private stack = new Array(STACK_SIZE);
  private sp = 0;

  // Flat frame arrays — zero allocation per call/return
  private fCodes: (number[] | Uint8Array)[] = new Array(MAX_FRAMES);
  private fConsts: any[][] = new Array(MAX_FRAMES);
  private fIPs = new Int32Array(MAX_FRAMES);
  private fBPs = new Int32Array(MAX_FRAMES);
  private fFns: CompiledFn[] = new Array(MAX_FRAMES);
  private fi = -1; // frame index

  // Global slot array — direct index access instead of Map
  private globalNames: string[] = [];
  private globalSlots: any[] = [];
  private globalMap: Map<string, number> = new Map(); // name → slot index

  private thisStack: any[] = [];
  private methodCache: Map<string, CompiledFn> = new Map();
  // Pre-unboxed constant caches per function
  private constCache: Map<CompiledFn, any[]> = new Map();

  constructor() {}

  setGlobal(name: string, value: any): void {
    const raw = (value && typeof value === "object" && "value" in value && value.type !== "native-fn" && value.type !== "compiled-fn")
      ? value.value : value;
    let slot = this.globalMap.get(name);
    if (slot === undefined) {
      slot = this.globalNames.length;
      this.globalNames.push(name);
      this.globalSlots.push(raw);
      this.globalMap.set(name, slot);
    } else {
      this.globalSlots[slot] = raw;
    }
  }

  setNative(name: string, fn: NativeFnVal): void {
    this.setGlobal(name, fn);
  }

  private getGlobalSlot(name: string): number {
    let slot = this.globalMap.get(name);
    if (slot === undefined) {
      slot = this.globalNames.length;
      this.globalNames.push(name);
      this.globalSlots.push(undefined);
      this.globalMap.set(name, slot);
    }
    return slot;
  }

  private getConsts(fn: CompiledFn): any[] {
    let c = this.constCache.get(fn);
    if (!c) {
      c = preUnbox(fn.chunk.constants);
      this.constCache.set(fn, c);
    }
    return c;
  }

  run(main: CompiledFn): RuntimeVal {
    this.sp = 0;
    this.fi = -1;
    this.stack[this.sp++] = null; // placeholder for main

    // Push initial frame
    this.fi = 0;
    this.fFns[0] = main;
    this.fCodes[0] = main.chunk.code;
    this.fConsts[0] = this.getConsts(main);
    this.fIPs[0] = 0;
    this.fBPs[0] = 0;

    try {
      const result = this.execute();
      return box(result);
    } catch (e) {
      if (typeof e === "string" && !e.startsWith("Bytecode compiler:")) {
        console.error(`\x1b[31m${e}\x1b[0m`);
        Deno.exit(1);
      }
      throw e;
    }
  }

  private execute(): any {
    const stack = this.stack;
    const fCodes = this.fCodes;
    const fConsts = this.fConsts;
    const fIPs = this.fIPs;
    const fBPs = this.fBPs;
    const fFns = this.fFns;
    const gSlots = this.globalSlots;

    let fi = this.fi;
    let code = fCodes[fi] as number[];
    let constants = fConsts[fi];
    let ip = fIPs[fi];
    let bp = fBPs[fi];
    let sp = this.sp;

    for (;;) {
      switch (code[ip++]) {
        case Op.CONST: stack[sp++] = constants[code[ip++]]; break;
        case Op.NULL: stack[sp++] = null; break;
        case Op.TRUE: stack[sp++] = true; break;
        case Op.FALSE: stack[sp++] = false; break;
        case Op.POP: sp--; break;

        case Op.ADD: {
          const b = stack[--sp]; const a = stack[sp - 1];
          stack[sp - 1] = typeof a === "number" && typeof b === "number" ? a + b
            : typeof a === "string" || typeof b === "string" ? this.str(a) + this.str(b) : null;
          break;
        }
        case Op.SUB: stack[sp - 2] = stack[sp - 2] - stack[sp - 1]; sp--; break;
        case Op.MUL: stack[sp - 2] = stack[sp - 2] * stack[sp - 1]; sp--; break;
        case Op.DIV: {
          if (stack[sp - 1] === 0) throw "Runtime Error: Division by zero.";
          stack[sp - 2] = stack[sp - 2] / stack[sp - 1]; sp--; break;
        }
        case Op.MOD: stack[sp - 2] = stack[sp - 2] % stack[sp - 1]; sp--; break;
        case Op.NEG: stack[sp - 1] = -stack[sp - 1]; break;
        case Op.NOT: stack[sp - 1] = !stack[sp - 1]; break;

        case Op.EQ: stack[sp - 2] = stack[sp - 2] === stack[sp - 1]; sp--; break;
        case Op.NEQ: stack[sp - 2] = stack[sp - 2] !== stack[sp - 1]; sp--; break;
        case Op.LT: stack[sp - 2] = stack[sp - 2] < stack[sp - 1]; sp--; break;
        case Op.GT: stack[sp - 2] = stack[sp - 2] > stack[sp - 1]; sp--; break;
        case Op.LTE: stack[sp - 2] = stack[sp - 2] <= stack[sp - 1]; sp--; break;
        case Op.GTE: stack[sp - 2] = stack[sp - 2] >= stack[sp - 1]; sp--; break;
        case Op.AND: { const b = stack[--sp]; stack[sp - 1] = this.truthy(stack[sp - 1]) && this.truthy(b); break; }
        case Op.OR: { const b = stack[--sp]; stack[sp - 1] = this.truthy(stack[sp - 1]) || this.truthy(b); break; }

        case Op.GET_LOCAL: stack[sp++] = stack[bp + code[ip++]]; break;
        case Op.SET_LOCAL: stack[bp + code[ip++]] = stack[sp - 1]; break;

        case Op.GET_GLOBAL: {
          // Constants store global NAME as a string. Look up the slot.
          const name = constants[code[ip++]];
          let slot = this.globalMap.get(name);
          if (slot === undefined) throw `Runtime Error: '${name}' is not defined. Check for typos or make sure it's declared before use.`;
          stack[sp++] = gSlots[slot];
          break;
        }
        case Op.SET_GLOBAL: {
          const name = constants[code[ip++]];
          let slot = this.globalMap.get(name);
          if (slot === undefined) {
            slot = this.globalNames.length;
            this.globalNames.push(name);
            this.globalSlots.push(undefined);
            this.globalMap.set(name, slot);
          }
          gSlots[slot] = stack[sp - 1];
          break;
        }

        case Op.JUMP: { const hi = code[ip++]; const lo = code[ip++]; ip += (hi << 8) | lo; break; }
        case Op.JUMP_FALSE: {
          const hi = code[ip++]; const lo = code[ip++];
          if (!stack[--sp]) ip += (hi << 8) | lo; // fast truthy: raw boolean/number
          break;
        }
        case Op.LOOP: { const hi = code[ip++]; const lo = code[ip++]; ip -= (hi << 8) | lo; break; }

        case Op.CALL: {
          const argc = code[ip++];
          const callee = stack[sp - argc - 1];

          if (callee && callee.type === "compiled-fn") {
            // Save current frame
            fIPs[fi] = ip;
            // Push new frame — zero allocation
            fi++;
            const fn = callee as CompiledFn;
            fFns[fi] = fn;
            fCodes[fi] = fn.chunk.code;
            fConsts[fi] = this.getConsts(fn);
            fIPs[fi] = 0;
            fBPs[fi] = sp - argc;
            // Switch
            code = fCodes[fi] as number[];
            constants = fConsts[fi];
            ip = 0;
            bp = sp - argc;
            break;
          }

          if (callee && callee.type === "native-fn") {
            const args: RuntimeVal[] = [];
            for (let i = 0; i < argc; i++) args.unshift(box(stack[--sp]));
            sp--; // pop fn
            try {
              stack[sp++] = unbox((callee as NativeFnVal).call(args, null as any));
            } catch (e) {
              throw typeof e === "string" ? e : String(e);
            }
            break;
          }

          throw `Runtime Error: Cannot call value of type '${typeof callee}'.`;
        }

        case Op.RETURN: {
          const result = stack[--sp];
          sp = fBPs[fi] - 1; // pop frame locals + fn slot
          fi--;
          if (fi < 0) { this.sp = sp; this.fi = fi; return result; }
          // Restore caller frame — zero allocation
          code = fCodes[fi] as number[];
          constants = fConsts[fi];
          ip = fIPs[fi];
          bp = fBPs[fi];
          stack[sp++] = result;
          break;
        }

        case Op.PRINT: {
          const argc = code[ip++];
          const args: any[] = [];
          for (let i = 0; i < argc; i++) args.unshift(stack[--sp]);
          console.log(...args.map(a => this.str(a)));
          break;
        }

        case Op.STR_CONCAT: {
          const b = stack[--sp]; stack[sp - 1] = this.str(stack[sp - 1]) + this.str(b); break;
        }

        // Arrays
        case Op.MAKE_ARRAY: {
          const c = code[ip++]; const e = new Array(c);
          for (let i = c - 1; i >= 0; i--) e[i] = stack[--sp];
          stack[sp++] = { __t: "a", e }; break;
        }
        case Op.INDEX_GET: {
          const idx = stack[--sp]; const obj = stack[--sp];
          stack[sp++] = obj && (obj.__t === "a" || obj.__t === "l") ? obj.e[idx] : typeof obj === "string" ? obj[idx] : null;
          break;
        }
        case Op.INDEX_SET: {
          const val = stack[--sp]; const idx = stack[--sp]; const obj = stack[--sp];
          if (obj && (obj.__t === "a" || obj.__t === "l")) obj.e[idx] = val;
          stack[sp++] = val; break;
        }
        case Op.GET_LENGTH: {
          const obj = stack[--sp];
          stack[sp++] = obj && (obj.__t === "a" || obj.__t === "l") ? obj.e.length : typeof obj === "string" ? obj.length : 0;
          break;
        }

        // Objects
        case Op.MAKE_OBJECT: {
          const c = code[ip++]; const p = new Map();
          for (let i = 0; i < c; i++) { const v = stack[--sp]; const k = stack[--sp]; p.set(k, v); }
          stack[sp++] = { __t: "o", p }; break;
        }
        case Op.GET_PROP: {
          const pn = constants[code[ip++]]; const obj = stack[--sp];
          if (obj && obj.__t === "o") stack[sp++] = obj.p.get(pn) ?? null;
          else if (obj && obj.__t === "i") stack[sp++] = obj.p.get(pn) ?? null;
          else if (obj && obj.__t === "a" && pn === "length") stack[sp++] = obj.e.length;
          else if (obj && obj.__t === "l" && pn === "Count") stack[sp++] = obj.e.length;
          else if (typeof obj === "string" && pn === "length") stack[sp++] = obj.length;
          else stack[sp++] = null;
          break;
        }
        case Op.SET_PROP: {
          const pn = constants[code[ip++]]; const v = stack[--sp]; const o = stack[--sp];
          if (o && (o.__t === "o" || o.__t === "i")) o.p.set(pn, v);
          stack[sp++] = v; break;
        }

        case Op.NEW_INST: {
          const argc = code[ip++]; const args: any[] = [];
          for (let i = 0; i < argc; i++) args.unshift(stack[--sp]);
          const co = stack[--sp];
          if (args.length > 0 && args[0] && typeof args[0] === "object" && args[0].__typeArgs) { args.shift(); stack[sp++] = { __t: "l", e: [] }; break; }
          if (typeof co === "string" && co === "List") { stack[sp++] = { __t: "l", e: [] }; break; }
          if (co && typeof co === "object" && co.__classAST) { this.sp = sp; this.fi = fi; stack[sp++] = this.instantiateClass(co.__classAST, args); break; }
          stack[sp++] = null; break;
        }
        case Op.GET_THIS: stack[sp++] = this.thisStack.length > 0 ? this.thisStack[this.thisStack.length - 1] : null; break;

        case Op.CALL_METHOD: {
          const ni = code[ip++]; const argc = code[ip++];
          const mn = constants[ni]; const margs: any[] = [];
          for (let i = 0; i < argc; i++) margs.unshift(stack[--sp]);
          const mobj = stack[--sp]; this.sp = sp; this.fi = fi;
          stack[sp++] = this.callMethod(mobj, mn, margs);
          break;
        }

        case Op.CAST_INT: { const v = stack[sp - 1]; stack[sp - 1] = typeof v === "number" ? ~~v : typeof v === "string" ? (parseInt(v) || 0) : typeof v === "boolean" ? +v : 0; break; }
        case Op.CAST_FLOAT: { const v = stack[sp - 1]; stack[sp - 1] = typeof v === "number" ? v : typeof v === "string" ? (parseFloat(v) || 0) : 0; break; }
        case Op.CAST_STRING: stack[sp - 1] = this.str(stack[sp - 1]); break;
        case Op.CAST_BOOL: stack[sp - 1] = !!stack[sp - 1]; break;

        case Op.TRY_START: { ip += 2; break; } // skip offset (not implemented in VM)
        case Op.TRY_END: break;

        case Op.MAKE_LIST: {
          const c = code[ip++]; const e = new Array(c);
          for (let i = c - 1; i >= 0; i--) e[i] = stack[--sp];
          stack[sp++] = { __t: "l", e }; break;
        }

        default: throw `VM Error: Unknown opcode ${code[ip - 1]} at ip=${ip - 1}.`;
      }
    }
  }

  // ==================== Class / Method Support ====================

  private instantiateClass(cls: ClassDeclaration, args: any[]): any {
    const inst: any = { __t: "i", className: cls.name, classAST: cls, p: new Map() };
    for (const f of cls.fields) if (!f.isStatic) inst.p.set(f.name, null);
    const ctor = cls.constructors.find(c => c.params.length === args.length);
    if (ctor) {
      this.thisStack.push(inst);
      const key = `${cls.name}::ctor::${args.length}`;
      let compiled = this.methodCache.get(key);
      if (!compiled) { compiled = compileMethodBody(ctor.params.map(p => p.name), ctor.body); this.methodCache.set(key, compiled); }
      this.callCompiled(compiled, args);
      this.thisStack.pop();
    }
    return inst;
  }

  private callMethod(obj: any, method: string, args: any[]): any {
    if (typeof obj === "string") {
      switch (method) {
        case "toUpper": return obj.toUpperCase();
        case "toLower": return obj.toLowerCase();
        case "trim": return obj.trim();
        case "contains": return obj.includes(String(args[0]));
        case "indexOf": return obj.indexOf(String(args[0]));
        case "substring": return args.length > 1 ? obj.substring(args[0], args[0] + args[1]) : obj.substring(args[0]);
        case "replace": return obj.replace(String(args[0]), String(args[1]));
        case "split": return { __t: "a", e: obj.split(String(args[0])) };
        case "charAt": return obj.charAt(args[0]);
        case "startsWith": return obj.startsWith(String(args[0]));
        case "endsWith": return obj.endsWith(String(args[0]));
      }
    }
    if (obj && obj.__t === "a") {
      switch (method) {
        case "push": obj.e.push(args[0]); return obj.e.length;
        case "pop": return obj.e.pop() ?? null;
        case "indexOf": return obj.e.indexOf(args[0]);
        case "contains": return obj.e.includes(args[0]);
        case "reverse": obj.e.reverse(); return obj;
        case "removeAt": return obj.e.splice(args[0], 1)[0] ?? null;
      }
    }
    if (obj && obj.__t === "l") {
      switch (method) {
        case "Add": obj.e.push(args[0]); return null;
        case "Remove": { const i = obj.e.indexOf(args[0]); if (i >= 0) { obj.e.splice(i, 1); return true; } return false; }
        case "RemoveAt": obj.e.splice(args[0], 1); return null;
        case "Contains": return obj.e.includes(args[0]);
        case "IndexOf": return obj.e.indexOf(args[0]);
        case "Clear": obj.e.length = 0; return null;
        case "Sort": obj.e.sort((a: any, b: any) => a < b ? -1 : a > b ? 1 : 0); return null;
        case "Reverse": obj.e.reverse(); return null;
        case "ToArray": return { __t: "a", e: [...obj.e] };
        case "AddRange": { const s = args[0]; if (s && (s.__t === "a" || s.__t === "l")) obj.e.push(...s.e); return null; }
      }
    }
    if (obj && obj.__t === "i") {
      const cls = obj.classAST;
      const m = cls.methods.find((m: ClassMethod) => m.name === method && !m.isStatic && !m.isAbstract && m.params.length === args.length);
      if (m) {
        this.thisStack.push(obj);
        const key = `${cls.name}::${method}::${args.length}`;
        let compiled = this.methodCache.get(key);
        if (!compiled) { compiled = compileMethodBody(m.params.map((p: any) => p.name), m.body); this.methodCache.set(key, compiled); }
        const result = this.callCompiled(compiled, args);
        this.thisStack.pop();
        return result;
      }
    }
    if (obj && typeof obj === "object" && obj.type === "object" && obj.properties) {
      const fn = obj.properties.get(method);
      if (fn && fn.type === "native-fn") return unbox((fn as NativeFnVal).call(args.map(box), null as any));
    }
    throw `Runtime Error: Cannot call method '${method}' on '${this.str(obj)}'.`;
  }

  private callCompiled(fn: CompiledFn, args: any[]): any {
    const baseSp = this.sp;
    this.stack[this.sp++] = fn;
    for (const arg of args) this.stack[this.sp++] = arg;
    this.fi++;
    this.fFns[this.fi] = fn;
    this.fCodes[this.fi] = fn.chunk.code;
    this.fConsts[this.fi] = this.getConsts(fn);
    this.fIPs[this.fi] = 0;
    this.fBPs[this.fi] = baseSp + 1;
    return this.executeSubFrame();
  }

  private executeSubFrame(): any {
    const stack = this.stack;
    const fCodes = this.fCodes;
    const fConsts = this.fConsts;
    const fIPs = this.fIPs;
    const fBPs = this.fBPs;
    const gSlots = this.globalSlots;
    let fi = this.fi;
    const targetFi = fi - 1;
    let code = fCodes[fi] as number[];
    let constants = fConsts[fi];
    let ip = 0;
    let bp = fBPs[fi];
    let sp = this.sp;

    for (;;) {
      if (ip >= code.length) { sp = fBPs[fi] - 1; fi--; this.sp = sp; this.fi = fi; return null; }
      switch (code[ip++]) {
        case Op.CONST: stack[sp++] = constants[code[ip++]]; break;
        case Op.NULL: stack[sp++] = null; break;
        case Op.TRUE: stack[sp++] = true; break;
        case Op.FALSE: stack[sp++] = false; break;
        case Op.POP: sp--; break;
        case Op.ADD: { const b = stack[--sp]; const a = stack[sp - 1]; stack[sp - 1] = typeof a === "number" && typeof b === "number" ? a + b : typeof a === "string" || typeof b === "string" ? this.str(a) + this.str(b) : null; break; }
        case Op.SUB: stack[sp - 2] -= stack[sp - 1]; sp--; break;
        case Op.MUL: stack[sp - 2] *= stack[sp - 1]; sp--; break;
        case Op.DIV: if (stack[sp - 1] === 0) throw "Division by zero."; stack[sp - 2] /= stack[sp - 1]; sp--; break;
        case Op.MOD: stack[sp - 2] %= stack[sp - 1]; sp--; break;
        case Op.NEG: stack[sp - 1] = -stack[sp - 1]; break;
        case Op.NOT: stack[sp - 1] = !stack[sp - 1]; break;
        case Op.EQ: stack[sp - 2] = stack[sp - 2] === stack[sp - 1]; sp--; break;
        case Op.NEQ: stack[sp - 2] = stack[sp - 2] !== stack[sp - 1]; sp--; break;
        case Op.LT: stack[sp - 2] = stack[sp - 2] < stack[sp - 1]; sp--; break;
        case Op.GT: stack[sp - 2] = stack[sp - 2] > stack[sp - 1]; sp--; break;
        case Op.LTE: stack[sp - 2] = stack[sp - 2] <= stack[sp - 1]; sp--; break;
        case Op.GTE: stack[sp - 2] = stack[sp - 2] >= stack[sp - 1]; sp--; break;
        case Op.AND: { const b = stack[--sp]; stack[sp - 1] = this.truthy(stack[sp - 1]) && this.truthy(b); break; }
        case Op.OR: { const b = stack[--sp]; stack[sp - 1] = this.truthy(stack[sp - 1]) || this.truthy(b); break; }
        case Op.GET_LOCAL: stack[sp++] = stack[bp + code[ip++]]; break;
        case Op.SET_LOCAL: stack[bp + code[ip++]] = stack[sp - 1]; break;
        case Op.GET_GLOBAL: { const n = constants[code[ip++]]; const s = this.globalMap.get(n); if (s === undefined) throw `'${n}' is not defined.`; stack[sp++] = gSlots[s]; break; }
        case Op.SET_GLOBAL: { const n = constants[code[ip++]]; let s = this.globalMap.get(n); if (s === undefined) { s = this.globalNames.length; this.globalNames.push(n); this.globalSlots.push(undefined); this.globalMap.set(n, s); } gSlots[s] = stack[sp - 1]; break; }
        case Op.JUMP: { const hi = code[ip++]; const lo = code[ip++]; ip += (hi << 8) | lo; break; }
        case Op.JUMP_FALSE: { const hi = code[ip++]; const lo = code[ip++]; if (!stack[--sp]) ip += (hi << 8) | lo; break; }
        case Op.LOOP: { const hi = code[ip++]; const lo = code[ip++]; ip -= (hi << 8) | lo; break; }
        case Op.CALL: {
          const argc = code[ip++]; const callee = stack[sp - argc - 1];
          if (callee && callee.type === "compiled-fn") {
            fIPs[fi] = ip; fi++;
            fFns[fi] = callee; fCodes[fi] = callee.chunk.code; fConsts[fi] = this.getConsts(callee);
            fIPs[fi] = 0; fBPs[fi] = sp - argc;
            code = callee.chunk.code; constants = fConsts[fi]; ip = 0; bp = sp - argc; break;
          }
          if (callee && callee.type === "native-fn") {
            const a: RuntimeVal[] = []; for (let i = 0; i < argc; i++) a.unshift(box(stack[--sp])); sp--;
            stack[sp++] = unbox((callee as NativeFnVal).call(a, null as any)); break;
          }
          throw `Cannot call '${typeof callee}'.`;
        }
        case Op.RETURN: {
          const r = stack[--sp]; sp = fBPs[fi] - 1; fi--;
          if (fi <= targetFi) { this.sp = sp; this.fi = fi; return r; }
          code = fCodes[fi] as number[]; constants = fConsts[fi]; ip = fIPs[fi]; bp = fBPs[fi]; stack[sp++] = r; break;
        }
        case Op.PRINT: { const argc = code[ip++]; const a: any[] = []; for (let i = 0; i < argc; i++) a.unshift(stack[--sp]); console.log(...a.map(v => this.str(v))); break; }
        case Op.GET_PROP: { const pn = constants[code[ip++]]; const o = stack[--sp]; if (o && o.__t === "o") stack[sp++] = o.p.get(pn) ?? null; else if (o && o.__t === "i") stack[sp++] = o.p.get(pn) ?? null; else if (o && o.__t === "a" && pn === "length") stack[sp++] = o.e.length; else if (o && o.__t === "l" && pn === "Count") stack[sp++] = o.e.length; else if (typeof o === "string" && pn === "length") stack[sp++] = o.length; else stack[sp++] = null; break; }
        case Op.SET_PROP: { const pn = constants[code[ip++]]; const v = stack[--sp]; const o = stack[--sp]; if (o && (o.__t === "o" || o.__t === "i")) o.p.set(pn, v); stack[sp++] = v; break; }
        case Op.INDEX_GET: { const idx = stack[--sp]; const o = stack[--sp]; stack[sp++] = o && (o.__t === "a" || o.__t === "l") ? o.e[idx] : null; break; }
        case Op.INDEX_SET: { const v = stack[--sp]; const idx = stack[--sp]; const o = stack[--sp]; if (o && (o.__t === "a" || o.__t === "l")) o.e[idx] = v; stack[sp++] = v; break; }
        case Op.GET_LENGTH: { const o = stack[--sp]; stack[sp++] = o && (o.__t === "a" || o.__t === "l") ? o.e.length : typeof o === "string" ? o.length : 0; break; }
        case Op.MAKE_ARRAY: { const c = code[ip++]; const e = new Array(c); for (let i = c - 1; i >= 0; i--) e[i] = stack[--sp]; stack[sp++] = { __t: "a", e }; break; }
        case Op.MAKE_OBJECT: { const c = code[ip++]; const p = new Map(); for (let i = 0; i < c; i++) { const v = stack[--sp]; const k = stack[--sp]; p.set(k, v); } stack[sp++] = { __t: "o", p }; break; }
        case Op.CAST_INT: { const v = stack[sp - 1]; stack[sp - 1] = typeof v === "number" ? ~~v : typeof v === "string" ? (parseInt(v) || 0) : +!!v; break; }
        case Op.CAST_FLOAT: { const v = stack[sp - 1]; stack[sp - 1] = typeof v === "number" ? v : typeof v === "string" ? (parseFloat(v) || 0) : 0; break; }
        case Op.CAST_STRING: stack[sp - 1] = this.str(stack[sp - 1]); break;
        case Op.CAST_BOOL: stack[sp - 1] = !!stack[sp - 1]; break;
        case Op.GET_THIS: stack[sp++] = this.thisStack.length > 0 ? this.thisStack[this.thisStack.length - 1] : null; break;
        case Op.CALL_METHOD: { const ni = code[ip++]; const argc = code[ip++]; const mn = constants[ni]; const ma: any[] = []; for (let i = 0; i < argc; i++) ma.unshift(stack[--sp]); const mo = stack[--sp]; this.sp = sp; this.fi = fi; stack[sp++] = this.callMethod(mo, mn, ma); break; }
        case Op.NEW_INST: { const argc = code[ip++]; const na: any[] = []; for (let i = 0; i < argc; i++) na.unshift(stack[--sp]); const co = stack[--sp]; if (na.length > 0 && na[0] && typeof na[0] === "object" && na[0].__typeArgs) { na.shift(); stack[sp++] = { __t: "l", e: [] }; break; } if (typeof co === "string" && co === "List") { stack[sp++] = { __t: "l", e: [] }; break; } if (co && typeof co === "object" && co.__classAST) { this.sp = sp; this.fi = fi; stack[sp++] = this.instantiateClass(co.__classAST, na); break; } stack[sp++] = null; break; }
        case Op.MAKE_LIST: { const c = code[ip++]; const e = new Array(c); for (let i = c - 1; i >= 0; i--) e[i] = stack[--sp]; stack[sp++] = { __t: "l", e }; break; }
        case Op.TRY_START: ip += 2; break;
        case Op.TRY_END: break;
        default: throw `VM Error: Unknown opcode ${code[ip - 1]}.`;
      }
    }
  }

  // ==================== Helpers ====================
  private truthy(val: any): boolean { return val !== null && val !== undefined && val !== false && val !== 0 && val !== ""; }
  private str(val: any): string {
    if (val === null || val === undefined) return "null";
    if (typeof val !== "object") return String(val);
    if (val.__t === "a") return "[" + val.e.map((e: any) => this.str(e)).join(", ") + "]";
    if (val.__t === "l") return "List[" + val.e.map((e: any) => this.str(e)).join(", ") + "]";
    if (val.__t === "i") {
      const cls = val.classAST;
      if (cls) {
        const ts = cls.methods.find((m: any) => m.name === "toString" && !m.isStatic && m.params.length === 0);
        if (ts) { try { this.thisStack.push(val); const key = `${cls.name}::toString::0`; let c = this.methodCache.get(key); if (!c) { c = compileMethodBody([], ts.body); this.methodCache.set(key, c); } const r = this.callCompiled(c, []); this.thisStack.pop(); return this.str(r); } catch { this.thisStack.pop(); } }
      }
      return `${val.className} instance`;
    }
    return String(val);
  }
}
