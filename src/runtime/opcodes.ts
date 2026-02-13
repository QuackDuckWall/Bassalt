export enum Op {
  CONST,        // [idx]     push constants[idx]
  NULL,         //           push null
  TRUE,         //           push true
  FALSE,        //           push false
  POP,          //           discard TOS

  // Arithmetic
  ADD,          //           pop b,a → push a+b
  SUB,          //           pop b,a → push a-b
  MUL,          //           pop b,a → push a*b
  DIV,          //           pop b,a → push a/b
  MOD,          //           pop b,a → push a%b
  NEG,          //           pop a → push -a
  NOT,          //           pop a → push !a

  // Comparison
  EQ,           //           pop b,a → push a==b
  NEQ,          //           pop b,a → push a!=b
  LT,           //           pop b,a → push a<b
  GT,           //           pop b,a → push a>b
  LTE,          //           pop b,a → push a<=b
  GTE,          //           pop b,a → push a>=b

  // Logical
  AND,          //           pop b,a → push a&&b
  OR,           //           pop b,a → push a||b

  // Variables
  GET_LOCAL,    // [slot]    push locals[slot]
  SET_LOCAL,    // [slot]    store TOS → locals[slot]
  GET_GLOBAL,   // [idx]     push globals[constants[idx]]
  SET_GLOBAL,   // [idx]     store TOS → globals[constants[idx]]

  // Control flow
  JUMP,         // [hi][lo]  ip += offset
  JUMP_FALSE,   // [hi][lo]  if !TOS → ip += offset (pops)
  LOOP,         // [hi][lo]  ip -= offset

  // Functions
  CALL,         // [argc]    call function
  RETURN,       //           return TOS

  // Native
  PRINT,        // [argc]    native print

  // Strings
  STR_CONCAT,   //           pop b,a → push str(a)+str(b)

  // Arrays
  MAKE_ARRAY,   // [count]   pop count elements → push array
  INDEX_GET,    //           pop idx, arr → push arr[idx]
  INDEX_SET,    //           pop val, idx, arr → arr[idx]=val, push val
  GET_LENGTH,   //           pop arr/str → push .length

  // Objects / Classes
  MAKE_OBJECT,  // [count]   pop count key-value pairs → push object
  GET_PROP,     // [idx]     pop obj → push obj.constants[idx]
  SET_PROP,     // [idx]     pop val, obj → obj.prop = val, push val
  NEW_INST,     // [argc]    pop args + class → push new instance
  GET_THIS,     //           push this

  // Method call
  CALL_METHOD,  // [idx][argc]  pop args + obj → call obj.method(args)

  // Type casting
  CAST_INT,     //           pop a → push (int)a
  CAST_FLOAT,   //           pop a → push (float)a
  CAST_STRING,  //           pop a → push (string)a
  CAST_BOOL,    //           pop a → push (bool)a

  // Try/catch
  TRY_START,    // [hi][lo]  set catch handler at ip+offset
  TRY_END,      //           remove catch handler
  THROW,        //           pop value, throw it

  // Enum
  MAKE_ENUM,    // [count]   pop count name-value pairs → push enum object

  // Iteration
  ITER_INIT,    //           pop iterable → push iterator state
  ITER_NEXT,    // [hi][lo]  advance iterator, jump if done
  ITER_VALUE,   //           push current iterator value

  // List
  MAKE_LIST,    // [count]   pop count elements → push list
  LIST_ADD,     //           pop val, list → list.Add(val)
}
