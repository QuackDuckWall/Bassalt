import { Op } from "./opcodes.ts";
import {
  type Chunk,
  type CompiledFn,
  newChunk,
  addConstant,
  emit,
  emitPair,
  emitJump,
  patchJump,
} from "./chunk.ts";
import { MK_NUMBER, MK_STRING } from "./values.ts";
import type { RuntimeVal } from "./values.ts";
import type {
  ArrayLiteral,
  AssignmentExpr,
  BinaryExpr,
  CallExpr,
  CastExpr,
  CharLiteral,
  ClassDeclaration,
  ConditionalExpr,
  EnumDeclaration,
  Expr,
  ForEachStatement,
  ForStatement,
  FunctionDeclaration,
  Identifier,
  IfStatement,
  MemberExpr,
  NewExpr,
  NumericLiteral,
  ObjectLiteral,
  Program,
  Property,
  ReturnStatement,
  Stmt,
  StringLiteral,
  SwitchStatement,
  TryCatchStatement,
  UnaryExpr,
  VarDeclaration,
  WhileStatement,
} from "../Frontend/ast.ts";

interface Local {
  name: string;
  depth: number;
}

class BcCompiler {
  chunk: Chunk;
  private locals: Local[] = [];
  private scopeDepth = 0;
  private line = 1;

  constructor() {
    this.chunk = newChunk();
  }

  compile(program: Program): CompiledFn {
    for (const stmt of program.body) {
      this.compileStmt(stmt);
    }
    emit(this.chunk, Op.NULL, this.line);
    emit(this.chunk, Op.RETURN, this.line);

    return {
      type: "compiled-fn",
      name: "<main>",
      arity: 0,
      localCount: this.locals.length,
      chunk: this.chunk,
    };
  }

  compileStmt(stmt: Stmt): void {
    switch (stmt.kind) {
      case "VarDeclaration": this.compileVarDecl(stmt as VarDeclaration); break;
      case "FunctionDeclaration": this.compileFnDecl(stmt as FunctionDeclaration); break;
      case "ReturnStatement": this.compileReturn(stmt as ReturnStatement); break;
      case "IfStatement": this.compileIf(stmt as IfStatement); break;
      case "WhileStatement": this.compileWhile(stmt as WhileStatement); break;
      case "ForStatement": this.compileFor(stmt as ForStatement); break;
      case "ForEachStatement": throw `Bytecode compiler: unsupported 'foreach' — using tree-walker.`;
      case "SwitchStatement": this.compileSwitch(stmt as SwitchStatement); break;
      case "TryCatchStatement": throw `Bytecode compiler: unsupported 'try/catch' — using tree-walker.`;
      case "EnumDeclaration": this.compileEnum(stmt as EnumDeclaration); break;
      case "ClassDeclaration": throw `Bytecode compiler: unsupported 'class' — using tree-walker.`;
      case "InterfaceDeclaration": throw `Bytecode compiler: unsupported 'interface' — using tree-walker.`;
      default:
        // Expression statement
        this.compileExpr(stmt as Expr);
        emit(this.chunk, Op.POP, this.line);
        break;
    }
  }

