// deno-lint-ignore-file no-explicit-any
import {
  ArrayLiteral,
  AssignmentExpr,
  BaseExpr,
  BassaltType,
  BinaryExpr,
  CallExpr,
  CastExpr,
  CharLiteral,
  ClassConstructor,
  ClassDeclaration,
  ClassField,
  ClassMethod,
  ClassProperty,
  ConditionalExpr,
  EnumDeclaration,
  EnumMember,
  Expr,
  ForEachStatement,
  ForStatement,
  FunctionDeclaration,
  Identifier,
  IfStatement,
  ImportStatement,
  InterfaceDeclaration,
  UsingStatement,
  InterfaceMethod,
  MemberExpr,
  NewExpr,
  NumericLiteral,
  NullLiteral,
  ObjectLiteral,
  Program,
  Property,
  ReturnStatement,
  Stmt,
  StringLiteral,
  SwitchCase,
  SwitchStatement,
  ThisExpr,
  TryCatchStatement,
  TypedParam,
  UnaryExpr,
  VarDeclaration,
  WhileStatement,
} from "./ast.ts";

import { Token, tokenize, TokenType } from "./lexer.ts";

export default class Parser {
  private tokens: Token[] = [];

  private not_eof(): boolean {
    return this.tokens[0].type != TokenType.EOF;
  }

  private at() {
    return this.tokens[0] as Token;
  }

  private eat() {
    const prev = this.tokens.shift() as Token;
    return prev;
  }

  private expect(type: TokenType, err: any) {
    const prev = this.tokens.shift() as Token;
    if (!prev || prev.type != type) {
      const line = prev?.line ?? this.at()?.line ?? "?";
      const got = prev ? `'${prev.value}'` : "end of file";
      console.error(`\x1b[31mSyntax Error [line ${line}]:\x1b[0m ${err}`);
      console.error(`  Got ${got} instead.`);
      Deno.exit(1);
    }
    return prev;
  }

  public produceAST(sourceCode: string): Program {
    this.tokens = tokenize(sourceCode);
    const program: Program = {
      kind: "Program",
      body: [],
    };

    while (this.not_eof()) {
      program.body.push(this.parse_stmt());
    }

    return program;
  }

  // ==================== STATEMENTS ====================

  private parse_stmt(): Stmt {
    switch (this.at().type) {
      case TokenType.Import:
        return this.parse_import();
      case TokenType.Using:
        return this.parse_using();
      case TokenType.Var:
      case TokenType.Const:
        return this.parse_var_declaration();
      case TokenType.Fn:
        return this.parse_fn_declaration();
      case TokenType.Coroutine:
        return this.parse_fn_declaration(true);
      case TokenType.Yield:
        return this.parse_yield();
      case TokenType.Return:
        return this.parse_return_statement();
      case TokenType.If:
        return this.parse_if_statement();
      case TokenType.While:
        return this.parse_while_statement();
      case TokenType.For:
        return this.parse_for_statement();
      case TokenType.Foreach:
        return this.parse_foreach_statement();
      case TokenType.Switch:
        return this.parse_switch_statement();
      case TokenType.Try:
        return this.parse_try_catch_statement();
      case TokenType.Enum:
        return this.parse_enum_declaration();
      case TokenType.Class:
        return this.parse_class_declaration(false);
      case TokenType.Abstract:
        return this.parse_abstract_class();
      case TokenType.Interface:
        return this.parse_interface_declaration();

      // Typed declarations: int x = 10, int[] arr = [1,2,3], etc.
      case TokenType.IntType:
      case TokenType.FloatType:
      case TokenType.DoubleType:
      case TokenType.StringType:
      case TokenType.CharType:
      case TokenType.BoolType:
        return this.parse_typed_declaration();

      default:
        // Class-typed declaration: ClassName varName, ClassName[] varName, or ClassName<Type> varName
        // Must NOT match array indexing: varName[expr]
        if (
          this.at().type == TokenType.Identifier &&
          this.tokens.length > 1 &&
          (this.tokens[1].type == TokenType.Identifier ||
           (this.tokens[1].type == TokenType.OpenBracket &&
            this.tokens.length > 2 &&
            this.tokens[2].type == TokenType.CloseBracket) ||
           this.tokens[1].type == TokenType.LessThan)
        ) {
          // Extra check for <: must be ClassName<Type> not comparison
          if (this.tokens[1].type == TokenType.LessThan) {
            if (this.is_generic_type_declaration()) {
              return this.parse_classtype_declaration();
            }
          } else {
            return this.parse_classtype_declaration();
          }
        }
        return this.parse_expr();
    }
  }

  // import "file.ba"
  private parse_import(): Stmt {
    this.eat(); // eat 'import'
    const path = this.expect(TokenType.String, "Expected file path string after 'import'.").value;
    return { kind: "ImportStatement", path } as ImportStatement;
  }

  // yield expr | yield
  private parse_yield(): Stmt {
    this.eat(); // eat 'yield'
    let value: Expr | undefined;
    if (this.not_eof() && this.at().type !== TokenType.CloseBrace && this.at().type !== TokenType.Semicolon) {
      value = this.parse_expr();
    }
    return { kind: "YieldStatement", value } as any;
  }

  // using System | using System.IO | using System.Collections
  private parse_using(): Stmt {
    this.eat(); // eat 'using'
    let ns = this.expect(TokenType.Identifier, "Expected namespace after 'using'.").value;
    while (this.at().type == TokenType.Dot) {
      this.eat(); // eat .
      ns += "." + this.expect(TokenType.Identifier, "Expected namespace part after '.'.").value;
    }
    return { kind: "UsingStatement", namespace: ns } as UsingStatement;
  }

