/**
 * Safe compensation formula language.
 *
 * Formulas are parsed into an AST by a hand-written recursive-descent parser
 * and evaluated by walking that AST. Nothing is ever passed to `eval`,
 * `Function` or any other JavaScript execution mechanism, and evaluation can
 * only read the variables explicitly supplied by the caller. There is no
 * property access, no assignment, no loops and no user-defined functions, so a
 * formula cannot reach other employee records or system resources.
 *
 * Grammar (lowest to highest precedence):
 *   expr        := ternary
 *   ternary     := or ( "?" expr ":" expr )?
 *   or          := and ( ("or" | "||") and )*
 *   and         := equality ( ("and" | "&&") equality )*
 *   equality    := comparison ( ("==" | "!=") comparison )*
 *   comparison  := additive ( ("<" | "<=" | ">" | ">=") additive )*
 *   additive    := term ( ("+" | "-") term )*
 *   term        := unary ( ("*" | "/" | "%") unary )*
 *   unary       := ("-" | "+" | "!" | "not") unary | power
 *   power       := primary ( "^" unary )?
 *   primary     := number | "true" | "false" | identifier | call | "(" expr ")"
 *   call        := identifier "(" ( expr ( "," expr )* )? ")"
 *
 * Booleans are represented as 1 / 0 so every formula evaluates to a number.
 */

export const FORMULA_LIMITS = {
  maxLength: 2000,
  maxTokens: 500,
  maxDepth: 32,
} as const;

export class FormulaError extends Error {
  readonly position?: number;

  constructor(message: string, position?: number) {
    super(position === undefined ? message : `${message} (at position ${position})`);
    this.name = "FormulaError";
    this.position = position;
  }
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type TokenType =
  "number" | "identifier" | "operator" | "lparen" | "rparen" | "comma" | "question" | "colon" | "eof";

interface Token {
  type: TokenType;
  value: string;
  position: number;
}

const OPERATORS = ["<=", ">=", "==", "!=", "&&", "||", "+", "-", "*", "/", "%", "^", "<", ">", "!"] as const;
const IDENTIFIER_START = /[A-Za-z_]/;
const IDENTIFIER_PART = /[A-Za-z0-9_.]/;
const DIGIT = /[0-9]/;

export function tokenize(source: string): Token[] {
  if (source.length > FORMULA_LIMITS.maxLength) {
    throw new FormulaError(`Formula is longer than ${FORMULA_LIMITS.maxLength} characters`);
  }
  const tokens: Token[] = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;

    if (DIGIT.test(ch) || (ch === "." && DIGIT.test(source[i + 1] ?? ""))) {
      while (i < source.length && DIGIT.test(source[i]!)) i++;
      if (source[i] === ".") {
        i++;
        while (i < source.length && DIGIT.test(source[i]!)) i++;
      }
      tokens.push({ type: "number", value: source.slice(start, i), position: start });
    } else if (IDENTIFIER_START.test(ch)) {
      while (i < source.length && IDENTIFIER_PART.test(source[i]!)) i++;
      const value = source.slice(start, i);
      if (value.endsWith(".") || value.includes("..")) {
        throw new FormulaError(`Invalid identifier "${value}"`, start);
      }
      tokens.push({ type: "identifier", value, position: start });
    } else if (ch === "(") {
      tokens.push({ type: "lparen", value: ch, position: i++ });
    } else if (ch === ")") {
      tokens.push({ type: "rparen", value: ch, position: i++ });
    } else if (ch === ",") {
      tokens.push({ type: "comma", value: ch, position: i++ });
    } else if (ch === "?") {
      tokens.push({ type: "question", value: ch, position: i++ });
    } else if (ch === ":") {
      tokens.push({ type: "colon", value: ch, position: i++ });
    } else {
      const op = OPERATORS.find((candidate) => source.startsWith(candidate, i));
      if (!op) throw new FormulaError(`Unexpected character "${ch}"`, i);
      tokens.push({ type: "operator", value: op, position: i });
      i += op.length;
    }

    if (tokens.length > FORMULA_LIMITS.maxTokens) {
      throw new FormulaError(`Formula has more than ${FORMULA_LIMITS.maxTokens} tokens`);
    }
  }

  tokens.push({ type: "eof", value: "", position: source.length });
  return tokens;
}

// ---------------------------------------------------------------------------
// AST
// ---------------------------------------------------------------------------