  private compileExpr(expr: Expr): void {
    switch (expr.kind) {
      case "NumericLiteral": {
        const idx = addConstant(this.chunk, MK_NUMBER((expr as NumericLiteral).value));
        emitPair(this.chunk, Op.CONST, idx, this.line);
        break;
      }
      case "StringLiteral": {
        const idx = addConstant(this.chunk, MK_STRING((expr as StringLiteral).value));
        emitPair(this.chunk, Op.CONST, idx, this.line);
        break;
      }
      case "CharLiteral": {
        const idx = addConstant(this.chunk, MK_STRING((expr as CharLiteral).value));
        emitPair(this.chunk, Op.CONST, idx, this.line);
        break;
      }
      case "NullLiteral": emit(this.chunk, Op.NULL, this.line); break;
      case "Identifier": this.compileIdentifier(expr as Identifier); break;
      case "BinaryExpr": this.compileBinary(expr as BinaryExpr); break;
      case "UnaryExpr": this.compileUnary(expr as UnaryExpr); break;
      case "AssignmentExpr": this.compileAssignment(expr as AssignmentExpr); break;
      case "CallExpr": this.compileCall(expr as CallExpr); break;
      case "ConditionalExpr": this.compileConditional(expr as ConditionalExpr); break;
      case "ArrayLiteral": this.compileArray(expr as ArrayLiteral); break;
      case "ObjectLiteral": this.compileObject(expr as ObjectLiteral); break;
      case "MemberExpr": this.compileMember(expr as MemberExpr); break;
      case "NewExpr": this.compileNew(expr as NewExpr); break;
      case "ThisExpr": emit(this.chunk, Op.GET_THIS, this.line); break;
      case "CastExpr": this.compileCast(expr as CastExpr); break;
      case "BaseExpr": {
        // Base is resolved through calling convention
        emit(this.chunk, Op.GET_THIS, this.line);
        break;
      }
      default:
        throw `Bytecode compiler: unsupported expression '${expr.kind}'.`;
    }
  }

  private compileIdentifier(ident: Identifier): void {
    const slot = this.resolveLocal(ident.symbol);
    if (slot !== -1) {
      emitPair(this.chunk, Op.GET_LOCAL, slot, this.line);
    } else {
      const idx = addConstant(this.chunk, MK_STRING(ident.symbol));
      emitPair(this.chunk, Op.GET_GLOBAL, idx, this.line);
    }
  }

  private compileBinary(expr: BinaryExpr): void {
    this.compileExpr(expr.left);
    this.compileExpr(expr.right);
    const ops: Record<string, number> = {
      "+": Op.ADD, "-": Op.SUB, "*": Op.MUL, "/": Op.DIV, "%": Op.MOD,
      "==": Op.EQ, "!=": Op.NEQ, "<": Op.LT, ">": Op.GT, "<=": Op.LTE, ">=": Op.GTE,
      "&&": Op.AND, "||": Op.OR,
    };
    const op = ops[expr.operator];
    if (op === undefined) throw `Bytecode compiler: unsupported operator '${expr.operator}'.`;
    emit(this.chunk, op, this.line);
  }

  private compileUnary(expr: UnaryExpr): void {
    this.compileExpr(expr.operand);
    if (expr.operator === "!") emit(this.chunk, Op.NOT, this.line);
    else throw `Bytecode compiler: unsupported unary '${expr.operator}'.`;
  }

  private compileAssignment(expr: AssignmentExpr): void {
    if (expr.assigne.kind === "Identifier") {
      const name = (expr.assigne as Identifier).symbol;
      this.compileExpr(expr.value);
      const slot = this.resolveLocal(name);
      if (slot !== -1) {
        emitPair(this.chunk, Op.SET_LOCAL, slot, this.line);
      } else {
        const idx = addConstant(this.chunk, MK_STRING(name));
        emitPair(this.chunk, Op.SET_GLOBAL, idx, this.line);
      }
    } else if (expr.assigne.kind === "MemberExpr") {
      const member = expr.assigne as MemberExpr;
      this.compileExpr(member.object);
      if (member.computed) {
        this.compileExpr(member.property);
        this.compileExpr(expr.value);
        emit(this.chunk, Op.INDEX_SET, this.line);
      } else {
        this.compileExpr(expr.value);
        const nameIdx = addConstant(this.chunk, MK_STRING((member.property as Identifier).symbol));
        emitPair(this.chunk, Op.SET_PROP, nameIdx, this.line);
      }
    } else {
      throw `Bytecode compiler: unsupported assignment target '${expr.assigne.kind}'.`;
    }
  }