  // ClassName var = expr | ClassName[] arr = [...] | ClassName<Type> var = ...
  private parse_classtype_declaration(): Stmt {
    let declaredType: BassaltType = this.eat().value; // eat class name as type
    // Generic type: ClassName<Type1, Type2>
    if (this.at().type == TokenType.LessThan) {
      this.eat(); // eat <
      let typeArgStr = declaredType + "<";
      typeArgStr += this.parse_type_arg();
      while (this.at().type == TokenType.Comma) {
        this.eat();
        typeArgStr += "," + this.parse_type_arg();
      }
      this.expect(TokenType.GreaterThan, "Expected '>' after generic type arguments.");
      typeArgStr += ">";
      declaredType = typeArgStr;
    }
    // Array type: ClassName[]
    while (
      this.at().type == TokenType.OpenBracket &&
      this.tokens.length > 1 &&
      this.tokens[1].type == TokenType.CloseBracket
    ) {
      this.eat(); this.eat();
      declaredType = declaredType + "[]";
    }
    const identifier = this.expect(TokenType.Identifier, "Expected variable name after class type.").value;

    if (this.at().type == TokenType.EOF || this.at().type != TokenType.Equals) {
      return { kind: "VarDeclaration", identifier, declaredType, constant: false } as VarDeclaration;
    }
    this.expect(TokenType.Equals, "Expected '=' in declaration.");
    const value = this.parse_expr();
    return { kind: "VarDeclaration", identifier, declaredType, constant: false, value } as VarDeclaration;
  }

  // int x = 10 | int[] arr = [1,2,3] | string name = "hello" | int x
  private parse_typed_declaration(): Stmt {
    const typeToken = this.eat();
    let declaredType: BassaltType = this.token_to_bassalt_type(typeToken.type);

    // Check for array type: int[] or int[][]
    while (
      this.at().type == TokenType.OpenBracket &&
      this.tokens.length > 1 &&
      this.tokens[1].type == TokenType.CloseBracket
    ) {
      this.eat(); // eat [
      this.eat(); // eat ]
      declaredType = declaredType + "[]";
    }

    const identifier = this.expect(
      TokenType.Identifier,
      `Expected identifier after type keyword '${typeToken.value}'.`,
    ).value;

    // Uninitialized: int x
    if (this.at().type == TokenType.EOF || this.at().type != TokenType.Equals) {
      if (this.at().type == TokenType.Semicolon) this.eat();
      return {
        kind: "VarDeclaration",
        identifier,
        declaredType,
        constant: false,
      } as VarDeclaration;
    }

    this.expect(TokenType.Equals, "Expected '=' in typed variable declaration.");
    const value = this.parse_expr();
    if (this.at().type == TokenType.Semicolon) this.eat();

    return {
      kind: "VarDeclaration",
      identifier,
      declaredType,
      constant: false,
      value,
    } as VarDeclaration;
  }

  // var ident | var ident = expr | const ident = expr
  private parse_var_declaration(): Stmt {
    const isConstant = this.eat().type == TokenType.Const;
    const identifier = this.expect(
      TokenType.Identifier,
      "Expected identifier name following var | const keywords.",
    ).value;

    if (
      this.at().type == TokenType.EOF ||
      this.at().type == TokenType.Semicolon
    ) {
      if (this.at().type == TokenType.Semicolon) this.eat();
      if (isConstant) {
        throw "Must assign value to constant expression. No value provided.";
      }
      return {
        kind: "VarDeclaration",
        identifier,
        declaredType: "var" as BassaltType,
        constant: false,
      } as VarDeclaration;
    }

    this.expect(TokenType.Equals, "Expected equals token following identifier in var declaration.");

    const declaration = {
      kind: "VarDeclaration",
      value: this.parse_expr(),
      identifier,
      declaredType: "var" as BassaltType,
      constant: isConstant,
    } as VarDeclaration;

    if (this.at().type == TokenType.Semicolon) this.eat();
    return declaration;
  }

  // fn name(type param, type param) returnType { body }
  private parse_fn_declaration(isCoroutine = false): Stmt {
    this.eat(); // eat fn/coroutine keyword
    const name = this.expect(
      TokenType.Identifier,
      "Expected function name following fn keyword.",
    ).value;

    this.expect(TokenType.OpenParen, "Expected '(' after function name.");
    const params = this.parse_typed_params();
    this.expect(TokenType.CloseParen, "Expected ')' after parameters.");

    let returnType: BassaltType = "void";
    if (this.is_type_keyword(this.at().type)) {
      returnType = this.parse_full_type();
    } else if (
      this.at().type == TokenType.Identifier &&
      this.at().value !== name &&
      this.tokens.length > 1 &&
      this.tokens[1].type == TokenType.OpenBrace
    ) {
      // Class-name return type: fn create() Person { ... }
      returnType = this.eat().value;
    }

    const body = this.parse_block();

    return {
      kind: "FunctionDeclaration",
      name,
      parameters: params,
      returnType,
      body,
      isCoroutine,
    } as FunctionDeclaration;
  }

  // return expr | return
  private parse_return_statement(): Stmt {
    this.eat(); // eat 'return'

    // Check if there's a value to return
    let value: Expr | undefined = undefined;
    if (
      this.not_eof() &&
      this.at().type !== TokenType.CloseBrace &&
      this.at().type !== TokenType.Semicolon
    ) {
      value = this.parse_expr();
    }
    if (this.at().type == TokenType.Semicolon) this.eat();

    return { kind: "ReturnStatement", value } as ReturnStatement;
  }

  // if (condition) { body } else if (cond) { body } else { body }
  private parse_if_statement(): Stmt {
    this.eat();
    this.expect(TokenType.OpenParen, "Expected '(' after 'if'.");
    const condition = this.parse_expr();
    this.expect(TokenType.CloseParen, "Expected ')' after if condition.");
    const consequent = this.parse_block();

    let alternate: IfStatement | Stmt[] | undefined = undefined;
    if (this.not_eof() && this.at().type == TokenType.Else) {
      this.eat();
      if (this.at().type == TokenType.If) {
        alternate = this.parse_if_statement() as IfStatement;
      } else {
        alternate = this.parse_block();
      }
    }

    return { kind: "IfStatement", condition, consequent, alternate } as IfStatement;
  }

