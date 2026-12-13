import { Prisma } from "@/generated/prisma/client";

/**
 * Safe expression language for compensation formulas.
 *
 * This is NOT JavaScript and is never passed to eval or Function. The grammar is:
 *
 *   expr    := term (("+" | "-") term)*
 *   term    := unary (("*" | "/") unary)*
 *   unary   := "-" unary | primary
 *   primary := NUMBER | VARIABLE | FUNCTION "(" expr ("," expr)* ")" | "(" expr ")"
 *
 * Only the variables and functions listed below exist. Anything else is rejected
 * at parse time, with the position of the problem, before any value is used.
 * Arithmetic uses Prisma.Decimal (decimal.js), so results are exact to the digit,
 * with no floating-point drift.
 */

/** Variables a formula may read. Each rule declares the subset it uses. */
export const FORMULA_VARIABLES = [
  "base_amount",
  "hourly_rate",
  "daily_rate",
  "hours",
  "overtime_hours",
  "days",
  "value",
  "multiplier",
] as const;

export type FormulaVariable = (typeof FORMULA_VARIABLES)[number];

/** Functions a formula may call. */
export const FORMULA_FUNCTIONS = ["min", "max"] as const;

export const MAX_FORMULA_LENGTH = 300;
export const MAX_FORMULA_NODES = 120;

export class FormulaError extends Error {
  constructor(
    message: string,
    readonly position?: number,
  ) {
    super(message);
    this.name = "FormulaError";
  }
}

type Token =
  | { kind: "number"; value: string; pos: number }
  | { kind: "identifier"; value: string; pos: number }
  | { kind: "op"; value: "+" | "-" | "*" | "/" | "(" | ")" | ","; pos: number };

export type Node =
  | { kind: "number"; value: Prisma.Decimal }
  | { kind: "variable"; name: FormulaVariable }
  | { kind: "unary"; operand: Node }
  | { kind: "binary"; op: "+" | "-" | "*" | "/"; left: Node; right: Node }
  | { kind: "call"; name: (typeof FORMULA_FUNCTIONS)[number]; args: Node[] };

function tokenize(source: string): Token[] {
  if (source.length > MAX_FORMULA_LENGTH) {
    throw new FormulaError(`Formulas can be at most ${MAX_FORMULA_LENGTH} characters.`);
  }
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < source.length && /[0-9]/.test(source[i]!)) i++;
      if (source[i] === ".") {
        i++;
        const fractionStart = i;
        while (i < source.length && /[0-9]/.test(source[i]!)) i++;
        if (i === fractionStart) throw new FormulaError("A decimal point must be followed by digits.", start);
      }
      tokens.push({ kind: "number", value: source.slice(start, i), pos: start });
      continue;
    }
    if (/[a-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[a-z0-9_]/.test(source[i]!)) i++;
      tokens.push({ kind: "identifier", value: source.slice(start, i), pos: start });
      continue;
    }
    if ("+-*/(),".includes(ch)) {
      tokens.push({ kind: "op", value: ch as "+", pos: i });
      i++;
      continue;
    }
    throw new FormulaError(`Character "${ch}" is not allowed in a formula.`, i);
  }
  return tokens;
}

