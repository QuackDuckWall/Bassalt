import {
  ArrayVal,
  BooleanVal,
  CharVal,
  ClassVal,
  FunctionVal,
  InstanceVal,
  ListVal,
  MK_ARRAY,
  MK_BOOL,
  MK_CHAR,
  MK_LIST,
  MK_NULL,
  MK_NUMBER,
  MK_STRING,
  NativeFnVal,
  NumberVal,
  ObjectVal,
  ReturnSignal,
  RuntimeVal,
  StringVal,
  ThreadVal,
} from "./values.ts";
import {
  ArrayLiteral,
  AssignmentExpr,
  BassaltType,
  BinaryExpr,
  CallExpr,
  CastExpr,
  CharLiteral,
  ClassDeclaration,
  ClassMethod,
  ConditionalExpr,
  EnumDeclaration,
  ForEachStatement,
  ForStatement,
  FunctionDeclaration,
  Identifier,
  IfStatement,
  InterfaceDeclaration,
  MemberExpr,
  NewExpr,
  NumericLiteral,
  ObjectLiteral,
  Program,
  ReturnStatement,
  Stmt,
  StringLiteral,
  SwitchStatement,
  TryCatchStatement,
  UnaryExpr,
  VarDeclaration,
  WhileStatement,
} from "../Frontend/ast.ts";
import Environment from "./environment.ts";

// ==================== HELPERS ====================

function is_truthy(val: RuntimeVal): boolean {
  switch (val.type) {
    case "boolean": return (val as BooleanVal).value;
    case "number": return (val as NumberVal).value !== 0;
    case "string": return (val as StringVal).value !== "";
    case "null": return false;
    default: return true;
  }
}

function get_string_value(val: RuntimeVal): string {
  switch (val.type) {
    case "string": return (val as StringVal).value;
    case "number": return String((val as NumberVal).value);
    case "boolean": return String((val as BooleanVal).value);
    case "char": return (val as CharVal).value;
    case "null": return "null";
    case "array": return "[" + (val as ArrayVal).elements.map(get_string_value).join(", ") + "]";
    case "list": return "List[" + (val as ListVal).elements.map(get_string_value).join(", ") + "]";
    case "thread": return `Thread(${(val as ThreadVal).name}, completed=${(val as ThreadVal).completed})`;
    case "instance": {
      const inst = val as InstanceVal;
      const toStr = inst.classRef.methods.find(
        (m) => m.name === "toString" && !m.isStatic && m.params.length === 0,
      );
      if (toStr) {
        const scope = new Environment(undefined);
        scope.declareVar("this", inst, true);
        for (const [k, v] of inst.properties) {
          scope.declareVar(k, v, false);
        }
        let result: RuntimeVal = MK_NULL();
        try {
          for (const stmt of toStr.body) {
            result = evaluate(stmt, scope);
          }
        } catch (e) {
          if (e instanceof ReturnSignal) return get_string_value(e.value);
          throw e;
        }
        return get_string_value(result);
      }
      return `${inst.className} instance`;
    }
    default: return String(val);
  }
}

function values_equal(a: RuntimeVal, b: RuntimeVal): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "number") return (a as NumberVal).value === (b as NumberVal).value;
  if (a.type === "string") return (a as StringVal).value === (b as StringVal).value;
  if (a.type === "boolean") return (a as BooleanVal).value === (b as BooleanVal).value;
  if (a.type === "char") return (a as CharVal).value === (b as CharVal).value;
  if (a.type === "null") return true;
  return false;
}

function get_default_value(type: BassaltType): RuntimeVal {
  switch (type) {
    case "int": case "float": case "double":
      return MK_NUMBER(0);
    case "string":
      return MK_STRING("");
    case "char":
      return MK_CHAR("\0");
    case "bool":
      return MK_BOOL(false);
    default:
      if (typeof type === "string" && type.endsWith("[]")) {
        return MK_ARRAY([], type);
      }
      return MK_NULL();
  }
}

// ==================== STATEMENT EVALUATORS ====================

function eval_program(program: Program, env: Environment): RuntimeVal {
  let lastEvaluated: RuntimeVal = MK_NULL();
  for (const statement of program.body) {
    lastEvaluated = evaluate(statement, env);
  }
  return lastEvaluated;
}

function eval_var_declaration(
  declaration: VarDeclaration,
  env: Environment,
): RuntimeVal {
  let value: RuntimeVal;
  if (declaration.value) {
    value = evaluate(declaration.value, env);
  } else {
    value = get_default_value(declaration.declaredType);
  }
  return env.declareVar(
    declaration.identifier, value, declaration.constant, declaration.declaredType,
  );
}

function eval_fn_declaration(
  declaration: FunctionDeclaration,
  env: Environment,
): RuntimeVal {
  const fn = {
    type: "function",
    name: declaration.name,
    parameters: declaration.parameters,
    returnType: declaration.returnType,
    declarationEnv: env,
    body: declaration.body,
  } as FunctionVal;
  return env.declareVar(declaration.name, fn, true);
}

function eval_return_statement(
  stmt: ReturnStatement,
  env: Environment,
): RuntimeVal {
  const value = stmt.value ? evaluate(stmt.value, env) : MK_NULL();
  throw new ReturnSignal(value);
}

function eval_if_statement(stmt: IfStatement, env: Environment): RuntimeVal {
  const condition = evaluate(stmt.condition, env);
  if (is_truthy(condition)) {
    return eval_body(stmt.consequent, env);
  } else if (stmt.alternate) {
    if (Array.isArray(stmt.alternate)) {
      return eval_body(stmt.alternate, env);
    } else {
      return eval_if_statement(stmt.alternate, env);
    }
  }
  return MK_NULL();
}

