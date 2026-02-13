export enum TokenType {
  // Literal Types
  Null,
  Number,
  String,
  Char,
  Identifier,

  // Keywords
  Var,
  Const,
  Fn,
  Return,
  If,
  Else,
  While,
  For,
  Foreach,
  In,
  Switch,
  Case,
  Default,
  Try,
  Catch,
  Enum,
  Class,
  New,
  This,
  Static,
  Get,
  Set,
  Extends,
  Abstract,
  Implements,
  Interface,
  Base,
  Override,
  Params,
  Import,
  Using,
  Yield,
  Coroutine,
  Arrow,        // =>
  Async,
  Await,

  // Type Keywords
  IntType,
  FloatType,
  DoubleType,
  StringType,
  CharType,
  BoolType,
  VoidType,

  // Grouping & Operators
  BinaryOperator,
  Equals,
  Comma,
  Dot,
  Colon,
  Semicolon,
  QuestionMark,
  OpenParen,
  CloseParen,
  OpenBrace,
  CloseBrace,
  OpenBracket,
  CloseBracket,

  // Comparison Operators
  EqualsEquals,
  NotEquals,
  LessThan,
  GreaterThan,
  LessEquals,
  GreaterEquals,

  // Bitwise Operators
  BitwiseAnd,     // &
  BitwiseOr,      // |
  BitwiseXor,     // ^
  BitwiseNot,     // ~
  ShiftLeft,      // <<
  ShiftRight,     // >>

  // Logical Operators
  And,
  Or,
  Not,

  EOF,
}

const KEYWORDS: Record<string, TokenType> = {
  "var": TokenType.Var,
  "const": TokenType.Const,
  "null": TokenType.Null,
  "fn": TokenType.Fn,
  "return": TokenType.Return,
  "if": TokenType.If,
  "else": TokenType.Else,
  "while": TokenType.While,
  "for": TokenType.For,
  "foreach": TokenType.Foreach,
  "in": TokenType.In,
  "switch": TokenType.Switch,
  "case": TokenType.Case,
  "default": TokenType.Default,
  "try": TokenType.Try,
  "catch": TokenType.Catch,
  "enum": TokenType.Enum,
  "class": TokenType.Class,
  "new": TokenType.New,
  "this": TokenType.This,
  "static": TokenType.Static,
  "get": TokenType.Get,
  "set": TokenType.Set,
  "extends": TokenType.Extends,
  "abstract": TokenType.Abstract,
  "implements": TokenType.Implements,
  "interface": TokenType.Interface,
  "base": TokenType.Base,
  "override": TokenType.Override,
  "params": TokenType.Params,
  "import": TokenType.Import,
  "using": TokenType.Using,
  "yield": TokenType.Yield,
  "coroutine": TokenType.Coroutine,
  "async": TokenType.Async,
  "await": TokenType.Await,
  "int": TokenType.IntType,
  "float": TokenType.FloatType,
  "double": TokenType.DoubleType,
  "string": TokenType.StringType,
  "char": TokenType.CharType,
  "bool": TokenType.BoolType,
  "void": TokenType.VoidType,
};

export interface Token {
  value: string;
  type: TokenType;
  line: number;
}

// Current line tracker (module-level, set during tokenize)
let _line = 1;

function token(value = "", type: TokenType): Token {
  return { value, type, line: _line };
}

function isalpha(src: string) {
  return src.toUpperCase() != src.toLowerCase() || src == "_";
}

function isskippable(str: string) {
  return str == " " || str == "\n" || str == "\t" || str == "\r";
}

function isint(str: string) {
  const c = str.charCodeAt(0);
  const bounds = ["0".charCodeAt(0), "9".charCodeAt(0)];
  return c >= bounds[0] && c <= bounds[1];
}

function handleEscape(escaped: string | undefined): string {
  switch (escaped) {
    case "n": return "\n";
    case "t": return "\t";
    case "\\": return "\\";
    case '"': return '"';
    case "'": return "'";
    default: return escaped ?? "";
  }
}