export type FormulaNode =
  | { kind: "number"; value: number }
  | { kind: "variable"; name: string }
  | { kind: "unary"; operator: "-" | "+" | "!"; operand: FormulaNode }
  | { kind: "binary"; operator: BinaryOperator; left: FormulaNode; right: FormulaNode }
  | { kind: "conditional"; test: FormulaNode; consequent: FormulaNode; alternate: FormulaNode }
  | { kind: "call"; name: FormulaFunctionName; args: FormulaNode[] };

type BinaryOperator = "+" | "-" | "*" | "/" | "%" | "^" | "<" | "<=" | ">" | ">=" | "==" | "!=" | "&&" | "||";

// ---------------------------------------------------------------------------
// Functions (a fixed allow-list; arity checked at parse time)
// ---------------------------------------------------------------------------

const FUNCTIONS = {
  min: { minArgs: 1, maxArgs: 20, fn: (args: number[]) => Math.min(...args) },
  max: { minArgs: 1, maxArgs: 20, fn: (args: number[]) => Math.max(...args) },
  abs: { minArgs: 1, maxArgs: 1, fn: ([x]: number[]) => Math.abs(x!) },
  floor: { minArgs: 1, maxArgs: 1, fn: ([x]: number[]) => Math.floor(x!) },
  ceil: { minArgs: 1, maxArgs: 1, fn: ([x]: number[]) => Math.ceil(x!) },
  round: {
    minArgs: 1,
    maxArgs: 2,
    fn: ([x, places = 0]: number[]) => roundHalfUp(x!, Math.trunc(places)),
  },
  clamp: {
    minArgs: 3,
    maxArgs: 3,
    fn: ([x, lo, hi]: number[]) => Math.min(Math.max(x!, lo!), hi!),
  },
  if: { minArgs: 3, maxArgs: 3, fn: ([c, a, b]: number[]) => (c !== 0 ? a! : b!) },
} as const;

export type FormulaFunctionName = keyof typeof FUNCTIONS;
export const FORMULA_FUNCTIONS = Object.keys(FUNCTIONS) as FormulaFunctionName[];

function isFunctionName(name: string): name is FormulaFunctionName {
  return Object.prototype.hasOwnProperty.call(FUNCTIONS, name);
}

const KEYWORDS = new Set(["and", "or", "not", "true", "false"]);

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

