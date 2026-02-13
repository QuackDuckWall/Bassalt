import type {
  BassaltType,
  ClassConstructor,
  ClassField,
  ClassMethod,
  ClassProperty,
  Stmt,
  TypedParam,
} from "../Frontend/ast.ts";
import type Environment from "./environment.ts";

export type ValueType =
  | "null"
  | "number"
  | "boolean"
  | "string"
  | "char"
  | "object"
  | "array"
  | "native-fn"
  | "function"
  | "class"
  | "instance"
  | "list"
  | "thread";

export interface RuntimeVal {
  type: ValueType;
}

export interface NullVal extends RuntimeVal {
  type: "null";
  value: null;
}

export interface NumberVal extends RuntimeVal {
  type: "number";
  value: number;
}

export interface BooleanVal extends RuntimeVal {
  type: "boolean";
  value: boolean;
}

export interface StringVal extends RuntimeVal {
  type: "string";
  value: string;
}

export interface CharVal extends RuntimeVal {
  type: "char";
  value: string;
}

export interface ThreadVal extends RuntimeVal {
  type: "thread";
  name: string;
  task: FunctionVal | NativeFnVal | null;
  result: RuntimeVal | null;
  started: boolean;
  completed: boolean;
}

export interface ArrayVal extends RuntimeVal {
  type: "array";
  elements: RuntimeVal[];
  elementType: BassaltType;
}

export interface ListVal extends RuntimeVal {
  type: "list";
  elementType: BassaltType;
  elements: RuntimeVal[];
}

export interface ObjectVal extends RuntimeVal {
  type: "object";
  properties: Map<string, RuntimeVal>;
}

export type FunctionCall = (args: RuntimeVal[], env: Environment) => RuntimeVal;

export interface NativeFnVal extends RuntimeVal {
  type: "native-fn";
  call: FunctionCall;
}

export interface FunctionVal extends RuntimeVal {
  type: "function";
  name: string;
  parameters: TypedParam[];
  returnType: BassaltType;
  declarationEnv: Environment;
  body: Stmt[];
}

export interface ClassVal extends RuntimeVal {
  type: "class";
  name: string;
  isAbstract: boolean;
  typeParams: string[];
  parentClass?: ClassVal;
  interfaces: string[];
  fields: ClassField[];
  constructors: ClassConstructor[];
  methods: ClassMethod[];
  properties: ClassProperty[];
  staticFields: Map<string, RuntimeVal>;
}

export interface InstanceVal extends RuntimeVal {
  type: "instance";
  className: string;
  classRef: ClassVal;
  properties: Map<string, RuntimeVal>;
}

// ReturnSignal for unwinding the call stack on `return`
export class ReturnSignal {
  value: RuntimeVal;
  constructor(value: RuntimeVal) {
    this.value = value;
  }
}

// ------ Helper constructors ------

export function MK_NULL(): NullVal {
  return { type: "null", value: null } as NullVal;
}

export function MK_NUMBER(n = 0): NumberVal {
  return { type: "number", value: n } as NumberVal;
}

export function MK_BOOL(b = true): BooleanVal {
  return { type: "boolean", value: b } as BooleanVal;
}

export function MK_STRING(s = ""): StringVal {
  return { type: "string", value: s } as StringVal;
}

export function MK_CHAR(c = "\0"): CharVal {
  return { type: "char", value: c } as CharVal;
}

export function MK_ARRAY(elements: RuntimeVal[] = [], elementType: BassaltType = "var"): ArrayVal {
  return { type: "array", elements, elementType } as ArrayVal;
}

export function MK_LIST(elements: RuntimeVal[] = [], elementType: BassaltType = "var"): ListVal {
  return { type: "list", elements, elementType } as ListVal;
}

export function MK_NATIVE_FN(call: FunctionCall): NativeFnVal {
  return { type: "native-fn", call } as NativeFnVal;
}