  private compileCall(expr: CallExpr): void {
    // Native print
    if (expr.caller.kind === "Identifier" && (expr.caller as Identifier).symbol === "print") {
      for (const arg of expr.args) this.compileExpr(arg);
      emitPair(this.chunk, Op.PRINT, expr.args.length, this.line);
      emit(this.chunk, Op.NULL, this.line);
      return;
    }

    // Method call: obj.method(args)
    if (expr.caller.kind === "MemberExpr") {
      const member = expr.caller as MemberExpr;
      if (!member.computed && member.property.kind === "Identifier") {
        const methodName = (member.property as Identifier).symbol;
        this.compileExpr(member.object);
        for (const arg of expr.args) this.compileExpr(arg);
        const nameIdx = addConstant(this.chunk, MK_STRING(methodName));
        emit(this.chunk, Op.CALL_METHOD, this.line);
        emit(this.chunk, nameIdx, this.line);
        emitPair(this.chunk, Op.CALL_METHOD, nameIdx, this.line); // re-emit properly
        // Actually, let me use a different encoding:
        // We already emitted CALL_METHOD above - remove and redo
        // Hack: overwrite the previous 3 bytes
        this.chunk.code.length -= 5; // remove the bad emits
        this.chunk.lines.length -= 5;
        const mnIdx = addConstant(this.chunk, MK_STRING(methodName));
        emit(this.chunk, Op.CALL_METHOD, this.line);
        emit(this.chunk, mnIdx, this.line);
        emit(this.chunk, expr.args.length, this.line);
        return;
      }
    }

    // Regular function call
    this.compileExpr(expr.caller);
    for (const arg of expr.args) this.compileExpr(arg);
    emitPair(this.chunk, Op.CALL, expr.args.length, this.line);
  }

  private compileConditional(expr: ConditionalExpr): void {
    this.compileExpr(expr.condition);
    const jumpFalse = emitJump(this.chunk, Op.JUMP_FALSE, this.line);
    this.compileExpr(expr.consequent);
    const jumpOver = emitJump(this.chunk, Op.JUMP, this.line);
    patchJump(this.chunk, jumpFalse);
    this.compileExpr(expr.alternate);
    patchJump(this.chunk, jumpOver);
  }

  private compileArray(expr: ArrayLiteral): void {
    for (const el of expr.elements) this.compileExpr(el);
    emitPair(this.chunk, Op.MAKE_ARRAY, expr.elements.length, this.line);
  }

  private compileObject(expr: ObjectLiteral): void {
    for (const prop of expr.properties) {
      const keyIdx = addConstant(this.chunk, MK_STRING((prop as Property).key));
      emitPair(this.chunk, Op.CONST, keyIdx, this.line);
      if ((prop as Property).value) {
        this.compileExpr((prop as Property).value!);
      } else {
        // Shorthand: { key } — look up key as variable
        this.compileIdentifier({ kind: "Identifier", symbol: (prop as Property).key } as Identifier);
      }
    }
    emitPair(this.chunk, Op.MAKE_OBJECT, expr.properties.length, this.line);
  }

  private compileMember(expr: MemberExpr): void {
    this.compileExpr(expr.object);
    if (expr.computed) {
      this.compileExpr(expr.property);
      emit(this.chunk, Op.INDEX_GET, this.line);
    } else {
      const nameIdx = addConstant(this.chunk, MK_STRING((expr.property as Identifier).symbol));
      emitPair(this.chunk, Op.GET_PROP, nameIdx, this.line);
    }
  }

  private compileNew(expr: NewExpr): void {
    // Push class name
    const nameIdx = addConstant(this.chunk, MK_STRING(expr.className));
    emitPair(this.chunk, Op.GET_GLOBAL, nameIdx, this.line);
    // Push type args as constant (for List<int> etc)
    if (expr.typeArgs.length > 0) {
      const taIdx = addConstant(this.chunk, { __typeArgs: expr.typeArgs } as unknown as RuntimeVal);
      emitPair(this.chunk, Op.CONST, taIdx, this.line);
    }
    // Push args
    for (const arg of expr.args) this.compileExpr(arg);
    emitPair(this.chunk, Op.NEW_INST, expr.args.length + (expr.typeArgs.length > 0 ? 1 : 0), this.line);
  }