class Parser {
  private index = 0;
  private depth = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): FormulaNode {
    if (this.peek().type === "eof") throw new FormulaError("Formula is empty");
    const node = this.expression();
    const next = this.peek();
    if (next.type !== "eof") throw new FormulaError(`Unexpected "${next.value}"`, next.position);
    return node;
  }

  private peek(): Token {
    return this.tokens[this.index]!;
  }

  private advance(): Token {
    return this.tokens[this.index++]!;
  }

  private matchOperator(...ops: string[]): string | null {
    const token = this.peek();
    if (token.type === "operator" && ops.includes(token.value)) {
      this.index++;
      return token.value;
    }
    if (token.type === "identifier" && ops.includes(token.value)) {
      this.index++;
      return token.value;
    }
    return null;
  }

  private expect(type: TokenType, label: string): Token {
    const token = this.peek();
    if (token.type !== type) {
      throw new FormulaError(
        `Expected ${label} but found "${token.value || "end of formula"}"`,
        token.position,
      );
    }
    return this.advance();
  }

  private nested<T>(fn: () => T): T {
    if (++this.depth > FORMULA_LIMITS.maxDepth) {
      throw new FormulaError(`Formula is nested more than ${FORMULA_LIMITS.maxDepth} levels deep`);
    }
    try {
      return fn();
    } finally {
      this.depth--;
    }
  }

  private expression(): FormulaNode {
    return this.nested(() => this.ternary());
  }

  private ternary(): FormulaNode {
    const test = this.or();
    if (this.peek().type === "question") {
      this.advance();
      const consequent = this.expression();
      this.expect("colon", '":"');
      const alternate = this.expression();
      return { kind: "conditional", test, consequent, alternate };
    }
    return test;
  }

  private or(): FormulaNode {
    let left = this.and();
    while (this.matchOperator("||", "or")) {
      left = { kind: "binary", operator: "||", left, right: this.and() };
    }
    return left;
  }

  private and(): FormulaNode {
    let left = this.equality();
    while (this.matchOperator("&&", "and")) {
      left = { kind: "binary", operator: "&&", left, right: this.equality() };
    }
    return left;
  }

  private equality(): FormulaNode {
    let left = this.comparison();
    let op: string | null;
    while ((op = this.matchOperator("==", "!="))) {
      left = { kind: "binary", operator: op as BinaryOperator, left, right: this.comparison() };
    }
    return left;
  }

  private comparison(): FormulaNode {
    let left = this.additive();
    let op: string | null;
    while ((op = this.matchOperator("<", "<=", ">", ">="))) {
      left = { kind: "binary", operator: op as BinaryOperator, left, right: this.additive() };
    }
    return left;
  }

  private additive(): FormulaNode {
    let left = this.term();
    let op: string | null;
    while ((op = this.matchOperator("+", "-"))) {
      left = { kind: "binary", operator: op as BinaryOperator, left, right: this.term() };
    }
    return left;
  }

  private term(): FormulaNode {
    let left = this.unary();
    let op: string | null;
    while ((op = this.matchOperator("*", "/", "%"))) {
      left = { kind: "binary", operator: op as BinaryOperator, left, right: this.unary() };
    }
    return left;
  }

  private unary(): FormulaNode {
    const op = this.matchOperator("-", "+", "!", "not");
    if (op) {
      return this.nested(() => ({
        kind: "unary" as const,
        operator: (op === "not" ? "!" : op) as "-" | "+" | "!",
        operand: this.unary(),
      }));
    }
    return this.power();
  }

  private power(): FormulaNode {
    const base = this.primary();
    if (this.matchOperator("^")) {
      return { kind: "binary", operator: "^", left: base, right: this.nested(() => this.unary()) };
    }
    return base;
  }

  private primary(): FormulaNode {
    const token = this.peek();
    switch (token.type) {
      case "number": {
        this.advance();
        const value = Number(token.value);
        if (!Number.isFinite(value))
          throw new FormulaError(`Invalid number "${token.value}"`, token.position);
        return { kind: "number", value };
      }
      case "lparen": {
        this.advance();
        const inner = this.expression();
        this.expect("rparen", '")"');
        return inner;
      }
      case "identifier": {
        this.advance();
        if (token.value === "true") return { kind: "number", value: 1 };
        if (token.value === "false") return { kind: "number", value: 0 };
        if (KEYWORDS.has(token.value)) {
          throw new FormulaError(`Unexpected keyword "${token.value}"`, token.position);
        }
        if (this.peek().type === "lparen") return this.call(token);
        return { kind: "variable", name: token.value };
      }
      default:
        throw new FormulaError(`Unexpected "${token.value || "end of formula"}"`, token.position);
    }
  }

  private call(nameToken: Token): FormulaNode {
    const name = nameToken.value;
    if (!isFunctionName(name)) {
      throw new FormulaError(`Unknown function "${name}"`, nameToken.position);
    }
    this.expect("lparen", '"("');
    const args: FormulaNode[] = [];
    if (this.peek().type !== "rparen") {
      do {
        args.push(this.expression());
      } while (this.peek().type === "comma" && this.advance());
    }
    this.expect("rparen", '")"');
    const spec = FUNCTIONS[name];
    if (args.length < spec.minArgs || args.length > spec.maxArgs) {
      const expected = spec.minArgs === spec.maxArgs ? `${spec.minArgs}` : `${spec.minArgs}-${spec.maxArgs}`;
      throw new FormulaError(
        `${name}() takes ${expected} argument(s), got ${args.length}`,
        nameToken.position,
      );
    }
    return { kind: "call", name, args };
  }
}

export function parseFormula(source: string): FormulaNode {
  return new Parser(tokenize(source)).parse();
}

/** Every variable name a formula reads, in first-use order. */
export function collectVariables(node: FormulaNode, into = new Set<string>()): Set<string> {
  switch (node.kind) {
    case "variable":
      into.add(node.name);
      break;
    case "unary":
      collectVariables(node.operand, into);
      break;
    case "binary":
      collectVariables(node.left, into);
      collectVariables(node.right, into);
      break;
    case "conditional":
      collectVariables(node.test, into);
      collectVariables(node.consequent, into);
      collectVariables(node.alternate, into);
      break;
    case "call":
      node.args.forEach((arg) => collectVariables(arg, into));
      break;
    case "number":
      break;
  }
  return into;
}