  // while (condition) { body }
  private parse_while_statement(): Stmt {
    this.eat();
    this.expect(TokenType.OpenParen, "Expected '(' after 'while'.");
    const condition = this.parse_expr();
    this.expect(TokenType.CloseParen, "Expected ')' after while condition.");
    const body = this.parse_block();
    return { kind: "WhileStatement", condition, body } as WhileStatement;
  }

  // for (init, condition, update) { body }
  private parse_for_statement(): Stmt {
    this.eat();
    this.expect(TokenType.OpenParen, "Expected '(' after 'for'.");

    let init: Stmt;
    if (this.is_type_keyword(this.at().type)) {
      init = this.parse_typed_declaration();
    } else if (this.at().type == TokenType.Var) {
      init = this.parse_var_declaration();
    } else {
      init = this.parse_expr();
    }

    this.expect(TokenType.Comma, "Expected ',' after for-loop initializer.");
    const condition = this.parse_expr();
    this.expect(TokenType.Comma, "Expected ',' after for-loop condition.");
    const update = this.parse_expr();
    this.expect(TokenType.CloseParen, "Expected ')' after for-loop clauses.");
    const body = this.parse_block();

    return { kind: "ForStatement", init, condition, update, body } as ForStatement;
  }

  // foreach (type name in expr) { body }
  private parse_foreach_statement(): Stmt {
    this.eat(); // eat 'foreach'
    this.expect(TokenType.OpenParen, "Expected '(' after 'foreach'.");

    let varType: BassaltType = "var";
    if (this.is_type_keyword(this.at().type)) {
      varType = this.token_to_bassalt_type(this.eat().type);
      while (
        this.at().type == TokenType.OpenBracket &&
        this.tokens.length > 1 &&
        this.tokens[1].type == TokenType.CloseBracket
      ) {
        this.eat(); this.eat();
        varType = varType + "[]";
      }
    } else if (this.at().type == TokenType.Var) {
      this.eat();
      varType = "var";
    }

    const varName = this.expect(TokenType.Identifier, "Expected variable name in foreach.").value;
    this.expect(TokenType.In, "Expected 'in' keyword in foreach.");
    const iterable = this.parse_expr();
    this.expect(TokenType.CloseParen, "Expected ')' after foreach.");
    const body = this.parse_block();

    return { kind: "ForEachStatement", varType, varName, iterable, body } as ForEachStatement;
  }

  // switch (expr) { case val: { body } default: { body } }
  private parse_switch_statement(): Stmt {
    this.eat();
    this.expect(TokenType.OpenParen, "Expected '(' after 'switch'.");
    const discriminant = this.parse_expr();
    this.expect(TokenType.CloseParen, "Expected ')' after switch expression.");
    this.expect(TokenType.OpenBrace, "Expected '{' to begin switch body.");
    const cases: SwitchCase[] = [];

    while (this.not_eof() && this.at().type !== TokenType.CloseBrace) {
      if (this.at().type == TokenType.Case) {
        this.eat();
        const test = this.parse_expr();
        this.expect(TokenType.Colon, "Expected ':' after case value.");
        const body = this.parse_block();
        cases.push({ test, body });
      } else if (this.at().type == TokenType.Default) {
        this.eat();
        this.expect(TokenType.Colon, "Expected ':' after 'default'.");
        const body = this.parse_block();
        cases.push({ test: null, body });
      } else {
        throw "Expected 'case' or 'default' inside switch statement.";
      }
    }

    this.expect(TokenType.CloseBrace, "Expected '}' to close switch body.");
    return { kind: "SwitchStatement", discriminant, cases } as SwitchStatement;
  }

  // try { body } catch (param) { body }
  private parse_try_catch_statement(): Stmt {
    this.eat(); // eat 'try'
    const tryBody = this.parse_block();

    this.expect(TokenType.Catch, "Expected 'catch' after try block.");
    this.expect(TokenType.OpenParen, "Expected '(' after 'catch'.");
    const catchParam = this.expect(TokenType.Identifier, "Expected catch parameter name.").value;
    this.expect(TokenType.CloseParen, "Expected ')' after catch parameter.");
    const catchBody = this.parse_block();

    return { kind: "TryCatchStatement", tryBody, catchParam, catchBody } as TryCatchStatement;
  }

  // enum Name { Member1, Member2 = 5, Member3 }
  private parse_enum_declaration(): Stmt {
    this.eat(); // eat 'enum'
    const name = this.expect(TokenType.Identifier, "Expected enum name.").value;

    this.expect(TokenType.OpenBrace, "Expected '{' after enum name.");
    const members: EnumMember[] = [];
    let autoValue = 0;

    while (this.not_eof() && this.at().type !== TokenType.CloseBrace) {
      const memberName = this.expect(TokenType.Identifier, "Expected enum member name.").value;

      if (this.at().type == TokenType.Equals) {
        this.eat();
        const val = this.expect(TokenType.Number, "Expected numeric value for enum member.");
        autoValue = parseInt(val.value);
        members.push({ name: memberName, value: autoValue });
        autoValue++;
      } else {
        members.push({ name: memberName, value: autoValue });
        autoValue++;
      }

      if (this.at().type == TokenType.Comma) {
        this.eat();
      }
    }

    this.expect(TokenType.CloseBrace, "Expected '}' to close enum.");
    return { kind: "EnumDeclaration", name, members } as EnumDeclaration;
  }