  private compileCast(expr: CastExpr): void {
    this.compileExpr(expr.operand);
    switch (expr.targetType) {
      case "int": emit(this.chunk, Op.CAST_INT, this.line); break;
      case "float": case "double": emit(this.chunk, Op.CAST_FLOAT, this.line); break;
      case "string": emit(this.chunk, Op.CAST_STRING, this.line); break;
      case "bool": emit(this.chunk, Op.CAST_BOOL, this.line); break;
      default: emit(this.chunk, Op.CAST_STRING, this.line); break; // fallback
    }
  }

  private compileVarDecl(decl: VarDeclaration): void {
    if (decl.value) this.compileExpr(decl.value);
    else emit(this.chunk, Op.NULL, this.line);

    if (this.scopeDepth > 0) {
      this.addLocal(decl.identifier);
    } else {
      const idx = addConstant(this.chunk, MK_STRING(decl.identifier));
      emitPair(this.chunk, Op.SET_GLOBAL, idx, this.line);
      emit(this.chunk, Op.POP, this.line);
    }
  }

  private compileFnDecl(decl: FunctionDeclaration): void {
    const fnCompiler = new BcCompiler();
    fnCompiler.scopeDepth = 1;
    for (const param of decl.parameters) fnCompiler.addLocal(param.name);
    for (const stmt of decl.body) fnCompiler.compileStmt(stmt);
    emit(fnCompiler.chunk, Op.NULL, this.line);
    emit(fnCompiler.chunk, Op.RETURN, this.line);

    const compiledFn: CompiledFn = {
      type: "compiled-fn",
      name: decl.name,
      arity: decl.parameters.length,
      localCount: fnCompiler.locals.length,
      chunk: fnCompiler.chunk,
    };

    const fnIdx = addConstant(this.chunk, compiledFn as unknown as RuntimeVal);
    emitPair(this.chunk, Op.CONST, fnIdx, this.line);
    const nameIdx = addConstant(this.chunk, MK_STRING(decl.name));
    emitPair(this.chunk, Op.SET_GLOBAL, nameIdx, this.line);
    emit(this.chunk, Op.POP, this.line);
  }

  private compileReturn(stmt: ReturnStatement): void {
    if (stmt.value) this.compileExpr(stmt.value);
    else emit(this.chunk, Op.NULL, this.line);
    emit(this.chunk, Op.RETURN, this.line);
  }

  private compileIf(stmt: IfStatement): void {
    this.compileExpr(stmt.condition);
    const jumpFalse = emitJump(this.chunk, Op.JUMP_FALSE, this.line);
    this.beginScope();
    for (const s of stmt.consequent) this.compileStmt(s);
    this.endScope();
    if (stmt.alternate) {
      const jumpOver = emitJump(this.chunk, Op.JUMP, this.line);
      patchJump(this.chunk, jumpFalse);
      if (Array.isArray(stmt.alternate)) {
        this.beginScope();
        for (const s of stmt.alternate) this.compileStmt(s);
        this.endScope();
      } else {
        this.compileIf(stmt.alternate);
      }
      patchJump(this.chunk, jumpOver);
    } else {
      patchJump(this.chunk, jumpFalse);
    }
  }

  private compileWhile(stmt: WhileStatement): void {
    const loopStart = this.chunk.code.length;
    this.compileExpr(stmt.condition);
    const exitJump = emitJump(this.chunk, Op.JUMP_FALSE, this.line);
    this.beginScope();
    for (const s of stmt.body) this.compileStmt(s);
    this.endScope();
    this.emitLoop(loopStart);
    patchJump(this.chunk, exitJump);
  }

