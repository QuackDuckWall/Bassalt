// deno-lint-ignore-file no-empty-interface

// Bassalt type annotation (includes array types like "int[]", "string[][]")
// deno-lint-ignore no-redundant-type-constituents
export type BassaltType =
  | "int" | "float" | "double" | "string" | "char" | "bool" | "void" | "var"
  | string;

export function isArrayType(t: string): boolean {
  return t.endsWith("[]");
}
export function getArrayBaseType(t: string): string {
  return t.slice(0, -2);
}

// Typed function parameter
export interface TypedParam {
  name: string;
  type: BassaltType;
}

export type NodeType =
  // Statements
  | "Program"
  | "VarDeclaration"
  | "FunctionDeclaration"
  | "ReturnStatement"
  | "IfStatement"
  | "WhileStatement"
  | "ForStatement"
  | "ForEachStatement"
  | "SwitchStatement"
  | "TryCatchStatement"
  | "EnumDeclaration"
  | "ClassDeclaration"
  | "InterfaceDeclaration"
  | "ImportStatement"
  | "UsingStatement"
  | "YieldStatement"
  | "AwaitExprStatement"
  // Expressions
  | "AssignmentExpr"
  | "LambdaExpr"
  | "AwaitExpr"
  | "FFICallExpr"
  | "NewExpr"
  | "ThisExpr"
  | "BaseExpr"
  | "ConditionalExpr"
  | "MemberExpr"
  | "CallExpr"
  | "UnaryExpr"
  | "CastExpr"
  | "NumericLiteral"
  | "StringLiteral"
  | "CharLiteral"
  | "NullLiteral"
  | "Identifier"
  | "BinaryExpr"
  | "ArrayLiteral"
  | "ObjectLiteral"
  | "Property";

// --- Statements ---

export interface Stmt {
  kind: NodeType;
}

export interface Program extends Stmt {
  kind: "Program";
  body: Stmt[];
}

export interface VarDeclaration extends Stmt {
  kind: "VarDeclaration";
  constant: boolean;
  identifier: string;
  declaredType: BassaltType;
  value?: Expr;
}

export interface FunctionDeclaration extends Stmt {
  kind: "FunctionDeclaration";
  parameters: TypedParam[];
  name: string;
  returnType: BassaltType;
  body: Stmt[];
  isCoroutine: boolean;
}

export interface ReturnStatement extends Stmt {
  kind: "ReturnStatement";
  value?: Expr;
}

export interface IfStatement extends Stmt {
  kind: "IfStatement";
  condition: Expr;
  consequent: Stmt[];
  alternate?: IfStatement | Stmt[];
}

export interface WhileStatement extends Stmt {
  kind: "WhileStatement";
  condition: Expr;
  body: Stmt[];
}

export interface ForStatement extends Stmt {
  kind: "ForStatement";
  init: Stmt;
  condition: Expr;
  update: Expr;
  body: Stmt[];
}

export interface ForEachStatement extends Stmt {
  kind: "ForEachStatement";
  varType: BassaltType;
  varName: string;
  iterable: Expr;
  body: Stmt[];
}

export interface SwitchCase {
  test: Expr | null;
  body: Stmt[];
}

export interface SwitchStatement extends Stmt {
  kind: "SwitchStatement";
  discriminant: Expr;
  cases: SwitchCase[];
}

export interface TryCatchStatement extends Stmt {
  kind: "TryCatchStatement";
  tryBody: Stmt[];
  catchParam: string;
  catchBody: Stmt[];
}

export interface ImportStatement extends Stmt {
  kind: "ImportStatement";
  path: string;
}

export interface UsingStatement extends Stmt {
  kind: "UsingStatement";
  namespace: string; // e.g. "System", "System.IO", "System.Collections"
}

export interface LambdaExpr extends Expr {
  kind: "LambdaExpr";
  params: string[];
  body: Stmt[] | Expr; // block body or single expression
}