  // { stmt1 stmt2 ... }
  private parse_block(): Stmt[] {
    this.expect(TokenType.OpenBrace, "Expected '{' to begin block.");
    const body: Stmt[] = [];
    while (this.not_eof() && this.at().type !== TokenType.CloseBrace) {
      body.push(this.parse_stmt());
    }
    this.expect(TokenType.CloseBrace, "Expected '}' to close block.");
    return body;
  }

  // ==================== EXPRESSIONS ====================

  // Precedence (lowest to highest):
  // Assignment -> Conditional(?) -> LogicalOr -> LogicalAnd ->
  // Equality -> Comparison -> Additive -> Multiplicative ->
  // Unary -> CallMember -> Member -> Primary

  private parse_expr(): Expr {
    return this.parse_assignment_expr();
  }

  // x = value
  private parse_assignment_expr(): Expr {
    const left = this.parse_conditional_expr();

    if (this.at().type == TokenType.Equals) {
      this.eat();
      const value = this.parse_assignment_expr();
      return { value, assigne: left, kind: "AssignmentExpr" } as AssignmentExpr;
    }

    return left;
  }

  // condition ? consequent : alternate
  private parse_conditional_expr(): Expr {
    const condition = this.parse_logical_or_expr();

    if (this.at().type == TokenType.QuestionMark) {
      this.eat(); // eat ?
      const consequent = this.parse_expr();
      this.expect(TokenType.Colon, "Expected ':' in ternary expression.");
      const alternate = this.parse_conditional_expr();
      return {
        kind: "ConditionalExpr",
        condition,
        consequent,
        alternate,
      } as ConditionalExpr;
    }

    return condition;
  }