function eval_while_statement(stmt: WhileStatement, env: Environment): RuntimeVal {
  let result: RuntimeVal = MK_NULL();
  while (is_truthy(evaluate(stmt.condition, env))) {
    const scope = new Environment(env);
    for (const s of stmt.body) {
      result = evaluate(s, scope);
    }
  }
  return result;
}

function eval_for_statement(stmt: ForStatement, env: Environment): RuntimeVal {
  const forScope = new Environment(env);
  evaluate(stmt.init, forScope);
  let result: RuntimeVal = MK_NULL();
  while (is_truthy(evaluate(stmt.condition, forScope))) {
    const bodyScope = new Environment(forScope);
    for (const s of stmt.body) {
      result = evaluate(s, bodyScope);
    }
    evaluate(stmt.update, forScope);
  }
  return result;
}

function eval_foreach_statement(stmt: ForEachStatement, env: Environment): RuntimeVal {
  const iterable = evaluate(stmt.iterable, env);
  if (iterable.type !== "array") {
    throw "foreach can only iterate over arrays.";
  }
  const arr = iterable as ArrayVal;
  let result: RuntimeVal = MK_NULL();
  for (const element of arr.elements) {
    const scope = new Environment(env);
    scope.declareVar(stmt.varName, element, false, stmt.varType);
    for (const s of stmt.body) {
      result = evaluate(s, scope);
    }
  }
  return result;
}

function eval_switch_statement(stmt: SwitchStatement, env: Environment): RuntimeVal {
  const discriminant = evaluate(stmt.discriminant, env);
  let result: RuntimeVal = MK_NULL();
  let matched = false;

  for (const c of stmt.cases) {
    if (c.test !== null) {
      const testVal = evaluate(c.test, env);
      if (values_equal(discriminant, testVal)) {
        result = eval_body(c.body, env);
        matched = true;
        break;
      }
    }
  }
  if (!matched) {
    for (const c of stmt.cases) {
      if (c.test === null) {
        result = eval_body(c.body, env);
        break;
      }
    }
  }
  return result;
}

function eval_try_catch(stmt: TryCatchStatement, env: Environment): RuntimeVal {
  try {
    return eval_body(stmt.tryBody, env);
  } catch (e) {
    if (e instanceof ReturnSignal) throw e; // let returns propagate
    const scope = new Environment(env);
    const errMsg = (e instanceof Error) ? e.message : String(e);
    scope.declareVar(stmt.catchParam, MK_STRING(errMsg), false, "string");
    return eval_body(stmt.catchBody, scope);
  }
}

function eval_enum_declaration(stmt: EnumDeclaration, env: Environment): RuntimeVal {
  const properties = new Map<string, RuntimeVal>();
  for (const member of stmt.members) {
    properties.set(member.name, MK_NUMBER(member.value ?? 0));
  }
  const enumObj = { type: "object", properties } as ObjectVal;
  return env.declareVar(stmt.name, enumObj, true);
}

function eval_class_declaration(stmt: ClassDeclaration, env: Environment): RuntimeVal {
  // Resolve parent class
  let parentClass: ClassVal | undefined;
  if (stmt.parentClass) {
    const parentVal = env.lookupVar(stmt.parentClass);
    if (parentVal.type !== "class") throw `'${stmt.parentClass}' is not a class.`;
    parentClass = parentVal as ClassVal;
  }

  const classVal: ClassVal = {
    type: "class",
    name: stmt.name,
    isAbstract: stmt.isAbstract,
    typeParams: stmt.typeParams,
    parentClass,
    interfaces: stmt.interfaces,
    fields: stmt.fields,
    constructors: stmt.constructors,
    methods: stmt.methods,
    properties: stmt.properties,
    staticFields: new Map(),
  };

  // Initialize static fields
  for (const field of stmt.fields) {
    if (field.isStatic) {
      const val = field.defaultValue ? evaluate(field.defaultValue, env) : get_default_value(field.type);
      classVal.staticFields.set(field.name, val);
    }
  }

  // Verify interface compliance
  for (const ifaceName of stmt.interfaces) {
    const ifaceVal = env.lookupVar(ifaceName);
    if (ifaceVal.type !== "object" || !(ifaceVal as ObjectVal).properties.has("__interface_methods")) {
      throw `'${ifaceName}' is not an interface.`;
    }
    const ifaceMethods = (ifaceVal as ObjectVal).properties.get("__interface_methods") as ArrayVal;
    for (const methodVal of ifaceMethods.elements) {
      const methodName = (methodVal as StringVal).value;
      const found = resolve_method(classVal, methodName);
      if (!found) {
        throw `Class '${stmt.name}' does not implement interface method '${methodName}' from '${ifaceName}'.`;
      }
    }
  }

  // Verify non-abstract class implements all abstract methods from parent
  if (!stmt.isAbstract && parentClass) {
    const abstractMethods = collect_abstract_methods(parentClass);
    for (const am of abstractMethods) {
      // Check own methods AND inherited (resolved) methods
      const impl = resolve_method(classVal, am.name);
      if (!impl) {
        throw `Class '${stmt.name}' must implement abstract method '${am.name}'.`;
      }
    }
  }

  return env.declareVar(stmt.name, classVal, true);
}

function eval_interface_declaration(stmt: InterfaceDeclaration, env: Environment): RuntimeVal {
  // Store interface as a special object with method names
  const properties = new Map<string, RuntimeVal>();
  const methodNames = stmt.methods.map((m) => MK_STRING(m.name));
  properties.set("__interface_methods", MK_ARRAY(methodNames, "string"));
  properties.set("__interface_name", MK_STRING(stmt.name));
  const ifaceObj = { type: "object", properties } as ObjectVal;
  return env.declareVar(stmt.name, ifaceObj, true);
}