export interface AwaitExpr extends Expr {
  kind: "AwaitExpr";
  value: Expr;
}

export interface FFICallExpr extends Expr {
  kind: "FFICallExpr";
  library: string;
  funcName: string;
  args: Expr[];
}

export interface YieldStatement extends Stmt {
  kind: "YieldStatement";
  value?: Expr;
}

export interface EnumMember {
  name: string;
  value?: number;
}

export interface EnumDeclaration extends Stmt {
  kind: "EnumDeclaration";
  name: string;
  members: EnumMember[];
}

// --- OOP ---

export interface ClassField {
  name: string;
  type: BassaltType;
  defaultValue?: Expr;
  isStatic: boolean;
}

export interface ClassConstructor {
  params: TypedParam[];
  body: Stmt[];
}

export interface ClassMethod {
  name: string;
  params: TypedParam[];
  returnType: BassaltType;
  body: Stmt[];
  isStatic: boolean;
  isAbstract: boolean;
  isOverride: boolean;
  isParams: boolean; // last param uses params keyword
}

export interface ClassProperty {
  name: string;
  type: BassaltType;
  getter?: Stmt[];
  setter?: Stmt[];
  isAuto: boolean;
}

export interface ClassDeclaration extends Stmt {
  kind: "ClassDeclaration";
  name: string;
  isAbstract: boolean;
  typeParams: string[];
  parentClass?: string;
  interfaces: string[];
  fields: ClassField[];
  constructors: ClassConstructor[];
  methods: ClassMethod[];
  properties: ClassProperty[];
}

export interface InterfaceMethod {
  name: string;
  params: TypedParam[];
  returnType: BassaltType;
}

export interface InterfaceDeclaration extends Stmt {
  kind: "InterfaceDeclaration";
  name: string;
  methods: InterfaceMethod[];
}

// --- Expressions ---

export interface Expr extends Stmt {}

export interface NewExpr extends Expr {
  kind: "NewExpr";
  className: string;
  typeArgs: BassaltType[];
  args: Expr[];
}

export interface ThisExpr extends Expr {
  kind: "ThisExpr";
}

export interface BaseExpr extends Expr {
  kind: "BaseExpr";
}

export interface AssignmentExpr extends Expr {
  kind: "AssignmentExpr";
  assigne: Expr;
  value: Expr;
}

export interface ConditionalExpr extends Expr {
  kind: "ConditionalExpr";
  condition: Expr;
  consequent: Expr;
  alternate: Expr;
}

export interface BinaryExpr extends Expr {
  kind: "BinaryExpr";
  left: Expr;
  right: Expr;
  operator: string;
}

export interface UnaryExpr extends Expr {
  kind: "UnaryExpr";
  operator: string;
  operand: Expr;
}

export interface CastExpr extends Expr {
  kind: "CastExpr";
  targetType: BassaltType;
  operand: Expr;
}

export interface CallExpr extends Expr {
  kind: "CallExpr";
  args: Expr[];
  caller: Expr;
}

export interface MemberExpr extends Expr {
  kind: "MemberExpr";
  object: Expr;
  property: Expr;
  computed: boolean;
}

export interface Identifier extends Expr {
  kind: "Identifier";
  symbol: string;
}

export interface NumericLiteral extends Expr {
  kind: "NumericLiteral";
  value: number;
}

export interface StringLiteral extends Expr {
  kind: "StringLiteral";
  value: string;
}

export interface CharLiteral extends Expr {
  kind: "CharLiteral";
  value: string;
}

export interface NullLiteral extends Expr {
  kind: "NullLiteral";
  value: null;
}

export interface ArrayLiteral extends Expr {
  kind: "ArrayLiteral";
  elements: Expr[];
}

export interface Property extends Expr {
  kind: "Property";
  key: string;
  value?: Expr;
}

export interface ObjectLiteral extends Expr {
  kind: "ObjectLiteral";
  properties: Property[];
}
