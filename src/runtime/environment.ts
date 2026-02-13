// deno-lint-ignore-file no-explicit-any
import type { BassaltType } from "../Frontend/ast.ts";
import { isArrayType } from "../Frontend/ast.ts";
import {
  MK_BOOL,
  MK_NULL,
  MK_NUMBER,
  MK_NATIVE_FN,
  MK_STRING,
  NumberVal,
  ObjectVal,
  RuntimeVal,
  ThreadVal,
} from "./values.ts";

export function createGlobalEnv() {
  const env = new Environment();

  // Default Global Constants
  env.declareVar("true", MK_BOOL(true), true, "bool");
  env.declareVar("false", MK_BOOL(false), true, "bool");
  env.declareVar("null", MK_NULL(), true, "void");

  // Native Built-in: print(...)
  env.declareVar(
    "print",
    MK_NATIVE_FN((args, _scope) => {
      const output = args.map((a) => {
        if ("value" in a) return (a as any).value;
        return a;
      });
      console.log(...output);
      return MK_NULL();
    }),
    true,
  );

  // Native Built-in: time()
  env.declareVar(
    "time",
    MK_NATIVE_FN((_args, _scope) => {
      return { type: "number", value: Date.now() } as RuntimeVal;
    }),
    true,
  );

  // Native Built-in: toString(val)
  env.declareVar(
    "toString",
    MK_NATIVE_FN((args, _scope) => {
      if (args.length === 0) return MK_STRING("");
      const val = args[0];
      if ("value" in val) return MK_STRING(String((val as any).value));
      return MK_STRING(String(val));
    }),
    true,
  );

  // Native Built-in: toInt(val)
  env.declareVar(
    "toInt",
    MK_NATIVE_FN((args, _scope) => {
      if (args.length === 0) throw "toInt requires an argument.";
      const val = args[0];
      if (val.type === "number") {
        return { type: "number", value: Math.trunc((val as NumberVal).value) } as RuntimeVal;
      }
      if ("value" in val) {
        const parsed = parseInt(String((val as any).value));
        if (isNaN(parsed)) throw `Cannot convert to int: ${(val as any).value}`;
        return { type: "number", value: parsed } as RuntimeVal;
      }
      throw `Cannot convert ${val.type} to int.`;
    }),
    true,
  );

  // Native Built-in: toFloat(val)
  env.declareVar(
    "toFloat",
    MK_NATIVE_FN((args, _scope) => {
      if (args.length === 0) throw "toFloat requires an argument.";
      const val = args[0];
      if (val.type === "number") return val;
      if ("value" in val) {
        const parsed = parseFloat(String((val as any).value));
        if (isNaN(parsed)) throw `Cannot convert to float: ${(val as any).value}`;
        return { type: "number", value: parsed } as RuntimeVal;
      }
      throw `Cannot convert ${val.type} to float.`;
    }),
    true,
  );

  // Native Built-in: input(prompt?)
  env.declareVar(
    "input",
    MK_NATIVE_FN((args, _scope) => {
      let promptStr = "";
      if (args.length > 0 && "value" in args[0]) {
        promptStr = String((args[0] as any).value);
      }

      // Interactive mode: use prompt()
      if (Deno.stdin.isTerminal()) {
        const result = prompt(promptStr);
        return MK_STRING(result ?? "");
      }

      // Piped mode: read line from stdin
      if (promptStr) {
        Deno.stdout.writeSync(new TextEncoder().encode(promptStr));
      }
      const buf = new Uint8Array(1);
      let line = "";
      while (true) {
        const n = Deno.stdin.readSync(buf);
        if (n === null || n === 0) break;
        const ch = String.fromCharCode(buf[0]);
        if (ch === "\n") break;
        if (ch !== "\r") line += ch;
      }
      return MK_STRING(line);
    }),
    true,
  );

  // Native Built-in: random() -> float 0..1
  env.declareVar(
    "random",
    MK_NATIVE_FN((_args, _scope) => {
      return MK_NUMBER(Math.random());
    }),
    true,
  );

  // Native Built-in: randomInt(min, max) -> int in [min, max]
  env.declareVar(
    "randomInt",
    MK_NATIVE_FN((args, _scope) => {
      if (args.length < 2) throw "randomInt requires min and max arguments.";
      const min = Math.ceil((args[0] as NumberVal).value);
      const max = Math.floor((args[1] as NumberVal).value);
      return MK_NUMBER(Math.floor(Math.random() * (max - min + 1)) + min);
    }),
    true,
  );

  // Native Built-in: sleep(ms)
  env.declareVar(
    "sleep",
    MK_NATIVE_FN((args, _scope) => {
      if (args.length === 0) throw "sleep() requires a milliseconds argument.";
      const ms = (args[0] as NumberVal).value;
      const start = Date.now();
      while (Date.now() - start < ms) { /* busy wait */ }
      return MK_NULL();
    }),
    true,
  );

  // Thread object with static methods
  const threadProps = new Map<string, RuntimeVal>();
  // Thread.Run(fn) — creates and starts a thread
  threadProps.set("Run", MK_NATIVE_FN((args, scope) => {
    if (args.length === 0) throw "Thread.Run() requires a function argument.";
    const fn = args[0];
    if (fn.type !== "function" && fn.type !== "native-fn") {
      throw "Thread.Run() argument must be a function.";
    }
    const threadName = `Thread-${Date.now()}`;
    const thread: ThreadVal = {
      type: "thread",
      name: threadName,
      task: fn as ThreadVal["task"],
      result: null,
      started: false,
      completed: false,
    };
    // Auto-start: execute immediately (simulated threading)
    thread.started = true;
    try {
      if (fn.type === "native-fn") {
        // deno-lint-ignore no-explicit-any
        thread.result = (fn as any).call([], scope);
      }
      // FunctionVal execution is handled in the compiler via thread.Join()
    } catch { /* defer to Join */ }
    return thread as unknown as RuntimeVal;
  }));
  // Thread.Sleep(ms)
  threadProps.set("Sleep", MK_NATIVE_FN((args, _scope) => {
    if (args.length === 0) throw "Thread.Sleep() requires milliseconds.";
    const ms = (args[0] as NumberVal).value;
    const start = Date.now();
    while (Date.now() - start < ms) { /* busy wait */ }
    return MK_NULL();
  }));
  // Thread.CurrentThread
  threadProps.set("CurrentThread", MK_STRING("Main"));

  const threadObj: ObjectVal = { type: "object", properties: threadProps };
  env.declareVar("Thread", threadObj as RuntimeVal, true);

  return env;
}