// Walk inheritance chain to find a method
function resolve_method(cls: ClassVal, name: string, argCount?: number): ClassMethod | undefined {
  // Check own methods first
  const own = cls.methods.find((m) =>
    m.name === name && !m.isStatic && !m.isAbstract &&
    (argCount === undefined || m.params.length === argCount)
  );
  if (own) return own;
  // Walk parent chain
  if (cls.parentClass) return resolve_method(cls.parentClass, name, argCount);
  return undefined;
}

// Collect all unimplemented abstract methods from the inheritance chain
function collect_abstract_methods(cls: ClassVal): ClassMethod[] {
  const abstracts: ClassMethod[] = [];
  let current: ClassVal | undefined = cls;
  while (current) {
    for (const m of current.methods) {
      if (m.isAbstract) {
        abstracts.push(m);
      }
    }
    current = current.parentClass;
  }
  return abstracts;
}

function eval_new_expr(expr: NewExpr, env: Environment): RuntimeVal {
  // Built-in List<T> creation
  if (expr.className === "List") {
    const elementType = expr.typeArgs.length > 0 ? expr.typeArgs[0] : "var";
    return MK_LIST([], elementType);
  }

  const classVal = env.lookupVar(expr.className);
  if (classVal.type !== "class") {
    throw `'${expr.className}' is not a class.`;
  }
  const cls = classVal as ClassVal;
  if (cls.isAbstract) {
    throw `Cannot instantiate abstract class '${cls.name}'.`;
  }
  const args = expr.args.map((a) => evaluate(a, env));

  // Create instance with default field values from entire inheritance chain
  const props = new Map<string, RuntimeVal>();
  const init_fields = (c: ClassVal) => {
    if (c.parentClass) init_fields(c.parentClass);
    for (const field of c.fields) {
      if (!field.isStatic) {
        const val = field.defaultValue ? evaluate(field.defaultValue, env) : get_default_value(field.type);
        props.set(field.name, val);
      }
    }
    for (const prop of c.properties) {
      if (prop.isAuto) {
        props.set("_" + prop.name, get_default_value(prop.type));
      }
    }
  };
  init_fields(cls);

  const instance: InstanceVal = {
    type: "instance",
    className: cls.name,
    classRef: cls,
    properties: props,
  };

  // Find matching constructor by argument count
  const ctor = cls.constructors.find((c) => c.params.length === args.length);
  if (ctor) {
    const scope = new Environment(env);
    scope.declareVar("this", instance, false);
    scope.declareVar("__currentClass", cls as unknown as RuntimeVal, true);
    for (let i = 0; i < ctor.params.length; i++) {
      scope.declareVar(ctor.params[i].name, args[i], false, ctor.params[i].type);
    }
    try {
      for (const stmt of ctor.body) {
        evaluate(stmt, scope);
      }
    } catch (e) {
      if (e instanceof ReturnSignal) { /* constructors can return early */ }
      else throw e;
    }
  } else if (args.length > 0) {
    throw `No constructor for '${cls.name}' accepting ${args.length} argument(s).`;
  }

  return instance;
}

function call_instance_method(
  instance: InstanceVal,
  methodName: string,
  args: RuntimeVal[],
  env: Environment,
): RuntimeVal {
  const cls = instance.classRef;

  // Walk inheritance chain to find method (polymorphism)
  let method = resolve_method(cls, methodName, args.length);

  // If exact arg count didn't match, try params method (varargs)
  if (!method) {
    method = find_params_method(cls, methodName, args.length);
  }

  if (!method) {
    throw `Method '${methodName}' with ${args.length} argument(s) not found on '${cls.name}'.`;
  }

  const scope = new Environment(env);
  scope.declareVar("this", instance, false);

  // Handle params keyword: collect extra args into array
  if (method.isParams && args.length >= method.params.length - 1) {
    const fixedCount = method.params.length - 1;
    for (let i = 0; i < fixedCount; i++) {
      scope.declareVar(method.params[i].name, args[i], false, method.params[i].type);
    }
    const rest = args.slice(fixedCount);
    scope.declareVar(method.params[fixedCount].name, MK_ARRAY(rest), false, method.params[fixedCount].type);
  } else {
    for (let i = 0; i < method.params.length; i++) {
      scope.declareVar(method.params[i].name, args[i], false, method.params[i].type);
    }
  }

  scope.declareVar("__currentClass", cls as unknown as RuntimeVal, true);

  let result: RuntimeVal = MK_NULL();
  try {
    for (const stmt of method.body) {
      result = evaluate(stmt, scope);
    }
  } catch (e) {
    if (e instanceof ReturnSignal) return e.value;
    throw e;
  }
  return result;
}

// Find a method with params keyword that can accept the given arg count
function find_params_method(cls: ClassVal, name: string, argCount: number): ClassMethod | undefined {
  let current: ClassVal | undefined = cls;
  while (current) {
    const m = current.methods.find(
      (m) => m.name === name && !m.isStatic && !m.isAbstract && m.isParams &&
        argCount >= m.params.length - 1
    );
    if (m) return m;
    current = current.parentClass;
  }
  return undefined;
}

function call_static_method(
  cls: ClassVal,
  methodName: string,
  args: RuntimeVal[],
  env: Environment,
): RuntimeVal {
  const method = cls.methods.find(
    (m) => m.name === methodName && m.isStatic && m.params.length === args.length,
  );
  if (!method) {
    throw `Static method '${methodName}' with ${args.length} argument(s) not found on '${cls.name}'.`;
  }

  const scope = new Environment(env);
  for (let i = 0; i < method.params.length; i++) {
    scope.declareVar(method.params[i].name, args[i], false, method.params[i].type);
  }

  let result: RuntimeVal = MK_NULL();
  try {
    for (const stmt of method.body) {
      result = evaluate(stmt, scope);
    }
  } catch (e) {
    if (e instanceof ReturnSignal) return e.value;
    throw e;
  }
  return result;
}

