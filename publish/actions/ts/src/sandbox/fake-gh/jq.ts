// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * A MINI jq for the fake gh (gov sandbox, plan T02).
 *
 * Real `gh ... --jq EXPR` runs EXPR (gojq) over the reply and prints the result. gov uses about twenty-five
 * distinct expressions, all simple, so the fake carries a small evaluator instead of needing jq on the user's
 * machine. It is deliberately NOT jq: only the forms below exist, and anything else throws `JqUnsupported` naming
 * the expression, so a new gov expression shows up as a clear failure and a new test row, never as a wrong answer.
 *
 *   .  .a  .a.b  .[]  .a[]  .[].b          paths and iteration
 *   A | B                                  pipe
 *   A // B                                 alternative (left when it is neither null nor false)
 *   A == B  A != B                         comparison
 *   select(COND)  length  empty  @json     the functions seen in gov
 *   [ A ]  { k: A, k2: B }                 array and object construction
 *   "text"  123  null  true  false         literals
 *
 * OUTPUT follows gh: a string prints raw, anything else as compact JSON with object keys SORTED (gojq sorts them;
 * the recorded `{"more":false,"repos":[...]}` came from a constructor that wrote repos first).
 */

export class JqUnsupported extends Error {
  constructor(readonly expr: string, why: string) {
    super(`sandbox gh: jq expression not supported (${why}): ${expr}`);
    this.name = "JqUnsupported";
  }
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

type Node =
  | { t: "id" }
  | { t: "field"; name: string; from: Node }
  | { t: "iter"; from: Node }
  | { t: "pipe"; l: Node; r: Node }
  | { t: "alt"; l: Node; r: Node }
  | { t: "cmp"; op: "==" | "!="; l: Node; r: Node }
  | { t: "lit"; v: Json }
  | { t: "arr"; e: Node | null }
  | { t: "obj"; entries: { k: string; v: Node }[] }
  | { t: "fn"; name: "select" | "length" | "empty" | "json"; arg?: Node };

// ----------------------------------------------------------------------------------------------------- tokens
interface Tok { k: string; v: string }

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith("//", i)) { out.push({ k: "//", v: "//" }); i += 2; continue; }
    if (src.startsWith("==", i) || src.startsWith("!=", i)) { out.push({ k: "cmp", v: src.slice(i, i + 2) }); i += 2; continue; }
    if ("|[]{}():,.".includes(c)) { out.push({ k: c, v: c }); i++; continue; }
    if (c === "@") {
      const m = /^@[a-z0-9]+/.exec(src.slice(i));
      if (!m) throw new JqUnsupported(src, "stray @");
      out.push({ k: "fmt", v: m[0] }); i += m[0].length; continue;
    }
    if (c === '"') {
      let j = i + 1; let s = "";
      while (j < src.length && src[j] !== '"') {
        if (src[j] === "\\" && j + 1 < src.length) { s += src[j + 1]; j += 2; } else { s += src[j]; j++; }
      }
      if (src[j] !== '"') throw new JqUnsupported(src, "unterminated string");
      out.push({ k: "str", v: s }); i = j + 1; continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(src.slice(i));
    if (num) { out.push({ k: "num", v: num[0] }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { out.push({ k: "id", v: id[0] }); i += id[0].length; continue; }
    throw new JqUnsupported(src, `unexpected '${c}'`);
  }
  return out;
}

// ----------------------------------------------------------------------------------------------------- parser
class Parser {
  private p = 0;
  constructor(private readonly toks: Tok[], private readonly src: string) {}
  private peek(): Tok | undefined { return this.toks[this.p]; }
  private eat(k: string): Tok {
    const t = this.toks[this.p];
    if (!t || t.k !== k) throw new JqUnsupported(this.src, `expected '${k}'${t ? ` but found '${t.v}'` : " at the end"}`);
    this.p++; return t;
  }
  private is(k: string): boolean { return this.peek()?.k === k; }

  parse(): Node {
    const n = this.pipe();
    if (this.p < this.toks.length) throw new JqUnsupported(this.src, `unexpected '${this.toks[this.p]!.v}'`);
    return n;
  }
  private pipe(): Node {
    let l = this.alt();
    while (this.is("|")) { this.p++; l = { t: "pipe", l, r: this.alt() }; }
    return l;
  }
  private alt(): Node {
    const l = this.cmp();
    if (this.is("//")) { this.p++; return { t: "alt", l, r: this.alt() }; }
    return l;
  }
  private cmp(): Node {
    const l = this.postfix();
    if (this.is("cmp")) { const op = this.eat("cmp").v as "==" | "!="; return { t: "cmp", op, l, r: this.postfix() }; }
    return l;
  }
  /** A path: `.a.b[]`, or a primary followed by `.field` / `[]`. */
  private postfix(): Node {
    let n = this.primary();
    for (;;) {
      if (this.is("[") && this.toks[this.p + 1]?.k === "]") { this.p += 2; n = { t: "iter", from: n }; continue; }
      if (this.is(".") && this.toks[this.p + 1]?.k === "id") { this.p++; n = { t: "field", name: this.eat("id").v, from: n }; continue; }
      if (this.is(".") && this.toks[this.p + 1]?.k === "[" && this.toks[this.p + 2]?.k === "]") { this.p += 3; n = { t: "iter", from: n }; continue; }
      return n;
    }
  }
  private primary(): Node {
    const t = this.peek();
    if (!t) throw new JqUnsupported(this.src, "empty expression");
    if (t.k === ".") {
      this.p++;
      const nx = this.peek();
      if (nx?.k === "id") { this.p++; return { t: "field", name: nx.v, from: { t: "id" } }; }
      if (nx?.k === "[" && this.toks[this.p + 1]?.k === "]") { this.p += 2; return { t: "iter", from: { t: "id" } }; }
      return { t: "id" };
    }
    if (t.k === "(") { this.p++; const n = this.pipe(); this.eat(")"); return n; }
    if (t.k === "[") { this.p++; if (this.is("]")) { this.p++; return { t: "arr", e: null }; } const e = this.pipe(); this.eat("]"); return { t: "arr", e }; }
    if (t.k === "{") return this.object();
    if (t.k === "str") { this.p++; return { t: "lit", v: t.v }; }
    if (t.k === "num") { this.p++; return { t: "lit", v: Number(t.v) }; }
    if (t.k === "fmt") {
      this.p++;
      if (t.v !== "@json") throw new JqUnsupported(this.src, `format ${t.v}`);
      return { t: "fn", name: "json" };
    }
    if (t.k === "id") {
      this.p++;
      switch (t.v) {
        case "null": return { t: "lit", v: null };
        case "true": return { t: "lit", v: true };
        case "false": return { t: "lit", v: false };
        case "empty": return { t: "fn", name: "empty" };
        case "length": return { t: "fn", name: "length" };
        case "select": { this.eat("("); const arg = this.pipe(); this.eat(")"); return { t: "fn", name: "select", arg }; }
        default: throw new JqUnsupported(this.src, `function ${t.v}`);
      }
    }
    throw new JqUnsupported(this.src, `unexpected '${t.v}'`);
  }
  private object(): Node {
    this.eat("{");
    const entries: { k: string; v: Node }[] = [];
    while (!this.is("}")) {
      const kt = this.peek();
      if (!kt || (kt.k !== "id" && kt.k !== "str")) throw new JqUnsupported(this.src, "object key");
      this.p++;
      this.eat(":");
      entries.push({ k: kt.v, v: this.alt() });
      if (this.is(",")) this.p++;
    }
    this.eat("}");
    return { t: "obj", entries };
  }
}

// ----------------------------------------------------------------------------------------------------- evaluation
const truthy = (v: Json): boolean => v !== null && v !== false;

function evalNode(n: Node, input: Json, src: string): Json[] {
  switch (n.t) {
    case "id": return [input];
    case "lit": return [n.v];
    case "field": return evalNode(n.from, input, src).map((v) => {
      if (v === null) return null;
      if (typeof v !== "object" || Array.isArray(v)) throw new JqUnsupported(src, `cannot index ${Array.isArray(v) ? "an array" : typeof v} with "${n.name}"`);
      return (v as { [k: string]: Json })[n.name] ?? null;
    });
    case "iter": return evalNode(n.from, input, src).flatMap((v) => {
      if (Array.isArray(v)) return v;
      if (v !== null && typeof v === "object") return Object.values(v);
      throw new JqUnsupported(src, `cannot iterate over ${v === null ? "null" : typeof v}`);
    });
    case "pipe": return evalNode(n.l, input, src).flatMap((v) => evalNode(n.r, v, src));
    case "alt": {
      const l = evalNode(n.l, input, src).filter(truthy);
      return l.length ? l : evalNode(n.r, input, src);
    }
    case "cmp": {
      const ls = evalNode(n.l, input, src); const rs = evalNode(n.r, input, src);
      return ls.flatMap((a) => rs.map((b) => (JSON.stringify(a) === JSON.stringify(b)) === (n.op === "==")));
    }
    case "arr": return [n.e === null ? [] : evalNode(n.e, input, src)];
    case "obj": {
      const o: { [k: string]: Json } = {};
      for (const e of n.entries) o[e.k] = evalNode(e.v, input, src)[0] ?? null;
      return [o];
    }
    case "fn":
      switch (n.name) {
        case "empty": return [];
        case "json": return [JSON.stringify(sortKeys(input))];
        case "length":
          if (input === null) return [0];
          if (typeof input === "string" || Array.isArray(input)) return [input.length];
          if (typeof input === "object") return [Object.keys(input).length];
          if (typeof input === "number") return [Math.abs(input)];
          throw new JqUnsupported(src, "length of a boolean");
        case "select": return evalNode(n.arg!, input, src).some(truthy) ? [input] : [];
      }
  }
}

function sortKeys(v: Json): Json {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v !== null && typeof v === "object") {
    const o: { [k: string]: Json } = {};
    for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]!);
    return o;
  }
  return v;
}

/** Evaluate `expr` over `input` and return the results the way gh prints them: one string per output. */
export function jq(expr: string, input: unknown): string[] {
  const ast = new Parser(tokenize(expr), expr).parse();
  return evalNode(ast, input as Json, expr).map((v) => (typeof v === "string" ? v : JSON.stringify(sortKeys(v))));
}

/** Parse only: does the mini jq understand this expression? (The source-scan test uses it for every jq gov passes.) */
export function checkJq(expr: string): void {
  new Parser(tokenize(expr), expr).parse();
}