  private compileFor(stmt: ForStatement): void {
    this.beginScope();
    this.compileStmt(stmt.init);
    const loopStart = this.chunk.code.length;
    this.compileExpr(stmt.condition);
    const exitJump = emitJump(this.chunk, Op.JUMP_FALSE, this.line);
    this.beginScope();
    for (const s of stmt.body) this.compileStmt(s);
    this.endScope();
    this.compileExpr(stmt.update);
    emit(this.chunk, Op.POP, this.line);
    this.emitLoop(loopStart);
    patchJump(this.chunk, exitJump);
    this.endScope();
  }

  private compileForEach(stmt: ForEachStatement): void {
    // Desugar foreach into: arr = iterable; __i = 0; while(__i < arr.length) { var = arr[__i]; body; __i++ }
    this.beginScope();
    // local 0: the array
    this.compileExpr(stmt.iterable);
    this.addLocal("__arr");
    // local 1: the index = 0
    const zeroIdx = addConstant(this.chunk, MK_NUMBER(0));
    emitPair(this.chunk, Op.CONST, zeroIdx, this.line);
    this.addLocal("__i");

    const arrSlot = this.resolveLocal("__arr");
    const iSlot = this.resolveLocal("__i");

    const loopStart = this.chunk.code.length;
    // condition: __i < arr.length
    emitPair(this.chunk, Op.GET_LOCAL, iSlot, this.line);
    emitPair(this.chunk, Op.GET_LOCAL, arrSlot, this.line);
    emit(this.chunk, Op.GET_LENGTH, this.line);
    emit(this.chunk, Op.LT, this.line);
    const exitJump = emitJump(this.chunk, Op.JUMP_FALSE, this.line);

    // var = arr[__i]
    emitPair(this.chunk, Op.GET_LOCAL, arrSlot, this.line);
    emitPair(this.chunk, Op.GET_LOCAL, iSlot, this.line);
    emit(this.chunk, Op.INDEX_GET, this.line);
    this.addLocal(stmt.varName);

    // body
    for (const s of stmt.body) this.compileStmt(s);

    // pop iteration variable
    this.locals.pop();
    emit(this.chunk, Op.POP, this.line);

    // __i = __i + 1
    emitPair(this.chunk, Op.GET_LOCAL, iSlot, this.line);
    const oneIdx = addConstant(this.chunk, MK_NUMBER(1));
    emitPair(this.chunk, Op.CONST, oneIdx, this.line);
    emit(this.chunk, Op.ADD, this.line);
    emitPair(this.chunk, Op.SET_LOCAL, iSlot, this.line);
    emit(this.chunk, Op.POP, this.line);

    this.emitLoop(loopStart);
    patchJump(this.chunk, exitJump);
    this.endScope();
  }

  private compileSwitch(stmt: SwitchStatement): void {
    this.compileExpr(stmt.discriminant);
    const endJumps: number[] = [];

    for (const c of stmt.cases) {
      if (c.test !== null) {
        // Duplicate discriminant for comparison
        // We need to keep it on stack — emit a GET_LOCAL for a temp
        // Simple approach: re-evaluate (not ideal but works)
        this.compileExpr(stmt.discriminant);
        this.compileExpr(c.test);
        emit(this.chunk, Op.EQ, this.line);
        const skipJump = emitJump(this.chunk, Op.JUMP_FALSE, this.line);
        emit(this.chunk, Op.POP, this.line); // pop discriminant
        this.beginScope();
        for (const s of c.body) this.compileStmt(s);
        this.endScope();
        endJumps.push(emitJump(this.chunk, Op.JUMP, this.line));
        patchJump(this.chunk, skipJump);
      }
    }

    // Default case
    emit(this.chunk, Op.POP, this.line); // pop discriminant
    for (const c of stmt.cases) {
      if (c.test === null) {
        this.beginScope();
        for (const s of c.body) this.compileStmt(s);
        this.endScope();
        break;
      }
    }

    for (const j of endJumps) patchJump(this.chunk, j);
  }