  // ||
  private parse_logical_or_expr(): Expr {
    let left = this.parse_logical_and_expr();
    while (this.at().type == TokenType.Or) {
      const operator = this.eat().value;
      const right = this.parse_logical_and_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // &&
  private parse_logical_and_expr(): Expr {
    let left = this.parse_bitwise_or_expr();
    while (this.at().type == TokenType.And) {
      const operator = this.eat().value;
      const right = this.parse_bitwise_or_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // | (bitwise)
  private parse_bitwise_or_expr(): Expr {
    let left = this.parse_bitwise_xor_expr();
    while (this.at().type == TokenType.BitwiseOr) {
      const operator = this.eat().value;
      const right = this.parse_bitwise_xor_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // ^ (bitwise)
  private parse_bitwise_xor_expr(): Expr {
    let left = this.parse_bitwise_and_expr();
    while (this.at().type == TokenType.BitwiseXor) {
      const operator = this.eat().value;
      const right = this.parse_bitwise_and_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // & (bitwise)
  private parse_bitwise_and_expr(): Expr {
    let left = this.parse_equality_expr();
    while (this.at().type == TokenType.BitwiseAnd) {
      const operator = this.eat().value;
      const right = this.parse_equality_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // == !=
  private parse_equality_expr(): Expr {
    let left = this.parse_comparison_expr();
    while (
      this.at().type == TokenType.EqualsEquals ||
      this.at().type == TokenType.NotEquals
    ) {
      const operator = this.eat().value;
      const right = this.parse_comparison_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // < > <= >=
  private parse_comparison_expr(): Expr {
    let left = this.parse_shift_expr();
    while (
      this.at().type == TokenType.LessThan ||
      this.at().type == TokenType.GreaterThan ||
      this.at().type == TokenType.LessEquals ||
      this.at().type == TokenType.GreaterEquals
    ) {
      const operator = this.eat().value;
      const right = this.parse_additive_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // << >>
  private parse_shift_expr(): Expr {
    let left = this.parse_additive_expr();
    while (this.at().type == TokenType.ShiftLeft || this.at().type == TokenType.ShiftRight) {
      const operator = this.eat().value;
      const right = this.parse_additive_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // + -
  private parse_additive_expr(): Expr {
    let left = this.parse_multiplicitave_expr();
    while (this.at().value == "+" || this.at().value == "-") {
      const operator = this.eat().value;
      const right = this.parse_multiplicitave_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // * / %
  private parse_multiplicitave_expr(): Expr {
    let left = this.parse_unary_expr();
    while (
      this.at().value == "/" || this.at().value == "*" ||
      this.at().value == "%"
    ) {
      const operator = this.eat().value;
      const right = this.parse_unary_expr();
      left = { kind: "BinaryExpr", left, right, operator } as BinaryExpr;
    }
    return left;
  }

  // ! and (type)expr cast
  private parse_unary_expr(): Expr {
    // Logical NOT
    if (this.at().type == TokenType.Not) {
      const operator = this.eat().value;
      const operand = this.parse_unary_expr();
      return { kind: "UnaryExpr", operator, operand } as UnaryExpr;
    }
    // Bitwise NOT: ~expr
    if (this.at().type == TokenType.BitwiseNot) {
      this.eat();
      const operand = this.parse_unary_expr();
      return { kind: "UnaryExpr", operator: "~", operand } as UnaryExpr;
    }
    // Unary minus: -expr
    if (this.at().type == TokenType.BinaryOperator && this.at().value == "-") {
      this.eat();
      const operand = this.parse_unary_expr();
      return { kind: "UnaryExpr", operator: "-", operand } as UnaryExpr;
    }

    if (this.at().type == TokenType.OpenParen && this.is_cast_expression()) {
      this.eat();
      const typeToken = this.eat();
      const targetType = this.token_to_bassalt_type(typeToken.type);
      this.expect(TokenType.CloseParen, "Expected ')' after cast type.");
      const operand = this.parse_unary_expr();
      return { kind: "CastExpr", targetType, operand } as CastExpr;
    }

    return this.parse_call_member_expr();
  }

  private is_cast_expression(): boolean {
    if (this.tokens.length < 3) return false;
    const nextToken = this.tokens[1];
    const afterThat = this.tokens[2];
    return (
      this.is_type_keyword(nextToken.type) &&
      afterThat.type == TokenType.CloseParen
    );
  }

  // foo.bar() | foo() — with chaining support for method calls after member access
  private parse_call_member_expr(): Expr {
    let expr = this.parse_member_expr();

    // Handle call, then allow further member access and calls: arr.push(1).length
    while (this.at().type == TokenType.OpenParen || this.at().type == TokenType.Dot || this.at().type == TokenType.OpenBracket) {
      if (this.at().type == TokenType.OpenParen) {
        expr = {
          kind: "CallExpr",
          caller: expr,
          args: this.parse_args(),
        } as CallExpr;
      } else {
        // More member access after a call
        expr = this.parse_member_chain(expr);
      }
    }

    return expr;
  }

  // Continue member access from an existing expression
  private parse_member_chain(object: Expr): Expr {
    while (
      this.at().type == TokenType.Dot ||
      this.at().type == TokenType.OpenBracket
    ) {
      const operator = this.eat();
      let property: Expr;
      let computed: boolean;

      if (operator.type == TokenType.Dot) {
        computed = false;
        property = { kind: "Identifier", symbol: this.expect(TokenType.Identifier, "Expected property name after '.'.").value } as Identifier;
      } else {
        computed = true;
        property = this.parse_expr();
        this.expect(TokenType.CloseBracket, "Missing closing bracket in computed value.");
      }

      object = { kind: "MemberExpr", object, property, computed } as MemberExpr;
    }
    return object;
  }

  // (arg1, arg2, ...)
  private parse_args(): Expr[] {
    this.expect(TokenType.OpenParen, "Expected open parenthesis.");
    const args = this.at().type == TokenType.CloseParen
      ? []
      : this.parse_arguments_list();
    this.expect(TokenType.CloseParen, "Missing closing parenthesis inside arguments list.");
    return args;
  }

  private parse_arguments_list(): Expr[] {
    const args = [this.parse_assignment_expr()];
    while (this.at().type == TokenType.Comma && this.eat()) {
      args.push(this.parse_assignment_expr());
    }
    return args;
  }

  // obj.prop | obj[expr]
  private parse_member_expr(): Expr {
    let object = this.parse_primary_expr();

    while (
      this.at().type == TokenType.Dot ||
      this.at().type == TokenType.OpenBracket
    ) {
      const operator = this.eat();
      let property: Expr;
      let computed: boolean;

      if (operator.type == TokenType.Dot) {
        computed = false;
        property = { kind: "Identifier", symbol: this.expect(TokenType.Identifier, "Expected property name after '.'.").value } as Identifier;
      } else {
        computed = true;
        property = this.parse_expr();
        this.expect(TokenType.CloseBracket, "Missing closing bracket in computed value.");
      }

      object = { kind: "MemberExpr", object, property, computed } as MemberExpr;
    }

    return object;
  }

  // Literals, identifiers, grouped expressions, object/array literals
  private parse_primary_expr(): Expr {
    const tk = this.at().type;

    switch (tk) {
      case TokenType.Identifier:
        return { kind: "Identifier", symbol: this.eat().value } as Identifier;

      case TokenType.Null:
        this.eat();
        return { kind: "NullLiteral", value: null } as NullLiteral;

      case TokenType.Number:
        return { kind: "NumericLiteral", value: parseFloat(this.eat().value) } as NumericLiteral;

      case TokenType.String:
        return { kind: "StringLiteral", value: this.eat().value } as StringLiteral;

      case TokenType.Char:
        return { kind: "CharLiteral", value: this.eat().value } as CharLiteral;

      // Lambda or grouped expression
      case TokenType.OpenParen: {
        if (this.is_lambda()) return this.parse_lambda();
        this.eat();
        const value = this.parse_expr();
        this.expect(TokenType.CloseParen, "Expected closing parenthesis.");
        return value;
      }

      // Array literal: [expr, expr, ...]
      case TokenType.OpenBracket:
        return this.parse_array_literal();

      // Object literal: { key: val, ... }
      case TokenType.OpenBrace:
        return this.parse_object_expr();

      // this
      case TokenType.This:
        this.eat();
        return { kind: "ThisExpr" } as ThisExpr;

      // base (for parent class access)
      case TokenType.Base:
        this.eat();
        return { kind: "BaseExpr" } as BaseExpr;

      // new ClassName(args)
      case TokenType.New:
        return this.parse_new_expr();

      default: {
        const t = this.at();
        console.error(`\x1b[31mSyntax Error [line ${t.line}]:\x1b[0m Unexpected token '${t.value}'.`);
        console.error(`  Expected an expression (number, string, identifier, '(', '[', etc.).`);
        Deno.exit(1);
      }
    }
  }

  // [expr, expr, ...]
  private parse_array_literal(): Expr {
    this.eat(); // eat [
    const elements: Expr[] = [];

    while (this.not_eof() && this.at().type !== TokenType.CloseBracket) {
      elements.push(this.parse_expr());
      if (this.at().type == TokenType.Comma) {
        this.eat();
      }
    }

    this.expect(TokenType.CloseBracket, "Expected ']' to close array literal.");
    return { kind: "ArrayLiteral", elements } as ArrayLiteral;
  }

  // { key: val, key2: val2 }
  private parse_object_expr(): Expr {
    this.eat();
    const properties = new Array<Property>();

    while (this.not_eof() && this.at().type != TokenType.CloseBrace) {
      const key = this.expect(TokenType.Identifier, "Object literal key expected.").value;

      if (this.at().type == TokenType.Comma) {
        this.eat();
        properties.push({ key, kind: "Property" } as Property);
        continue;
      } else if (this.at().type == TokenType.CloseBrace) {
        properties.push({ key, kind: "Property" } as Property);
        continue;
      }

      this.expect(TokenType.Colon, "Missing colon following identifier in ObjectExpr.");
      const value = this.parse_expr();
      properties.push({ kind: "Property", value, key } as Property);
      if (this.at().type != TokenType.CloseBrace) {
        this.expect(TokenType.Comma, "Expected comma or closing bracket following property.");
      }
    }

    this.expect(TokenType.CloseBrace, "Object literal missing closing brace.");
    return { kind: "ObjectLiteral", properties } as ObjectLiteral;
  }

  // new ClassName(args) or new ClassName<Type>(args)
  private parse_new_expr(): Expr {
    this.eat(); // eat 'new'
    const className = this.expect(
      TokenType.Identifier,
      "Expected class name after 'new'.",
    ).value;

    // Parse generic type args: <Type1, Type2>
    const typeArgs: BassaltType[] = [];
    if (this.at().type == TokenType.LessThan) {
      this.eat(); // eat <
      typeArgs.push(this.parse_type_arg());
      while (this.at().type == TokenType.Comma) {
        this.eat();
        typeArgs.push(this.parse_type_arg());
      }
      this.expect(TokenType.GreaterThan, "Expected '>' after generic type arguments.");
    }

    this.expect(TokenType.OpenParen, "Expected '(' after class name in new expression.");
    const args = this.at().type == TokenType.CloseParen
      ? []
      : this.parse_arguments_list();
    this.expect(TokenType.CloseParen, "Expected ')' after constructor arguments.");

    return { kind: "NewExpr", className, typeArgs, args } as NewExpr;
  }

  // Parse a type argument (keyword type or identifier for class/generic)
  private parse_type_arg(): BassaltType {
    if (this.is_type_keyword(this.at().type)) {
      return this.parse_full_type();
    }
    // Class name type
    let type = this.expect(TokenType.Identifier, "Expected type name.").value;
    // Array type: ClassName[]
    while (
      this.at().type == TokenType.OpenBracket &&
      this.tokens.length > 1 &&
      this.tokens[1].type == TokenType.CloseBracket
    ) {
      this.eat(); this.eat();
      type = type + "[]";
    }
    return type;
  }

  // abstract class Name ...
  private parse_abstract_class(): Stmt {
    this.eat(); // eat 'abstract'
    if (this.at().type !== TokenType.Class) {
      throw "Expected 'class' after 'abstract'.";
    }
    return this.parse_class_declaration(true);
  }

  // class Name<T> extends Parent implements IFace1, IFace2 { ... }
  private parse_class_declaration(isAbstract: boolean): Stmt {
    this.eat(); // eat 'class'
    const name = this.expect(TokenType.Identifier, "Expected class name.").value;

    // Type parameters: <T, U>
    const typeParams: string[] = [];
    if (this.at().type == TokenType.LessThan) {
      this.eat();
      typeParams.push(this.expect(TokenType.Identifier, "Expected type parameter name.").value);
      while (this.at().type == TokenType.Comma) {
        this.eat();
        typeParams.push(this.expect(TokenType.Identifier, "Expected type parameter name.").value);
      }
      this.expect(TokenType.GreaterThan, "Expected '>' after type parameters.");
    }

    // extends ParentClass
    let parentClass: string | undefined;
    if (this.at().type == TokenType.Extends) {
      this.eat();
      parentClass = this.expect(TokenType.Identifier, "Expected parent class name after 'extends'.").value;
    }

    // implements Interface1, Interface2
    const interfaces: string[] = [];
    if (this.at().type == TokenType.Implements) {
      this.eat();
      interfaces.push(this.expect(TokenType.Identifier, "Expected interface name after 'implements'.").value);
      while (this.at().type == TokenType.Comma) {
        this.eat();
        interfaces.push(this.expect(TokenType.Identifier, "Expected interface name.").value);
      }
    }

    this.expect(TokenType.OpenBrace, "Expected '{' after class declaration.");

    const fields: ClassField[] = [];
    const constructors: ClassConstructor[] = [];
    const methods: ClassMethod[] = [];
    const properties: ClassProperty[] = [];

    while (this.not_eof() && this.at().type !== TokenType.CloseBrace) {
      let isStatic = false;
      let isOverride = false;
      let memberIsAbstract = false;

      // Modifiers: static, override, abstract
      while (
        this.at().type == TokenType.Static ||
        this.at().type == TokenType.Override ||
        this.at().type == TokenType.Abstract
      ) {
        if (this.at().type == TokenType.Static) { this.eat(); isStatic = true; }
        else if (this.at().type == TokenType.Override) { this.eat(); isOverride = true; }
        else if (this.at().type == TokenType.Abstract) { this.eat(); memberIsAbstract = true; }
      }

      // Method: [modifiers] fn name(params) retType { body }
      if (this.at().type == TokenType.Fn) {
        this.eat();
        const methodName = this.expect(TokenType.Identifier, "Expected method name.").value;
        this.expect(TokenType.OpenParen, "Expected '(' after method name.");

        // Check for params keyword on last parameter
        const params = this.parse_typed_params_with_params();
        const hasParamsKeyword = params.length > 0 && (params as any)._hasParams === true;

        this.expect(TokenType.CloseParen, "Expected ')' after method parameters.");

        let returnType: BassaltType = "void";
        if (this.at().type == TokenType.Var) {
          this.eat(); returnType = "var";
        } else if (this.is_type_keyword(this.at().type)) {
          returnType = this.parse_full_type();
        } else if (
          this.at().type == TokenType.Identifier &&
          this.tokens.length > 1 &&
          this.tokens[1].type == TokenType.OpenBrace
        ) {
          returnType = this.eat().value;
        }

        // Abstract methods have no body
        let body: Stmt[] = [];
        if (memberIsAbstract) {
          // no body
        } else {
          body = this.parse_block();
        }

        methods.push({
          name: methodName, params, returnType, body,
          isStatic, isAbstract: memberIsAbstract, isOverride, isParams: hasParamsKeyword,
        });
      }
      // Constructor: ClassName(params) { body }
      else if (
        !isStatic &&
        this.at().type == TokenType.Identifier &&
        this.at().value == name &&
        this.tokens.length > 1 &&
        this.tokens[1].type == TokenType.OpenParen
      ) {
        this.eat();
        this.expect(TokenType.OpenParen, "Expected '(' after constructor name.");
        const params = this.parse_typed_params();
        this.expect(TokenType.CloseParen, "Expected ')' after constructor parameters.");
        const body = this.parse_block();
        constructors.push({ params, body });
      }
      // Field or Property: type name ... (including 'var' for type-inferred fields)
      else if (this.is_type_keyword(this.at().type) || this.at().type == TokenType.Var) {
        if (this.at().type == TokenType.Var) {
          this.eat(); // eat var
          const fieldName = this.expect(TokenType.Identifier, "Expected field name after 'var'.").value;
          let defaultValue: Expr | undefined;
          if (this.at().type == TokenType.Equals) {
            this.eat();
            defaultValue = this.parse_expr();
          }
          fields.push({ name: fieldName, type: "var", defaultValue, isStatic });
        } else {
          this.parse_class_field_or_property(fields, properties, isStatic);
        }
      }
      // Field with class-type name
      else if (
        this.at().type == TokenType.Identifier &&
        this.tokens.length > 1 &&
        this.tokens[1].type == TokenType.Identifier
      ) {
        const fieldType = this.eat().value;
        const fieldName = this.expect(TokenType.Identifier, "Expected field name.").value;
        let defaultValue: Expr | undefined;
        if (this.at().type == TokenType.Equals) {
          this.eat();
          defaultValue = this.parse_expr();
        }
        fields.push({ name: fieldName, type: fieldType, defaultValue, isStatic });
      }
      else {
        throw `Syntax Error [line ${this.at().line}]: Unexpected token '${this.at().value}' in class body. Expected a field, method (fn), or constructor.`;
      }
    }

    this.expect(TokenType.CloseBrace, "Expected '}' to close class.");
    return {
      kind: "ClassDeclaration", name, isAbstract, typeParams, parentClass, interfaces,
      fields, constructors, methods, properties,
    } as ClassDeclaration;
  }

  // Parse field or property inside a class
  private parse_class_field_or_property(
    fields: ClassField[], properties: ClassProperty[], isStatic: boolean,
  ): void {
    const fieldType = this.parse_full_type();
    const fieldName = this.expect(TokenType.Identifier, "Expected field/property name.").value;

    // Property: type Name { get/set }
    if (this.at().type == TokenType.OpenBrace) {
      this.eat();
      let getter: Stmt[] | undefined;
      let setter: Stmt[] | undefined;
      let isAuto = true;

      while (this.not_eof() && this.at().type !== TokenType.CloseBrace) {
        if (this.at().type == TokenType.Get) {
          this.eat();
          if (this.at().type == TokenType.OpenBrace) {
            getter = this.parse_block();
            isAuto = false;
          } else {
            getter = [];
          }
        } else if (this.at().type == TokenType.Set) {
          this.eat();
          if (this.at().type == TokenType.OpenBrace) {
            setter = this.parse_block();
            isAuto = false;
          } else {
            setter = [];
          }
        } else {
          throw `Syntax Error [line ${this.at().line}]: Unexpected token '${this.at().value}' in property. Expected 'get' or 'set'.`;
        }
      }
      this.expect(TokenType.CloseBrace, "Expected '}' to close property.");
      properties.push({ name: fieldName, type: fieldType, getter, setter, isAuto });
    }
    // Field: type name = value | type name
    else {
      let defaultValue: Expr | undefined;
      if (this.at().type == TokenType.Equals) {
        this.eat();
        defaultValue = this.parse_expr();
      }
      fields.push({ name: fieldName, type: fieldType, defaultValue, isStatic });
    }
  }

  // interface IName { fn method() returnType ... }
  private parse_interface_declaration(): Stmt {
    this.eat(); // eat 'interface'
    const name = this.expect(TokenType.Identifier, "Expected interface name.").value;
    this.expect(TokenType.OpenBrace, "Expected '{' after interface name.");

    const methods: InterfaceMethod[] = [];
    while (this.not_eof() && this.at().type !== TokenType.CloseBrace) {
      this.expect(TokenType.Fn, "Expected 'fn' in interface method declaration.");
      const methodName = this.expect(TokenType.Identifier, "Expected method name.").value;
      this.expect(TokenType.OpenParen, "Expected '(' after method name.");
      const params = this.parse_typed_params();
      this.expect(TokenType.CloseParen, "Expected ')' after method parameters.");

      let returnType: BassaltType = "void";
      if (this.is_type_keyword(this.at().type)) {
        returnType = this.parse_full_type();
      } else if (
        this.at().type == TokenType.Identifier &&
        this.tokens.length > 1 &&
        (this.tokens[1].type == TokenType.Fn || this.tokens[1].type == TokenType.CloseBrace)
      ) {
        returnType = this.eat().value;
      }

      methods.push({ name: methodName, params, returnType });
    }

    this.expect(TokenType.CloseBrace, "Expected '}' to close interface.");
    return { kind: "InterfaceDeclaration", name, methods } as InterfaceDeclaration;
  }

  // Parse params with potential `params` keyword on last param
  private parse_typed_params_with_params(): TypedParam[] {
    const params: TypedParam[] = [];
    let hasParams = false;
    while (this.at().type !== TokenType.CloseParen && this.not_eof()) {
      if (params.length > 0) {
        this.expect(TokenType.Comma, "Expected ',' between parameters.");
      }
      // Check for params keyword
      if (this.at().type == TokenType.Params) {
        this.eat();
        hasParams = true;
      }
      let paramType: BassaltType = "var";
      if (this.at().type == TokenType.Var) {
        this.eat(); paramType = "var";
      } else if (this.is_type_keyword(this.at().type)) {
        paramType = this.parse_full_type();
      } else if (
        this.at().type == TokenType.Identifier &&
        this.tokens.length > 1 &&
        (this.tokens[1].type == TokenType.Identifier ||
         this.tokens[1].type == TokenType.OpenBracket)
      ) {
        paramType = this.eat().value;
        while (
          this.at().type == TokenType.OpenBracket &&
          this.tokens.length > 1 &&
          this.tokens[1].type == TokenType.CloseBracket
        ) {
          this.eat(); this.eat();
          paramType = paramType + "[]";
        }
      }
      const paramName = this.expect(TokenType.Identifier, "Expected parameter name.").value;
      params.push({ name: paramName, type: paramType });
    }
    // Attach _hasParams flag
    // deno-lint-ignore no-explicit-any
    (params as any)._hasParams = hasParams;
    return params;
  }

  // Parse comma-separated typed parameters (shared by fn and class)
  private parse_typed_params(): TypedParam[] {
    const params: TypedParam[] = [];
    while (this.at().type !== TokenType.CloseParen && this.not_eof()) {
      if (params.length > 0) {
        this.expect(TokenType.Comma, "Expected ',' between parameters.");
      }
      let paramType: BassaltType = "var";
      if (this.at().type == TokenType.Var) {
        this.eat(); paramType = "var";
      } else if (this.is_type_keyword(this.at().type)) {
        paramType = this.parse_full_type();
      } else if (
        this.at().type == TokenType.Identifier &&
        this.tokens.length > 1 &&
        (this.tokens[1].type == TokenType.Identifier ||
         this.tokens[1].type == TokenType.OpenBracket)
      ) {
        paramType = this.eat().value;
        while (
          this.at().type == TokenType.OpenBracket &&
          this.tokens.length > 1 &&
          this.tokens[1].type == TokenType.CloseBracket
        ) {
          this.eat(); this.eat();
          paramType = paramType + "[]";
        }
      }
      const paramName = this.expect(TokenType.Identifier, "Expected parameter name.").value;
      params.push({ name: paramName, type: paramType });
    }
    return params;
  }

  // Parse a full type including array brackets: int, int[], string[][], etc.
  private parse_full_type(): BassaltType {
    let type = this.token_to_bassalt_type(this.eat().type);
    while (
      this.at().type == TokenType.OpenBracket &&
      this.tokens.length > 1 &&
      this.tokens[1].type == TokenType.CloseBracket
    ) {
      this.eat(); this.eat();
      type = type + "[]";
    }
    return type;
  }

  // ==================== HELPERS ====================

  // Check if Identifier<...> is a generic type declaration (not a comparison)
  // Looks ahead: Identifier < (TypeKeyword|Identifier) [,...]  > Identifier
  // Check if current ( starts a lambda: () =>, (x) =>, (x, y) =>
  private is_lambda(): boolean {
    let i = 1; // skip (
    let depth = 1;
    while (i < this.tokens.length && depth > 0) {
      if (this.tokens[i].type == TokenType.OpenParen) depth++;
      else if (this.tokens[i].type == TokenType.CloseParen) depth--;
      if (depth === 0) {
        return i + 1 < this.tokens.length && this.tokens[i + 1].type == TokenType.Arrow;
      }
      i++;
    }
    return false;
  }

  // (params) => expr  or  (params) => { body }
  private parse_lambda(): Expr {
    this.eat(); // eat (
    const params: string[] = [];
    while (this.at().type !== TokenType.CloseParen && this.not_eof()) {
      if (params.length > 0) this.expect(TokenType.Comma, "Expected ',' between lambda parameters.");
      // Skip type annotations if present
      if (this.is_type_keyword(this.at().type)) this.eat();
      else if (this.at().type == TokenType.Var) this.eat();
      params.push(this.expect(TokenType.Identifier, "Expected parameter name.").value);
    }
    this.expect(TokenType.CloseParen, "Expected ')' after lambda parameters.");
    this.expect(TokenType.Arrow, "Expected '=>' after lambda parameters.");

    // Body: single expression or block
    if (this.at().type == TokenType.OpenBrace) {
      const body = this.parse_block();
      return { kind: "LambdaExpr", params, body } as any;
    } else {
      const body = this.parse_expr();
      return { kind: "LambdaExpr", params, body } as any;
    }
  }

  private is_generic_type_declaration(): boolean {
    let i = 2; // start after Identifier and <
    let depth = 1;
    while (i < this.tokens.length && depth > 0) {
      if (this.tokens[i].type == TokenType.LessThan) depth++;
      else if (this.tokens[i].type == TokenType.GreaterThan) depth--;
      if (depth === 0) {
        // After >, expect an Identifier (the variable name)
        return i + 1 < this.tokens.length &&
          this.tokens[i + 1].type == TokenType.Identifier;
      }
      i++;
    }
    return false;
  }

  private is_type_keyword(tt: TokenType): boolean {
    return (
      tt == TokenType.IntType || tt == TokenType.FloatType ||
      tt == TokenType.DoubleType || tt == TokenType.StringType ||
      tt == TokenType.CharType || tt == TokenType.BoolType ||
      tt == TokenType.VoidType
    );
  }

  private token_to_bassalt_type(tt: TokenType): BassaltType {
    switch (tt) {
      case TokenType.IntType: return "int";
      case TokenType.FloatType: return "float";
      case TokenType.DoubleType: return "double";
      case TokenType.StringType: return "string";
      case TokenType.CharType: return "char";
      case TokenType.BoolType: return "bool";
      case TokenType.VoidType: return "void";
      case TokenType.Var: return "var";
      default: throw `Invalid type token: ${tt}`;
    }
  }
}