function eval_property_get(instance: InstanceVal, propName: string, env: Environment): RuntimeVal {
  const cls = instance.classRef;
  const prop = cls.properties.find((p) => p.name === propName);
  if (!prop || !prop.getter) throw `Property '${propName}' has no getter.`;

  if (prop.isAuto) {
    return instance.properties.get("_" + propName) ?? MK_NULL();
  }

  const scope = new Environment(env);
  scope.declareVar("this", instance, false);
  let result: RuntimeVal = MK_NULL();
  try {
    for (const stmt of prop.getter) {
      result = evaluate(stmt, scope);
    }
  } catch (e) {
    if (e instanceof ReturnSignal) return e.value;
    throw e;
  }
  return result;
}

function eval_property_set(instance: InstanceVal, propName: string, value: RuntimeVal, env: Environment): RuntimeVal {
  const cls = instance.classRef;
  const prop = cls.properties.find((p) => p.name === propName);
  if (!prop || !prop.setter) throw `Property '${propName}' has no setter.`;

  if (prop.isAuto) {
    instance.properties.set("_" + propName, value);
    return value;
  }

  const scope = new Environment(env);
  scope.declareVar("this", instance, false);
  scope.declareVar("value", value, false);
  try {
    for (const stmt of prop.setter) {
      evaluate(stmt, scope);
    }
  } catch (e) {
    if (e instanceof ReturnSignal) { /* setter */ }
    else throw e;
  }
  return value;
}

// Evaluate a block body in a new child scope (lets ReturnSignal propagate)
function eval_body(body: Stmt[], env: Environment): RuntimeVal {
  const scope = new Environment(env);
  let result: RuntimeVal = MK_NULL();
  for (const stmt of body) {
    result = evaluate(stmt, scope);
  }
  return result;
}

// ==================== EXPRESSION EVALUATORS ====================

function eval_binary_expr(binop: BinaryExpr, env: Environment): RuntimeVal {
  const lhs = evaluate(binop.left, env);
  const rhs = evaluate(binop.right, env);

  // Numeric operations
  if (lhs.type == "number" && rhs.type == "number") {
    const l = (lhs as NumberVal).value;
    const r = (rhs as NumberVal).value;
    switch (binop.operator) {
      case "+": return MK_NUMBER(l + r);
      case "-": return MK_NUMBER(l - r);
      case "*": return MK_NUMBER(l * r);
      case "/":
        if (r === 0) throw "Runtime Error: Division by zero. The divisor cannot be 0.";
        return MK_NUMBER(l / r);
      case "%": return MK_NUMBER(l % r);
      case "<": return MK_BOOL(l < r);
      case ">": return MK_BOOL(l > r);
      case "<=": return MK_BOOL(l <= r);
      case ">=": return MK_BOOL(l >= r);
      case "==": return MK_BOOL(l == r);
      case "!=": return MK_BOOL(l != r);
    }
  }

  // String concatenation
  if (binop.operator == "+" && (lhs.type == "string" || rhs.type == "string")) {
    return MK_STRING(get_string_value(lhs) + get_string_value(rhs));
  }

  // String comparison
  if (lhs.type == "string" && rhs.type == "string") {
    const l = (lhs as StringVal).value;
    const r = (rhs as StringVal).value;
    if (binop.operator == "==") return MK_BOOL(l == r);
    if (binop.operator == "!=") return MK_BOOL(l != r);
  }

  // Boolean equality
  if (lhs.type == "boolean" && rhs.type == "boolean") {
    const l = (lhs as BooleanVal).value;
    const r = (rhs as BooleanVal).value;
    if (binop.operator == "==") return MK_BOOL(l == r);
    if (binop.operator == "!=") return MK_BOOL(l != r);
  }

  // Logical
  if (binop.operator == "&&") return MK_BOOL(is_truthy(lhs) && is_truthy(rhs));
  if (binop.operator == "||") return MK_BOOL(is_truthy(lhs) || is_truthy(rhs));

  return MK_NULL();
}

function eval_unary_expr(expr: UnaryExpr, env: Environment): RuntimeVal {
  const operand = evaluate(expr.operand, env);
  if (expr.operator === "!") return MK_BOOL(!is_truthy(operand));
  throw `Unknown unary operator: ${expr.operator}`;
}

function eval_conditional_expr(expr: ConditionalExpr, env: Environment): RuntimeVal {
  const condition = evaluate(expr.condition, env);
  if (is_truthy(condition)) {
    return evaluate(expr.consequent, env);
  }
  return evaluate(expr.alternate, env);
}

function eval_cast_expr(expr: CastExpr, env: Environment): RuntimeVal {
  const value = evaluate(expr.operand, env);
  switch (expr.targetType) {
    case "int": {
      if (value.type === "number") return MK_NUMBER(Math.trunc((value as NumberVal).value));
      if (value.type === "boolean") return MK_NUMBER((value as BooleanVal).value ? 1 : 0);
      if (value.type === "char") return MK_NUMBER((value as CharVal).value.charCodeAt(0));
      if (value.type === "string") {
        const p = parseInt((value as StringVal).value);
        if (isNaN(p)) throw `Cannot cast string "${(value as StringVal).value}" to int.`;
        return MK_NUMBER(p);
      }
      throw `Cannot cast ${value.type} to int.`;
    }
    case "float": case "double": {
      if (value.type === "number") return value;
      if (value.type === "boolean") return MK_NUMBER((value as BooleanVal).value ? 1.0 : 0.0);
      if (value.type === "string") {
        const p = parseFloat((value as StringVal).value);
        if (isNaN(p)) throw `Cannot cast string to ${expr.targetType}.`;
        return MK_NUMBER(p);
      }
      throw `Cannot cast ${value.type} to ${expr.targetType}.`;
    }
    case "string": return MK_STRING(get_string_value(value));
    case "char": {
      if (value.type === "string") {
        const s = (value as StringVal).value;
        if (s.length !== 1) throw `Cannot cast string of length ${s.length} to char.`;
        return MK_CHAR(s);
      }
      if (value.type === "number") return MK_CHAR(String.fromCharCode((value as NumberVal).value));
      throw `Cannot cast ${value.type} to char.`;
    }
    case "bool": return MK_BOOL(is_truthy(value));
    default: throw `Unknown cast target type: ${expr.targetType}`;
  }
}

