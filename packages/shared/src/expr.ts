/**
 * Tiny, safe expression evaluator used by catalog files.
 *
 * Grammar (JS-like precedence):
 *   ternary:  a ? b : c
 *   logic:    ||  &&  !
 *   compare:  == != < <= > >=
 *   math:     + - * / %   unary -
 *   atoms:    number, identifier (alias), (expr), fn(args)
 *   functions: round floor ceil abs min max bit(value, n)  (bit n of integer value)
 *
 * No eval / Function is ever used. Unknown aliases evaluate to 0 (and are reported
 * through the optional `onMissing` callback so the GUI can flag them).
 */

export type Scope = Record<string, number | null | undefined>;

type Node =
  | { t: "num"; v: number }
  | { t: "id"; n: string }
  | { t: "un"; op: "!" | "-"; a: Node }
  | { t: "bin"; op: string; a: Node; b: Node }
  | { t: "tern"; c: Node; a: Node; b: Node }
  | { t: "fn"; n: string; args: Node[] };

const FUNCS: Record<string, (...a: number[]) => number> = {
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  abs: (x) => Math.abs(x),
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  bit: (v, n) => (Math.trunc(v) >> Math.trunc(n)) & 1,
};

export const EXPR_FUNCTIONS = Object.keys(FUNCS);

interface Tok {
  k: "num" | "id" | "op" | "end";
  v: string;
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.eE]/.test(src[j])) {
        // allow exponent sign
        if ((src[j] === "e" || src[j] === "E") && (src[j + 1] === "+" || src[j + 1] === "-")) j++;
        j++;
      }
      out.push({ k: "num", v: src.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ k: "id", v: src.slice(i, j) });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
      out.push({ k: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/%<>!?:(),".includes(c)) {
      out.push({ k: "op", v: c });
      i++;
      continue;
    }
    throw new Error(`Unexpected character '${c}' at ${i} in expression: ${src}`);
  }
  out.push({ k: "end", v: "" });
  return out;
}

class Parser {
  private p = 0;
  constructor(private toks: Tok[], private src: string) {}
  private peek() {
    return this.toks[this.p];
  }
  private eat(v?: string) {
    const t = this.toks[this.p];
    if (v !== undefined && t.v !== v) throw new Error(`Expected '${v}' but got '${t.v || "end"}' in: ${this.src}`);
    this.p++;
    return t;
  }
  private isOp(v: string) {
    const t = this.peek();
    return t.k === "op" && t.v === v;
  }
  parse(): Node {
    const n = this.ternary();
    if (this.peek().k !== "end") throw new Error(`Unexpected '${this.peek().v}' in: ${this.src}`);
    return n;
  }
  private ternary(): Node {
    const c = this.or();
    if (this.isOp("?")) {
      this.eat("?");
      const a = this.ternary();
      this.eat(":");
      const b = this.ternary();
      return { t: "tern", c, a, b };
    }
    return c;
  }
  private bin(next: () => Node, ops: string[]): Node {
    let a = next();
    while (this.peek().k === "op" && ops.includes(this.peek().v)) {
      const op = this.eat().v;
      a = { t: "bin", op, a, b: next() };
    }
    return a;
  }
  private or = () => this.bin(this.and, ["||"]);
  private and = () => this.bin(this.eq, ["&&"]);
  private eq = () => this.bin(this.rel, ["==", "!="]);
  private rel = () => this.bin(this.add, ["<", "<=", ">", ">="]);
  private add = () => this.bin(this.mul, ["+", "-"]);
  private mul = () => this.bin(this.unary, ["*", "/", "%"]);
  private unary = (): Node => {
    if (this.isOp("!")) {
      this.eat();
      return { t: "un", op: "!", a: this.unary() };
    }
    if (this.isOp("-")) {
      this.eat();
      return { t: "un", op: "-", a: this.unary() };
    }
    return this.atom();
  };
  private atom(): Node {
    const t = this.peek();
    if (t.k === "num") {
      this.eat();
      const v = Number(t.v);
      if (Number.isNaN(v)) throw new Error(`Bad number '${t.v}' in: ${this.src}`);
      return { t: "num", v };
    }
    if (t.k === "id") {
      this.eat();
      if (this.isOp("(")) {
        this.eat("(");
        const args: Node[] = [];
        if (!this.isOp(")")) {
          args.push(this.ternary());
          while (this.isOp(",")) {
            this.eat(",");
            args.push(this.ternary());
          }
        }
        this.eat(")");
        if (!(t.v in FUNCS)) throw new Error(`Unknown function '${t.v}' in: ${this.src}`);
        return { t: "fn", n: t.v, args };
      }
      return { t: "id", n: t.v };
    }
    if (this.isOp("(")) {
      this.eat("(");
      const n = this.ternary();
      this.eat(")");
      return n;
    }
    throw new Error(`Unexpected '${t.v || "end"}' in: ${this.src}`);
  }
}