export interface FormulaValidation {
  valid: boolean;
  variables: string[];
  errors: string[];
}

/**
 * Validates a formula against the set of variables it is allowed to use.
 * Use this before saving a rule or component so unknown inputs are rejected
 * at configuration time rather than at payroll time.
 */
export function validateFormula(source: string, allowedVariables: Iterable<string>): FormulaValidation {
  const allowed = new Set(allowedVariables);
  try {
    const variables = [...collectVariables(parseFormula(source))];
    const unknown = variables.filter((name) => !allowed.has(name));
    return {
      valid: unknown.length === 0,
      variables,
      errors: unknown.map((name) => `Unknown variable "${name}"`),
    };
  } catch (error) {
    return { valid: false, variables: [], errors: [error instanceof Error ? error.message : String(error)] };
  }
}

// ---------------------------------------------------------------------------
// Evaluator
// ---------------------------------------------------------------------------

export type FormulaVariables = Readonly<Record<string, number>>;

function lookup(variables: FormulaVariables, name: string): number {
  // Own properties only: never fall through to Object.prototype.
  if (!Object.prototype.hasOwnProperty.call(variables, name)) {
    throw new FormulaError(`Variable "${name}" has no value`);
  }
  const value = variables[name];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new FormulaError(`Variable "${name}" is not a finite number`);
  }
  return value;
}

const truth = (value: boolean) => (value ? 1 : 0);

function evaluateNode(node: FormulaNode, variables: FormulaVariables): number {
  switch (node.kind) {
    case "number":
      return node.value;
    case "variable":
      return lookup(variables, node.name);
    case "unary": {
      const value = evaluateNode(node.operand, variables);
      if (node.operator === "-") return -value;
      if (node.operator === "!") return truth(value === 0);
      return value;
    }
    case "conditional":
      return evaluateNode(node.test, variables) !== 0
        ? evaluateNode(node.consequent, variables)
        : evaluateNode(node.alternate, variables);
    case "call": {
      if (node.name === "if") {
        // Lazy, so the untaken branch cannot fail (e.g. divide by zero).
        const [test, a, b] = node.args as [FormulaNode, FormulaNode, FormulaNode];
        return evaluateNode(test, variables) !== 0 ? evaluateNode(a, variables) : evaluateNode(b, variables);
      }
      const args = node.args.map((arg) => evaluateNode(arg, variables));
      return FUNCTIONS[node.name].fn(args);
    }
    case "binary": {
      if (node.operator === "&&") {
        return truth(evaluateNode(node.left, variables) !== 0 && evaluateNode(node.right, variables) !== 0);
      }
      if (node.operator === "||") {
        return truth(evaluateNode(node.left, variables) !== 0 || evaluateNode(node.right, variables) !== 0);
      }
      const left = evaluateNode(node.left, variables);
      const right = evaluateNode(node.right, variables);
      switch (node.operator) {
        case "+":
          return left + right;
        case "-":
          return left - right;
        case "*":
          return left * right;
        case "/":
          if (right === 0) throw new FormulaError("Division by zero");
          return left / right;
        case "%":
          if (right === 0) throw new FormulaError("Division by zero");
          return left % right;
        case "^":
          return left ** right;
        case "<":
          return truth(left < right);
        case "<=":
          return truth(left <= right);
        case ">":
          return truth(left > right);
        case ">=":
          return truth(left >= right);
        case "==":
          return truth(left === right);
        case "!=":
          return truth(left !== right);
      }
    }
  }
}

export function evaluateFormulaAst(node: FormulaNode, variables: FormulaVariables): number {
  const result = evaluateNode(node, variables);
  if (!Number.isFinite(result)) throw new FormulaError("Formula result is not a finite number");
  return result;
}

export function evaluateFormula(source: string, variables: FormulaVariables): number {
  return evaluateFormulaAst(parseFormula(source), variables);
}

// ---------------------------------------------------------------------------
// Rounding
// ---------------------------------------------------------------------------

/** Rounds half away from zero, correcting binary floating-point drift (1.005 -> 1.01). */
export function roundHalfUp(value: number, places = 0): number {
  const factor = 10 ** places;
  const shifted = Number((Math.abs(value) * factor).toPrecision(15));
  return (Math.sign(value) * Math.round(shifted)) / factor;
}