function eval_identifier(ident: Identifier, env: Environment): RuntimeVal {
  return env.lookupVar(ident.symbol);
}

function eval_assignment(node: AssignmentExpr, env: Environment): RuntimeVal {
  // Assignment to identifier: x = value
  if (node.assigne.kind === "Identifier") {
    const varname = (node.assigne as Identifier).symbol;
    return env.assignVar(varname, evaluate(node.value, env));
  }

  // Assignment to member: arr[0] = value or obj.key = value
  if (node.assigne.kind === "MemberExpr") {
    const memberExpr = node.assigne as MemberExpr;
    const obj = evaluate(memberExpr.object, env);
    const newValue = evaluate(node.value, env);

    if (obj.type === "array" && memberExpr.computed) {
      const idx = evaluate(memberExpr.property, env);
      if (idx.type !== "number") throw "Array index must be a number.";
      const index = (idx as NumberVal).value;
      const arr = obj as ArrayVal;
      if (index < 0 || index >= arr.elements.length) {
        throw `Runtime Error: Array index ${index} is out of bounds. Array has ${arr.elements.length} element(s) (valid indices: 0 to ${arr.elements.length - 1}).`;
      }
      arr.elements[index] = newValue;
      return newValue;
    }

    if (obj.type === "list" && memberExpr.computed) {
      const idx = evaluate(memberExpr.property, env);
      if (idx.type !== "number") throw "List index must be a number.";
      const index = (idx as NumberVal).value;
      const list = obj as ListVal;
      if (index < 0 || index >= list.elements.length) {
        throw `Runtime Error: List index ${index} is out of bounds. List has ${list.elements.length} element(s) (valid indices: 0 to ${list.elements.length - 1}).`;
      }
      list.elements[index] = newValue;
      return newValue;
    }

    if (obj.type === "instance" && !memberExpr.computed) {
      const inst = obj as InstanceVal;
      const propName = (memberExpr.property as Identifier).symbol;
      // Check for property setter
      const classProp = inst.classRef.properties.find((p) => p.name === propName);
      if (classProp && classProp.setter) {
        return eval_property_set(inst, propName, newValue, env);
      }
      // Direct field assignment
      inst.properties.set(propName, newValue);
      return newValue;
    }

    if (obj.type === "object" && !memberExpr.computed) {
      const key = (memberExpr.property as Identifier).symbol;
      (obj as ObjectVal).properties.set(key, newValue);
      return newValue;
    }

    throw "Invalid assignment target.";
  }

  throw `Invalid left-hand side in assignment expression ${JSON.stringify(node.assigne)}`;
}

function eval_array_literal(expr: ArrayLiteral, env: Environment): RuntimeVal {
  const elements = expr.elements.map((el) => evaluate(el, env));
  return MK_ARRAY(elements);
}

function eval_object_expr(obj: ObjectLiteral, env: Environment): RuntimeVal {
  const object = { type: "object", properties: new Map() } as ObjectVal;
  for (const { key, value } of obj.properties) {
    const runtimeVal = value == undefined ? env.lookupVar(key) : evaluate(value, env);
    object.properties.set(key, runtimeVal);
  }
  return object;
}