class Parser {
  private index = 0;
  private nodes = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    const node = this.expr();
    const rest = this.peek();
    if (rest) throw new FormulaError("Unexpected text after the formula.", rest.pos);
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.index];
  }

  private next(): Token {
    const token = this.tokens[this.index++];
    if (!token) throw new FormulaError("The formula ends too early.");
    return token;
  }

  private isOp(token: Token | undefined, value: string): boolean {
    return token?.kind === "op" && token.value === value;
  }

  private count(): void {
    this.nodes++;
    if (this.nodes > MAX_FORMULA_NODES) {
      throw new FormulaError(`Formulas can have at most ${MAX_FORMULA_NODES} parts.`);
    }
  }

  private expr(): Node {
    let left = this.term();
    while (this.isOp(this.peek(), "+") || this.isOp(this.peek(), "-")) {
      const op = (this.next() as { value: "+" | "-" }).value;
      const right = this.term();
      this.count();
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  private term(): Node {
    let left = this.unary();
    while (this.isOp(this.peek(), "*") || this.isOp(this.peek(), "/")) {
      const op = (this.next() as { value: "*" | "/" }).value;
      const right = this.unary();
      this.count();
      left = { kind: "binary", op, left, right };
    }
    return left;
  }

  private unary(): Node {
    if (this.isOp(this.peek(), "-")) {
      this.next();
      this.count();
      return { kind: "unary", operand: this.unary() };
    }
    return this.primary();
  }

  private primary(): Node {
    const token = this.next();
    this.count();
    if (token.kind === "number") {
      return { kind: "number", value: new Prisma.Decimal(token.value) };
    }
    if (token.kind === "identifier") {
      if (this.isOp(this.peek(), "(")) {
        if (!(FORMULA_FUNCTIONS as readonly string[]).includes(token.value)) {
          throw new FormulaError(`"${token.value}" is not an allowed function.`, token.pos);
        }
        this.next();
        const args: Node[] = [this.expr()];
        while (this.isOp(this.peek(), ",")) {
          this.next();
          args.push(this.expr());
        }
        const close = this.next();
        if (!this.isOp(close, ")")) throw new FormulaError("Expected a closing parenthesis.", close.pos);
        if (args.length !== 2)
          throw new FormulaError(`${token.value}() takes exactly two values.`, token.pos);
        return { kind: "call", name: token.value as "min", args };
      }
      if (!(FORMULA_VARIABLES as readonly string[]).includes(token.value)) {
        throw new FormulaError(`"${token.value}" is not a known variable.`, token.pos);
      }
      return { kind: "variable", name: token.value as FormulaVariable };
    }
    if (this.isOp(token, "(")) {
      const inner = this.expr();
      const close = this.next();
      if (!this.isOp(close, ")")) throw new FormulaError("Expected a closing parenthesis.", close.pos);
      return inner;
    }
    throw new FormulaError("A number, variable or function was expected here.", token.pos);
  }
}

/** Parses a formula into a syntax tree. Throws FormulaError with a position where possible. */
export function parseFormula(source: string): Node {
  if (!source.trim()) throw new FormulaError("Enter a formula.");
  return new Parser(tokenize(source)).parse();
}

/** The variables a parsed formula reads, in first-use order. */
export function variablesOf(node: Node, found: FormulaVariable[] = []): FormulaVariable[] {
  switch (node.kind) {
    case "variable":
      if (!found.includes(node.name)) found.push(node.name);
      break;
    case "unary":
      variablesOf(node.operand, found);
      break;
    case "binary":
      variablesOf(node.left, found);
      variablesOf(node.right, found);
      break;
    case "call":
      node.args.forEach((arg) => variablesOf(arg, found));
      break;
    case "number":
      break;
  }
  return found;
}

/**
 * Evaluates a parsed formula with exact decimal arithmetic. Every variable the
 * formula reads must be present in `inputs`; otherwise evaluation fails.
 */
export function evaluateFormula(
  node: Node,
  inputs: Partial<Record<FormulaVariable, Prisma.Decimal>>,
): Prisma.Decimal {
  const run = (current: Node): Prisma.Decimal => {
    switch (current.kind) {
      case "number":
        return current.value;
      case "variable": {
        const value = inputs[current.name];
        if (value === undefined) throw new FormulaError(`The input "${current.name}" was not provided.`);
        return value;
      }
      case "unary":
        return run(current.operand).negated();
      case "binary": {
        const left = run(current.left);
        const right = run(current.right);
        switch (current.op) {
          case "+":
            return left.plus(right);
          case "-":
            return left.minus(right);
          case "*":
            return left.times(right);
          case "/":
            if (right.isZero()) throw new FormulaError("The formula divides by zero for these inputs.");
            return left.dividedBy(right);
        }
        break;
      }
      case "call": {
        const [a, b] = current.args.map(run) as [Prisma.Decimal, Prisma.Decimal];
        return current.name === "min" ? Prisma.Decimal.min(a, b) : Prisma.Decimal.max(a, b);
      }
    }
    throw new FormulaError("The formula could not be evaluated.");
  };
  const result = run(node);
  if (!result.isFinite()) throw new FormulaError("The formula did not produce a finite amount.");
  return result;
}