const cache = new Map<string, Node>();

export function compile(src: string): Node {
  let n = cache.get(src);
  if (!n) {
    n = new Parser(tokenize(src), src).parse();
    cache.set(src, n);
  }
  return n;
}

/** Aliases referenced by an expression (for validation and dependency tracking). */
export function aliasesOf(src: string): string[] {
  const out = new Set<string>();
  const walk = (n: Node): void => {
    switch (n.t) {
      case "id":
        out.add(n.n);
        break;
      case "un":
        walk(n.a);
        break;
      case "bin":
        walk(n.a);
        walk(n.b);
        break;
      case "tern":
        walk(n.c);
        walk(n.a);
        walk(n.b);
        break;
      case "fn":
        n.args.forEach(walk);
        break;
    }
  };
  walk(compile(src));
  return [...out];
}

export function evaluate(src: string, scope: Scope, onMissing?: (alias: string) => void): number {
  const run = (n: Node): number => {
    switch (n.t) {
      case "num":
        return n.v;
      case "id": {
        const v = scope[n.n];
        if (v === undefined) onMissing?.(n.n);
        return v == null || Number.isNaN(v) ? 0 : v;
      }
      case "un":
        return n.op === "!" ? (run(n.a) ? 0 : 1) : -run(n.a);
      case "tern":
        return run(n.c) ? run(n.a) : run(n.b);
      case "fn":
        return FUNCS[n.n](...n.args.map(run));
      case "bin": {
        if (n.op === "&&") return run(n.a) && run(n.b) ? 1 : 0;
        if (n.op === "||") return run(n.a) || run(n.b) ? 1 : 0;
        const a = run(n.a);
        const b = run(n.b);
        switch (n.op) {
          case "+":
            return a + b;
          case "-":
            return a - b;
          case "*":
            return a * b;
          case "/":
            return b === 0 ? 0 : a / b;
          case "%":
            return b === 0 ? 0 : a % b;
          case "==":
            return a === b ? 1 : 0;
          case "!=":
            return a !== b ? 1 : 0;
          case "<":
            return a < b ? 1 : 0;
          case "<=":
            return a <= b ? 1 : 0;
          case ">":
            return a > b ? 1 : 0;
          case ">=":
            return a >= b ? 1 : 0;
        }
        return 0;
      }
    }
  };
  return run(compile(src));
}

export const truthy = (src: string | undefined, scope: Scope): boolean =>
  src === undefined || src === "" ? false : evaluate(src, scope) !== 0;

/** printf-ish formatting: %d %03d %.1f %5.2f %s-less. Falls back to String(value). */
export function formatValue(value: number, fmt?: string): string {
  if (!fmt) return String(Math.round(value));
  const m = /^%(0?)(\d*)(?:\.(\d+))?([df])$/.exec(fmt);
  if (!m) return String(value);
  const [, zero, width, prec, kind] = m;
  let s = kind === "d" ? String(Math.round(value)) : value.toFixed(prec ? Number(prec) : 6);
  const neg = s.startsWith("-");
  if (neg) s = s.slice(1);
  const w = width ? Number(width) : 0;
  if (zero) s = s.padStart(neg ? w - 1 : w, "0");
  else s = s.padStart(w, " ");
  return (neg ? "-" : "") + s;
}