function eval_call_expr(expr: CallExpr, env: Environment): RuntimeVal {
  const args = expr.args.map((arg) => evaluate(arg, env));

  // base(args) — call parent constructor
  if (expr.caller.kind === "BaseExpr") {
    const instance = env.lookupVar("this") as InstanceVal;
    // Use __currentClass to find the correct parent (not instance's class)
    let currentCls: ClassVal;
    try {
      currentCls = env.lookupVar("__currentClass") as unknown as ClassVal;
    } catch {
      currentCls = instance.classRef;
    }
    const parentCls = currentCls.parentClass;
    if (!parentCls) throw "Cannot use base() — class has no parent.";
    const ctor = parentCls.constructors.find((c) => c.params.length === args.length);
    if (!ctor) throw `No parent constructor accepting ${args.length} argument(s).`;
    const scope = new Environment(env);
    scope.declareVar("this", instance, false);
    scope.declareVar("__currentClass", parentCls as unknown as RuntimeVal, true);
    for (let i = 0; i < ctor.params.length; i++) {
      scope.declareVar(ctor.params[i].name, args[i], false, ctor.params[i].type);
    }
    try {
      for (const stmt of ctor.body) { evaluate(stmt, scope); }
    } catch (e) {
      if (e instanceof ReturnSignal) { /* constructor */ }
      else throw e;
    }
    return MK_NULL();
  }

  // base.method(args) — call parent method
  if (
    expr.caller.kind === "MemberExpr" &&
    (expr.caller as MemberExpr).object.kind === "BaseExpr"
  ) {
    const memberExpr = expr.caller as MemberExpr;
    const methodName = (memberExpr.property as Identifier).symbol;
    const instance = env.lookupVar("this") as InstanceVal;
    let currentCls: ClassVal;
    try {
      currentCls = env.lookupVar("__currentClass") as unknown as ClassVal;
    } catch {
      currentCls = instance.classRef;
    }
    const parentCls = currentCls.parentClass;
    if (!parentCls) throw "Cannot use base.method() — class has no parent.";
    const method = resolve_method(parentCls, methodName, args.length);
    if (!method) throw `Parent method '${methodName}' not found.`;
    const scope = new Environment(env);
    scope.declareVar("this", instance, false);
    scope.declareVar("__currentClass", parentCls as unknown as RuntimeVal, true);
    for (let i = 0; i < method.params.length; i++) {
      scope.declareVar(method.params[i].name, args[i], false, method.params[i].type);
    }
    let result: RuntimeVal = MK_NULL();
    try {
      for (const stmt of method.body) { result = evaluate(stmt, scope); }
    } catch (e) {
      if (e instanceof ReturnSignal) return e.value;
      throw e;
    }
    return result;
  }

  // Method call on string/array/instance/class: obj.method(args)
  if (expr.caller.kind === "MemberExpr") {
    const memberExpr = expr.caller as MemberExpr;
    if (!memberExpr.computed && memberExpr.property.kind === "Identifier") {
      const obj = evaluate(memberExpr.object, env);
      const methodName = (memberExpr.property as Identifier).symbol;

      if (obj.type === "string") {
        return eval_string_method(obj as StringVal, methodName, args);
      }
      if (obj.type === "array") {
        return eval_array_method(obj as ArrayVal, methodName, args);
      }
      if (obj.type === "list") {
        return eval_list_method(obj as ListVal, methodName, args);
      }
      if (obj.type === "thread") {
        return eval_thread_method(obj as ThreadVal, methodName, args, env);
      }
      if (obj.type === "instance") {
        return call_instance_method(obj as InstanceVal, methodName, args, env);
      }
      if (obj.type === "class") {
        return call_static_method(obj as ClassVal, methodName, args, env);
      }
    }
  }

  const fn = evaluate(expr.caller, env);

  if (fn.type == "native-fn") {
    return (fn as NativeFnVal).call(args, env);
  }

  if (fn.type == "function") {
    const func = fn as FunctionVal;
    const scope = new Environment(func.declarationEnv);

    for (let i = 0; i < func.parameters.length; i++) {
      const param = func.parameters[i];
      scope.declareVar(param.name, args[i], false, param.type);
    }

    let result: RuntimeVal = MK_NULL();
    try {
      for (const stmt of func.body) {
        result = evaluate(stmt, scope);
      }
    } catch (e) {
      if (e instanceof ReturnSignal) {
        return e.value;
      }
      throw e;
    }

    return result;
  }

  throw `Runtime Error: Cannot call a value of type '${fn.type}' as a function. Only functions and native functions are callable.`;
}

// ==================== STRING METHODS ====================

function eval_string_method(str: StringVal, method: string, args: RuntimeVal[]): RuntimeVal {
  switch (method) {
    case "toUpper":
      return MK_STRING(str.value.toUpperCase());
    case "toLower":
      return MK_STRING(str.value.toLowerCase());
    case "trim":
      return MK_STRING(str.value.trim());
    case "contains": {
      if (args.length === 0) throw "contains() requires an argument.";
      return MK_BOOL(str.value.includes(get_string_value(args[0])));
    }
    case "indexOf": {
      if (args.length === 0) throw "indexOf() requires an argument.";
      return MK_NUMBER(str.value.indexOf(get_string_value(args[0])));
    }
    case "substring": {
      if (args.length === 0) throw "substring() requires at least one argument.";
      const start = (args[0] as NumberVal).value;
      const len = args.length > 1 ? (args[1] as NumberVal).value : undefined;
      return MK_STRING(len !== undefined ? str.value.substring(start, start + len) : str.value.substring(start));
    }
    case "replace": {
      if (args.length < 2) throw "replace() requires two arguments.";
      return MK_STRING(str.value.replace(get_string_value(args[0]), get_string_value(args[1])));
    }
    case "split": {
      if (args.length === 0) throw "split() requires a separator argument.";
      const parts = str.value.split(get_string_value(args[0]));
      return MK_ARRAY(parts.map((p) => MK_STRING(p)), "string");
    }
    case "charAt": {
      if (args.length === 0) throw "charAt() requires an index argument.";
      const idx = (args[0] as NumberVal).value;
      if (idx < 0 || idx >= str.value.length) throw `charAt index ${idx} out of bounds.`;
      return MK_CHAR(str.value.charAt(idx));
    }
    case "startsWith": {
      if (args.length === 0) throw "startsWith() requires an argument.";
      return MK_BOOL(str.value.startsWith(get_string_value(args[0])));
    }
    case "endsWith": {
      if (args.length === 0) throw "endsWith() requires an argument.";
      return MK_BOOL(str.value.endsWith(get_string_value(args[0])));
    }
    default:
      throw `Unknown string method: ${method}`;
  }
}

// ==================== ARRAY METHODS ====================

function eval_array_method(arr: ArrayVal, method: string, args: RuntimeVal[]): RuntimeVal {
  switch (method) {
    case "push": {
      if (args.length === 0) throw "push() requires an argument.";
      arr.elements.push(args[0]);
      return MK_NUMBER(arr.elements.length);
    }
    case "pop": {
      if (arr.elements.length === 0) throw "Cannot pop from empty array.";
      return arr.elements.pop()!;
    }
    case "indexOf": {
      if (args.length === 0) throw "indexOf() requires an argument.";
      const target = args[0];
      for (let i = 0; i < arr.elements.length; i++) {
        if (values_equal(arr.elements[i], target)) return MK_NUMBER(i);
      }
      return MK_NUMBER(-1);
    }
    case "contains": {
      if (args.length === 0) throw "contains() requires an argument.";
      const target = args[0];
      for (const el of arr.elements) {
        if (values_equal(el, target)) return MK_BOOL(true);
      }
      return MK_BOOL(false);
    }
    case "reverse": {
      arr.elements.reverse();
      return MK_ARRAY(arr.elements, arr.elementType);
    }
    case "removeAt": {
      if (args.length === 0) throw "removeAt() requires an index argument.";
      const idx = (args[0] as NumberVal).value;
      if (idx < 0 || idx >= arr.elements.length) throw `removeAt index ${idx} out of bounds.`;
      const removed = arr.elements.splice(idx, 1)[0];
      return removed;
    }
    default:
      throw `Unknown array method: ${method}`;
  }
}