export function tokenize(sourceCode: string): Token[] {
  const tokens = new Array<Token>();
  const src = sourceCode.split("");
  _line = 1;

  while (src.length > 0) {
    // Single-character grouping tokens
    if (src[0] == "(") {
      tokens.push(token(src.shift(), TokenType.OpenParen));
    } else if (src[0] == ")") {
      tokens.push(token(src.shift(), TokenType.CloseParen));
    } else if (src[0] == "{") {
      tokens.push(token(src.shift(), TokenType.OpenBrace));
    } else if (src[0] == "}") {
      tokens.push(token(src.shift(), TokenType.CloseBrace));
    } else if (src[0] == "[") {
      tokens.push(token(src.shift(), TokenType.OpenBracket));
    } else if (src[0] == "]") {
      tokens.push(token(src.shift(), TokenType.CloseBracket));
    } else if (src[0] == ";") {
      tokens.push(token(src.shift(), TokenType.Semicolon));
    } else if (src[0] == ":") {
      tokens.push(token(src.shift(), TokenType.Colon));
    } else if (src[0] == ",") {
      tokens.push(token(src.shift(), TokenType.Comma));
    } else if (src[0] == ".") {
      tokens.push(token(src.shift(), TokenType.Dot));
    } else if (src[0] == "?") {
      tokens.push(token(src.shift(), TokenType.QuestionMark));
    }

    // Arithmetic operators (with // comment support)
    else if (
      src[0] == "+" || src[0] == "-" || src[0] == "*" ||
      src[0] == "/" || src[0] == "%"
    ) {
      if (src[0] == "/" && src.length > 1 && src[1] == "/") {
        while (src.length > 0 && src[0] != "\n") {
          src.shift();
        }
      } else {
        tokens.push(token(src.shift(), TokenType.BinaryOperator));
      }
    }

    // = or ==
    else if (src[0] == "=") {
      src.shift();
      if (src.length > 0 && src[0] == "=") {
        src.shift();
        tokens.push(token("==", TokenType.EqualsEquals));
      } else if (src.length > 0 && src[0] == ">") {
        src.shift();
        tokens.push(token("=>", TokenType.Arrow));
      } else {
        tokens.push(token("=", TokenType.Equals));
      }
    }

    // ! or !=
    else if (src[0] == "!") {
      src.shift();
      if (src.length > 0 && src[0] == "=") {
        src.shift();
        tokens.push(token("!=", TokenType.NotEquals));
      } else {
        tokens.push(token("!", TokenType.Not));
      }
    }

    // < or <= or <<
    else if (src[0] == "<") {
      src.shift();
      if (src.length > 0 && src[0] == "=") {
        src.shift();
        tokens.push(token("<=", TokenType.LessEquals));
      } else if (src.length > 0 && src[0] == "<") {
        src.shift();
        tokens.push(token("<<", TokenType.ShiftLeft));
      } else {
        tokens.push(token("<", TokenType.LessThan));
      }
    }

    // > or >= or >>
    else if (src[0] == ">") {
      src.shift();
      if (src.length > 0 && src[0] == "=") {
        src.shift();
        tokens.push(token(">=", TokenType.GreaterEquals));
      } else if (src.length > 0 && src[0] == ">") {
        src.shift();
        tokens.push(token(">>", TokenType.ShiftRight));
      } else {
        tokens.push(token(">", TokenType.GreaterThan));
      }
    }

    // & (bitwise) or && (logical)
    else if (src[0] == "&") {
      src.shift();
      if (src.length > 0 && src[0] == "&") {
        src.shift();
        tokens.push(token("&&", TokenType.And));
      } else {
        tokens.push(token("&", TokenType.BitwiseAnd));
      }
    }

    // | (bitwise) or || (logical)
    else if (src[0] == "|") {
      src.shift();
      if (src.length > 0 && src[0] == "|") {
        src.shift();
        tokens.push(token("||", TokenType.Or));
      } else {
        tokens.push(token("|", TokenType.BitwiseOr));
      }
    }

    // ^ (bitwise xor)
    else if (src[0] == "^") {
      tokens.push(token(src.shift()!, TokenType.BitwiseXor));
    }

    // ~ (bitwise not)
    else if (src[0] == "~") {
      tokens.push(token(src.shift()!, TokenType.BitwiseNot));
    }

    // String interpolation: $"Hello {name}"
    // Desugars to: ("Hello " + (string)(name))
    else if (src[0] == "$" && src.length > 1 && src[1] == '"') {
      src.shift(); // eat $
      src.shift(); // eat "
      tokens.push(token("(", TokenType.OpenParen));

      let strPart = "";
      let hasEmitted = false;

      while (src.length > 0 && src[0] != '"') {
        if (src[0] == "\\") {
          src.shift();
          strPart += handleEscape(src.shift());
        } else if (src[0] == "{") {
          src.shift(); // eat {
          // Emit accumulated string part
          if (hasEmitted) tokens.push(token("+", TokenType.BinaryOperator));
          tokens.push(token(strPart, TokenType.String));
          strPart = "";
          hasEmitted = true;

          // + (string)(expr)
          tokens.push(token("+", TokenType.BinaryOperator));
          tokens.push(token("(", TokenType.OpenParen));
          tokens.push(token("string", TokenType.StringType));
          tokens.push(token(")", TokenType.CloseParen));
          tokens.push(token("(", TokenType.OpenParen));

          // Inline-tokenize the expression until matching }
          let braceDepth = 0;
          while (src.length > 0) {
            if (src[0] == "}" && braceDepth == 0) {
              src.shift(); // eat closing }
              break;
            }
            if (src[0] == "{") braceDepth++;
            if (src[0] == "}") braceDepth--;

            // Tokenize one token from src inline
            // Numbers
            if (isint(src[0])) {
              let num = "";
              while (src.length > 0 && isint(src[0])) num += src.shift();
              if (src.length > 0 && src[0] == "." && src.length > 1 && isint(src[1])) {
                num += src.shift()!;
                while (src.length > 0 && isint(src[0])) num += src.shift();
              }
              tokens.push(token(num, TokenType.Number));
            }
            // Identifiers/keywords
            else if (isalpha(src[0])) {
              let ident = "";
              while (src.length > 0 && (isalpha(src[0]) || isint(src[0]))) ident += src.shift();
              const reserved = KEYWORDS[ident];
              if (typeof reserved == "number") tokens.push(token(ident, reserved));
              else tokens.push(token(ident, TokenType.Identifier));
            }
            // Nested string
            else if (src[0] == '"') {
              src.shift();
              let s = "";
              while (src.length > 0 && src[0] != '"') {
                if (src[0] == "\\") { src.shift(); s += handleEscape(src.shift()); }
                else s += src.shift();
              }
              if (src.length > 0) src.shift();
              tokens.push(token(s, TokenType.String));
            }
            // Operators and punctuation
            else if (src[0] == "(") { tokens.push(token(src.shift(), TokenType.OpenParen)); }
            else if (src[0] == ")") { tokens.push(token(src.shift(), TokenType.CloseParen)); }
            else if (src[0] == "[") { tokens.push(token(src.shift(), TokenType.OpenBracket)); }
            else if (src[0] == "]") { tokens.push(token(src.shift(), TokenType.CloseBracket)); }
            else if (src[0] == ".") { tokens.push(token(src.shift(), TokenType.Dot)); }
            else if (src[0] == ",") { tokens.push(token(src.shift(), TokenType.Comma)); }
            else if (src[0] == "+" || src[0] == "-" || src[0] == "*" || src[0] == "/" || src[0] == "%") {
              tokens.push(token(src.shift(), TokenType.BinaryOperator));
            }
            else if (src[0] == "=" && src.length > 1 && src[1] == "=") { src.shift(); src.shift(); tokens.push(token("==", TokenType.EqualsEquals)); }
            else if (src[0] == "!" && src.length > 1 && src[1] == "=") { src.shift(); src.shift(); tokens.push(token("!=", TokenType.NotEquals)); }
            else if (src[0] == "<" && src.length > 1 && src[1] == "=") { src.shift(); src.shift(); tokens.push(token("<=", TokenType.LessEquals)); }
            else if (src[0] == ">" && src.length > 1 && src[1] == "=") { src.shift(); src.shift(); tokens.push(token(">=", TokenType.GreaterEquals)); }
            else if (src[0] == "<") { tokens.push(token(src.shift(), TokenType.LessThan)); }
            else if (src[0] == ">") { tokens.push(token(src.shift(), TokenType.GreaterThan)); }
            else if (src[0] == "!") { tokens.push(token(src.shift(), TokenType.Not)); }
            else if (src[0] == "?") { tokens.push(token(src.shift(), TokenType.QuestionMark)); }
            else if (src[0] == ":") { tokens.push(token(src.shift(), TokenType.Colon)); }
            else if (isskippable(src[0])) { src.shift(); }
            else { src.shift(); } // skip unknown chars in interpolation
          }

          tokens.push(token(")", TokenType.CloseParen));
        } else {
          strPart += src.shift();
        }
      }

      // Emit final string part
      if (hasEmitted && strPart.length > 0) {
        tokens.push(token("+", TokenType.BinaryOperator));
      }
      if (strPart.length > 0 || !hasEmitted) {
        tokens.push(token(strPart, TokenType.String));
      }

      if (src.length > 0) src.shift(); // eat closing "
      tokens.push(token(")", TokenType.CloseParen));
    }

    // String literal: "..."
    else if (src[0] == '"') {
      src.shift();
      let str = "";
      while (src.length > 0 && src[0] != '"') {
        if (src[0] == "\\") {
          src.shift();
          str += handleEscape(src.shift());
        } else {
          str += src.shift();
        }
      }
      if (src.length == 0) {
        console.error(`\x1b[31mLexer Error [line ${_line}]:\x1b[0m Unterminated string literal. Did you forget a closing '"'?`);
        Deno.exit(1);
      }
      src.shift();
      tokens.push(token(str, TokenType.String));
    }

    // Char literal: 'x'
    else if (src[0] == "'") {
      src.shift();
      let ch = "";
      if (src.length > 0 && src[0] == "\\") {
        src.shift();
        ch = handleEscape(src.shift());
      } else if (src.length > 0) {
        ch = src.shift() ?? "";
      }
      if (src.length == 0 || src[0] != "'") {
        console.error(`\x1b[31mLexer Error [line ${_line}]:\x1b[0m Unterminated or invalid char literal. Char literals use single quotes: 'A'`);
        Deno.exit(1);
      }
      src.shift();
      tokens.push(token(ch, TokenType.Char));
    }

    // Multi-character tokens
    else {
      // Number literals (with decimal support)
      if (isint(src[0])) {
        let num = "";
        while (src.length > 0 && isint(src[0])) {
          num += src.shift();
        }
        if (
          src.length > 0 && src[0] == "." &&
          src.length > 1 && isint(src[1])
        ) {
          num += src.shift()!;
          while (src.length > 0 && isint(src[0])) {
            num += src.shift();
          }
        }
        tokens.push(token(num, TokenType.Number));
      }

      // Identifiers and keywords
      else if (isalpha(src[0])) {
        let ident = "";
        while (src.length > 0 && (isalpha(src[0]) || isint(src[0]))) {
          ident += src.shift();
        }
        const reserved = KEYWORDS[ident];
        if (typeof reserved == "number") {
          tokens.push(token(ident, reserved));
        } else {
          tokens.push(token(ident, TokenType.Identifier));
        }
      }

      // Whitespace
      else if (isskippable(src[0])) {
        if (src[0] == "\n") _line++;
        src.shift();
      }

      // Unknown character
      else {
        console.error(`\x1b[31mLexer Error [line ${_line}]:\x1b[0m Unrecognized character '${src[0]}'`);
        Deno.exit(1);
      }
    }
  }

  tokens.push({ type: TokenType.EOF, value: "EndOfFile", line: _line });
  return tokens;
}