  private compileTryCatch(stmt: TryCatchStatement): void {
    // Emit try-start with offset to catch handler
    const tryStart = emitJump(this.chunk, Op.TRY_START, this.line);
    // Try body
    this.beginScope();
    for (const s of stmt.tryBody) this.compileStmt(s);
    this.endScope();
    emit(this.chunk, Op.TRY_END, this.line);
    const skipCatch = emitJump(this.chunk, Op.JUMP, this.line);
    // Catch handler
    patchJump(this.chunk, tryStart);
    this.beginScope();
    this.addLocal(stmt.catchParam); // error is pushed onto stack
    for (const s of stmt.catchBody) this.compileStmt(s);
    this.endScope();
    patchJump(this.chunk, skipCatch);
  }

  private compileEnum(stmt: EnumDeclaration): void {
    // Create enum as an object with named numeric values
    for (const member of stmt.members) {
      const keyIdx = addConstant(this.chunk, MK_STRING(member.name));
      emitPair(this.chunk, Op.CONST, keyIdx, this.line);
      const valIdx = addConstant(this.chunk, MK_NUMBER(member.value ?? 0));
      emitPair(this.chunk, Op.CONST, valIdx, this.line);
    }
    emitPair(this.chunk, Op.MAKE_OBJECT, stmt.members.length, this.line);
    const nameIdx = addConstant(this.chunk, MK_STRING(stmt.name));
    emitPair(this.chunk, Op.SET_GLOBAL, nameIdx, this.line);
    emit(this.chunk, Op.POP, this.line);
  }

  private compileClass(stmt: ClassDeclaration): void {
    // Store the class AST node as a constant so the VM can use it at runtime
    const classConst = addConstant(this.chunk, { __classAST: stmt } as unknown as RuntimeVal);
    emitPair(this.chunk, Op.CONST, classConst, this.line);
    const nameIdx = addConstant(this.chunk, MK_STRING(stmt.name));
    emitPair(this.chunk, Op.SET_GLOBAL, nameIdx, this.line);
    emit(this.chunk, Op.POP, this.line);
  }

  private emitLoop(loopStart: number): void {
    emit(this.chunk, Op.LOOP, this.line);
    const offset = this.chunk.code.length - loopStart + 2;
    emit(this.chunk, (offset >> 8) & 0xff, this.line);
    emit(this.chunk, offset & 0xff, this.line);
  }

  addLocal(name: string): void {
    this.locals.push({ name, depth: this.scopeDepth });
  }

  private resolveLocal(name: string): number {
    for (let i = this.locals.length - 1; i >= 0; i--) {
      if (this.locals[i].name === name) return i;
    }
    return -1;
  }

  private beginScope(): void { this.scopeDepth++; }

  private endScope(): void {
    this.scopeDepth--;
    while (this.locals.length > 0 && this.locals[this.locals.length - 1].depth > this.scopeDepth) {
      this.locals.pop();
      emit(this.chunk, Op.POP, this.line);
    }
  }
}

export function compileToBytecode(program: Program): CompiledFn {
  const compiler = new BcCompiler();
  return compiler.compile(program);
}

export function compileMethodBody(paramNames: string[], body: Stmt[]): CompiledFn {
  const compiler = new BcCompiler();
  compiler.scopeDepth = 1;
  for (const name of paramNames) compiler.addLocal(name);
  for (const stmt of body) compiler.compileStmt(stmt);
  emit(compiler.chunk, Op.NULL, 0);
  emit(compiler.chunk, Op.RETURN, 0);
  return {
    type: "compiled-fn",
    name: "<method>",
    arity: paramNames.length,
    localCount: compiler.locals.length,
    chunk: compiler.chunk,
  };
}