// ==================== LIST METHODS ====================

function eval_list_method(list: ListVal, method: string, args: RuntimeVal[]): RuntimeVal {
  switch (method) {
    case "Add": {
      if (args.length === 0) throw "Add() requires an argument.";
      list.elements.push(args[0]);
      return MK_NULL();
    }
    case "Remove": {
      if (args.length === 0) throw "Remove() requires an argument.";
      const target = args[0];
      for (let i = 0; i < list.elements.length; i++) {
        if (values_equal(list.elements[i], target)) {
          list.elements.splice(i, 1);
          return MK_BOOL(true);
        }
      }
      return MK_BOOL(false);
    }
    case "RemoveAt": {
      if (args.length === 0) throw "RemoveAt() requires an index.";
      const idx = (args[0] as NumberVal).value;
      if (idx < 0 || idx >= list.elements.length) throw `RemoveAt index ${idx} out of bounds.`;
      list.elements.splice(idx, 1);
      return MK_NULL();
    }
    case "Contains": {
      if (args.length === 0) throw "Contains() requires an argument.";
      for (const el of list.elements) {
        if (values_equal(el, args[0])) return MK_BOOL(true);
      }
      return MK_BOOL(false);
    }
    case "IndexOf": {
      if (args.length === 0) throw "IndexOf() requires an argument.";
      for (let i = 0; i < list.elements.length; i++) {
        if (values_equal(list.elements[i], args[0])) return MK_NUMBER(i);
      }
      return MK_NUMBER(-1);
    }
    case "Clear": {
      list.elements.length = 0;
      return MK_NULL();
    }
    case "Sort": {
      list.elements.sort((a, b) => {
        if (a.type === "number" && b.type === "number") {
          return (a as NumberVal).value - (b as NumberVal).value;
        }
        if (a.type === "string" && b.type === "string") {
          return (a as StringVal).value.localeCompare((b as StringVal).value);
        }
        return 0;
      });
      return MK_NULL();
    }
    case "Reverse": {
      list.elements.reverse();
      return MK_NULL();
    }
    case "ToArray": {
      return MK_ARRAY([...list.elements], list.elementType);
    }
    case "AddRange": {
      if (args.length === 0) throw "AddRange() requires an argument.";
      const src = args[0];
      if (src.type === "array") {
        list.elements.push(...(src as ArrayVal).elements);
      } else if (src.type === "list") {
        list.elements.push(...(src as ListVal).elements);
      } else {
        throw "AddRange() argument must be an array or list.";
      }
      return MK_NULL();
    }
    default:
      throw `Unknown list method: ${method}`;
  }
}

// ==================== THREAD METHODS ====================

function eval_thread_method(thread: ThreadVal, method: string, _args: RuntimeVal[], env: Environment): RuntimeVal {
  switch (method) {
    case "Join": {
      // Execute the thread's task if it hasn't been completed yet
      if (!thread.completed && thread.task) {
        thread.started = true;
        if (thread.task.type === "function") {
          const func = thread.task as FunctionVal;
          const scope = new Environment(func.declarationEnv);
          let result: RuntimeVal = MK_NULL();
          try {
            for (const stmt of func.body) {
              result = evaluate(stmt, scope);
            }
          } catch (e) {
            if (e instanceof ReturnSignal) {
              thread.result = e.value;
            } else throw e;
          }
          if (!thread.result) thread.result = result;
        } else if (thread.task.type === "native-fn") {
          thread.result = (thread.task as NativeFnVal).call([], env);
        }
        thread.completed = true;
      }
      return thread.result ?? MK_NULL();
    }
    case "Start": {
      // Mark as started — execution happens on Join (simulated)
      thread.started = true;
      return MK_NULL();
    }
    default:
      throw `Unknown thread method: ${method}`;
  }
}

// ==================== MEMBER EXPRESSION ====================