export default class Environment {
  private parent?: Environment;
  private variables: Map<string, RuntimeVal>;
  private constants: Set<string>;
  private types: Map<string, BassaltType>;

  constructor(parentENV?: Environment) {
    this.parent = parentENV;
    this.variables = new Map();
    this.constants = new Set();
    this.types = new Map();
  }

  public declareVar(
    varname: string,
    value: RuntimeVal,
    constant: boolean,
    declaredType: BassaltType = "var",
  ): RuntimeVal {
    if (this.variables.has(varname)) {
      throw `Runtime Error: Variable '${varname}' is already declared in this scope. Use a different name or assign to the existing variable instead.`;
    }

    // Type checking on declaration
    if (declaredType !== "var") {
      this.validateType(declaredType, value, varname);
    }

    this.variables.set(varname, value);
    this.types.set(varname, declaredType);
    if (constant) {
      this.constants.add(varname);
    }
    return value;
  }

  public assignVar(varname: string, value: RuntimeVal): RuntimeVal {
    const env = this.resolve(varname);
    if (env.constants.has(varname)) {
      throw `Runtime Error: Cannot reassign '${varname}' because it was declared as a constant (const). Constants cannot be changed after initialization.`;
    }

    // Type checking on assignment
    const declaredType = env.types.get(varname);
    if (declaredType && declaredType !== "var") {
      env.validateType(declaredType, value, varname);
    }

    env.variables.set(varname, value);
    return value;
  }

  public lookupVar(varname: string): RuntimeVal {
    const env = this.resolve(varname);
    return env.variables.get(varname) as RuntimeVal;
  }

  public resolve(varname: string): Environment {
    if (this.variables.has(varname)) {
      return this;
    }

    if (this.parent == undefined) {
      throw `Runtime Error: '${varname}' is not defined. Check for typos or make sure it's declared before use.`;
    }

    return this.parent.resolve(varname);
  }

  private validateType(
    declaredType: BassaltType,
    value: RuntimeVal,
    varname: string,
  ): void {
    if (!this.isTypeCompatible(declaredType, value)) {
      throw `Type Error: Cannot assign a '${value.type}' value to '${varname}' (declared as '${declaredType}'). The types are incompatible.`;
    }
  }

  private isTypeCompatible(
    declaredType: BassaltType,
    value: RuntimeVal,
  ): boolean {
    switch (declaredType) {
      case "int":
        return (
          value.type === "number" &&
          Number.isInteger((value as NumberVal).value)
        );
      case "float":
      case "double":
        return value.type === "number";
      case "string":
        return value.type === "string";
      case "char":
        return value.type === "char";
      case "bool":
        return value.type === "boolean";
      case "void":
        return value.type === "null";
      case "var":
        return true;
      default:
        // Array type check: "int[]", "string[][]", etc.
        if (isArrayType(declaredType)) {
          return value.type === "array";
        }
        // List type check: "List<int>", "List<string>", etc.
        if (declaredType.startsWith("List<")) {
          return value.type === "list";
        }
        // Class instance type check (walks inheritance chain)
        // Strip generic args for matching: "Stack<int>" -> "Stack"
        if (value.type === "instance") {
          const baseType = declaredType.includes("<")
            ? declaredType.substring(0, declaredType.indexOf("<"))
            : declaredType;
          // deno-lint-ignore no-explicit-any
          let cls = (value as any).classRef;
          while (cls) {
            if (cls.name === baseType || cls.name === declaredType) return true;
            if (cls.interfaces && cls.interfaces.includes(declaredType)) return true;
            cls = cls.parentClass;
          }
          return false;
        }
        return false;
    }
  }
}