function eval_member_expr(expr: MemberExpr, env: Environment): RuntimeVal {
  const obj = evaluate(expr.object, env);

  // Array member access
  if (obj.type === "array") {
    const arr = obj as ArrayVal;
    if (expr.computed) {
      const idx = evaluate(expr.property, env);
      if (idx.type !== "number") throw "Array index must be a number.";
      const index = (idx as NumberVal).value;
      if (index < 0 || index >= arr.elements.length) {
        throw `Runtime Error: Array index ${index} is out of bounds. Array has ${arr.elements.length} element(s) (valid indices: 0 to ${arr.elements.length - 1}).`;
      }
      return arr.elements[index];
    } else {
      const prop = (expr.property as Identifier).symbol;
      if (prop === "length") return MK_NUMBER(arr.elements.length);
      throw `Unknown array property: ${prop}`;
    }
  }

  // List member access
  if (obj.type === "list") {
    const list = obj as ListVal;
    if (expr.computed) {
      const idx = evaluate(expr.property, env);
      if (idx.type !== "number") throw "List index must be a number.";
      const index = (idx as NumberVal).value;
      if (index < 0 || index >= list.elements.length) {
        throw `Runtime Error: List index ${index} is out of bounds. List has ${list.elements.length} element(s) (valid indices: 0 to ${list.elements.length - 1}).`;
      }
      return list.elements[index];
    } else {
      const prop = (expr.property as Identifier).symbol;
      if (prop === "Count") return MK_NUMBER(list.elements.length);
      throw `Unknown list property: ${prop}`;
    }
  }

  // Thread member access
  if (obj.type === "thread") {
    const thread = obj as ThreadVal;
    if (!expr.computed && expr.property.kind === "Identifier") {
      const prop = (expr.property as Identifier).symbol;
      if (prop === "IsAlive") return MK_BOOL(thread.started && !thread.completed);
      if (prop === "Name") return MK_STRING(thread.name);
      if (prop === "IsCompleted") return MK_BOOL(thread.completed);
      throw `Unknown thread property: ${prop}`;
    }
  }

  // String member access
  if (obj.type === "string") {
    const str = obj as StringVal;
    if (!expr.computed) {
      const prop = (expr.property as Identifier).symbol;
      if (prop === "length") return MK_NUMBER(str.value.length);
      throw `Unknown string property: ${prop}`;
    } else {
      const idx = evaluate(expr.property, env);
      if (idx.type !== "number") throw "String index must be a number.";
      const index = (idx as NumberVal).value;
      return MK_CHAR(str.value.charAt(index));
    }
  }

  // Instance member access (fields and properties)
  if (obj.type === "instance") {
    const inst = obj as InstanceVal;
    if (!expr.computed && expr.property.kind === "Identifier") {
      const propName = (expr.property as Identifier).symbol;
      // Check class properties (getters) in inheritance chain
      let current: ClassVal | undefined = inst.classRef;
      while (current) {
        const classProp = current.properties.find((p) => p.name === propName);
        if (classProp && classProp.getter) {
          return eval_property_get(inst, propName, env);
        }
        current = current.parentClass;
      }
      // Then instance fields
      if (inst.properties.has(propName)) {
        return inst.properties.get(propName)!;
      }
      throw `Property '${propName}' does not exist on '${inst.className}'.`;
    }
    throw "Computed member access not supported on class instances.";
  }

  // Class static member access
  if (obj.type === "class") {
    const cls = obj as ClassVal;
    if (!expr.computed && expr.property.kind === "Identifier") {
      const propName = (expr.property as Identifier).symbol;
      if (cls.staticFields.has(propName)) {
        return cls.staticFields.get(propName)!;
      }
      throw `Static field '${propName}' does not exist on '${cls.name}'.`;
    }
    throw "Computed member access not supported on classes.";
  }

  // Object member access
  if (obj.type === "object") {
    const object = obj as ObjectVal;
    if (expr.computed) {
      const prop = evaluate(expr.property, env);
      const key = get_string_value(prop);
      return object.properties.get(key) ?? MK_NULL();
    } else {
      if (expr.property.kind !== "Identifier") {
        throw "Non-computed member expression property must be an identifier.";
      }
      const key = (expr.property as Identifier).symbol;
      return object.properties.get(key) ?? MK_NULL();
    }
  }

  throw `Cannot access member on value of type '${obj.type}'.`;
}

// ==================== MAIN EVALUATE ====================

export function evaluate(astNode: Stmt, env: Environment): RuntimeVal {
  switch (astNode.kind) {
    case "NumericLiteral":
      return MK_NUMBER((astNode as NumericLiteral).value);
    case "StringLiteral":
      return MK_STRING((astNode as StringLiteral).value);
    case "CharLiteral":
      return MK_CHAR((astNode as CharLiteral).value);
    case "NullLiteral":
      return MK_NULL();
    case "Identifier":
      return eval_identifier(astNode as Identifier, env);
    case "ArrayLiteral":
      return eval_array_literal(astNode as ArrayLiteral, env);
    case "ObjectLiteral":
      return eval_object_expr(astNode as ObjectLiteral, env);
    case "CallExpr":
      return eval_call_expr(astNode as CallExpr, env);
    case "MemberExpr":
      return eval_member_expr(astNode as MemberExpr, env);
    case "AssignmentExpr":
      return eval_assignment(astNode as AssignmentExpr, env);
    case "BinaryExpr":
      return eval_binary_expr(astNode as BinaryExpr, env);
    case "UnaryExpr":
      return eval_unary_expr(astNode as UnaryExpr, env);
    case "CastExpr":
      return eval_cast_expr(astNode as CastExpr, env);
    case "ConditionalExpr":
      return eval_conditional_expr(astNode as ConditionalExpr, env);
    case "Program":
      return eval_program(astNode as Program, env);
    case "VarDeclaration":
      return eval_var_declaration(astNode as VarDeclaration, env);
    case "FunctionDeclaration":
      return eval_fn_declaration(astNode as FunctionDeclaration, env);
    case "ReturnStatement":
      return eval_return_statement(astNode as ReturnStatement, env);
    case "IfStatement":
      return eval_if_statement(astNode as IfStatement, env);
    case "WhileStatement":
      return eval_while_statement(astNode as WhileStatement, env);
    case "ForStatement":
      return eval_for_statement(astNode as ForStatement, env);
    case "ForEachStatement":
      return eval_foreach_statement(astNode as ForEachStatement, env);
    case "SwitchStatement":
      return eval_switch_statement(astNode as SwitchStatement, env);
    case "TryCatchStatement":
      return eval_try_catch(astNode as TryCatchStatement, env);
    case "EnumDeclaration":
      return eval_enum_declaration(astNode as EnumDeclaration, env);
    case "ClassDeclaration":
      return eval_class_declaration(astNode as ClassDeclaration, env);
    case "InterfaceDeclaration":
      return eval_interface_declaration(astNode as InterfaceDeclaration, env);
    case "NewExpr":
      return eval_new_expr(astNode as NewExpr, env);
    case "ThisExpr":
      return env.lookupVar("this");
    case "BaseExpr":
      throw "base can only be used as base() or base.method()";

    default:
      console.error(`\x1b[31mRuntime Error:\x1b[0m Unhandled AST node type '${astNode.kind}'. This feature may not be implemented yet.`);
      Deno.exit(0);
  }
}
