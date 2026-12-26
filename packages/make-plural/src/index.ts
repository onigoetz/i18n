/**
 * make-plural -- https://github.com/eemeli/make-plural
 * https://github.com/eemeli/make-plural/blob/v4.3.0/src/make-plural.js
 * Copyright (c) 2014-2016 by Eemeli Aro <eemeli@gmail.com>
 *
 * Permission to use, copy, modify, and/or distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * The software is provided "as is" and the author disclaims all warranties
 * with regard to this software including all implied warranties of
 * merchantability and fitness. In no event shall the author be liable for
 * any special, direct, indirect, or consequential damages or any damages
 * whatsoever resulting from loss of use, data or profits, whether in an
 * action of contract, negligence or other tortious action, arising out of
 * or in connection with the use or performance of this software.
 */

// The syntax is based on http://unicode.org/reports/tr35/tr35-numbers.html#Language_Plural_Rules

type Context = { [key: string]: number };

export type Rules = { [key: string]: string };

function parse(cond: string, context: Context): string {
  if (cond === "i = 0 or n = 1") {
    return "n >= 0 && n <= 1";
  }
  if (cond === "i = 0,1") {
    return "n >= 0 && n < 2";
  }
  if (cond === "i = 1 and v = 0") {
    context.v0 = 1;
    return "n == 1 && v0";
  }
  return cond
    .replace(/([tv]) (!?)= 0/g, (_m, sym, noteq) => {
      const sn = `${sym}0`;
      context[sn] = 1;
      return noteq ? `!${sn}` : sn;
    })
    .replace(/\b[fintv]\b/g, (m) => {
      context[m] = 1;
      return m;
    })
    .replace(/([fin]) % (10+)/g, (_m, sym, num) => {
      const sn = sym + num;
      context[sn] = 1;
      return sn;
    })
    .replace(/n10+ = 0/g, "t0 && $&")
    .replace(/(\w+ (!?)= )([0-9.]+,[0-9.,]+)/g, (m, se, noteq, x) => {
      if (m === "n = 0,1") {
        return "(n == 0 || n == 1)";
      }
      if (noteq) {
        return se + x.split(",").join(` && ${se}`);
      }

      const joined = x.split(",").join(` || ${se}`);
      return `(${se}${joined})`;
    })
    .replace(/(\w+) (!?)= (\d+)\.\.(\d+)/g, (_m, sym, noteq, x0, x1) => {
      if (Number(x0) + 1 === Number(x1)) {
        return noteq
          ? `${sym} != ${x0} && ${sym} != ${x1}`
          : `(${sym} == ${x0} || ${sym} == ${x1})`;
      }
      if (noteq) {
        return `(${sym} < ${x0} || ${sym} > ${x1})`;
      }
      if (sym === "n") {
        context.t0 = 1;
        return `(t0 && n >= ${x0} && n <= ${x1})`;
      }
      return `(${sym} >= ${x0} && ${sym} <= ${x1})`;
    })
    .replace(/ and /g, " && ")
    .replace(/ or /g, " || ")
    .replace(/ = /g, " == ");
}

// Each operand is computed two ways:
// - fast: arithmetic, only valid for non-negative safe integers, which have no
//   fraction digits (f = t = v = 0) and where `n % 10` equals the last digit.
// - slow: from the string form, which handles decimals, strings like "1.0" whose
//   trailing zeros matter for `v`, and every other edge case.
// Fast values are numbers where the slow ones are strings. That is safe because the
// rules only compare operands with == / != / < / > against numbers, which coerce.
type Var = [name: string, fast: string, slow: string];

function operandVars(context: Context): Var[] {
  const vars: Var[] = [];
  if (context.i) {
    vars.push(["i", "n", "s[0]"]);
  }
  if (context.f || context.v) {
    vars.push(["f", "0", "s[1] || ''"]);
  }
  if (context.t) {
    vars.push(["t", "0", "(s[1] || '').replace(/0+$/, '')"]);
  }
  if (context.v) {
    vars.push(["v", "0", "f.length"]);
  }
  if (context.v0) {
    vars.push(["v0", "true", "!s[1]"]);
  }
  if (context.t0 || context.n10 || context.n100) {
    vars.push(["t0", "true", "Number(s[0]) == n"]);
  }
  return vars;
}

// Last digits of an operand, such as `i10` for `i % 10` or `n100` for `n % 100`
function moduloVars(context: Context): Var[] {
  const vars: Var[] = [];
  for (const k in context) {
    if (/^.10+$/.test(k)) {
      const k0 = k.startsWith("n") ? "t0 && s[0]" : k[0];
      const digits = k.slice(2).length;
      const fast = k.startsWith("f") ? "0" : `n % 1${"0".repeat(digits)}`;
      vars.push([k, fast, `${k0}.slice(-${digits})`]);
    }
  }
  return vars;
}

function printVars(context: Context): string {
  const vars = operandVars(context).concat(moduloVars(context));
  if (!vars.length) {
    return "";
  }

  const assign = (index: 1 | 2) =>
    vars.map((v) => `    ${v[0]} = ${v[index]};`).join("\n");

  return [
    `  var s, ${vars.map((v) => v[0]).join(", ")};`,
    `  if (typeof n === 'number' && n >= 0 && n <= ${Number.MAX_SAFE_INTEGER} && n % 1 === 0) {`,
    assign(1),
    "  } else {",
    "    s = String(n).split('.');",
    assign(2),
    "  }",
  ].join("\n");
}

function foldCond(str: string): string {
  return `  ${str};`.replace(/(.{1,78}) (\|\| |$) ?/gm, "$1\n          $2");
}

function compile(context: Context, rules: Rules): string {
  const cases = [];
  for (const r of Object.keys(rules)) {
    const cond = rules[r].trim().split(/\s*@\w*/)[0];
    const cat = r.replace("pluralRule-count-", "");
    if (cond) {
      cases.push([parse(cond, context), cat]);
    }
  }

  if (cases.length === 1) {
    return `(${cases[0][0]}) ? '${cases[0][1]}' : 'other'`;
  }

  return cases
    .map((c) => `(${c[0]}) ? '${c[1]}'`)
    .concat(["'other'"])
    .join("\n   : ");
}

export default function makePlural(
  rules: Rules,
): (value: number) => "zero" | "one" | "two" | "few" | "many" | "other" {
  if (!rules) {
    return () => "other";
  }

  const context = {};
  const compiled = compile(context, rules);

  // CLDR operands use the absolute value. Numbers are negated so they can
  // still take the fast path, strings lose their leading "-".
  const abs =
    "  if (n < 0) n = typeof n === 'number' ? -n : String(n).slice(1);";

  const body = [abs, printVars(context), foldCond(`return ${compiled}`)]
    .filter((line) => !/^[\s;]*$/.test(line))
    .map((line) => line.replace(/\s+$/gm, ""))
    .join("\n");

  // eslint-disable-next-line no-new-func
  return new Function("n", body) as (
    value: number,
  ) => "zero" | "one" | "two" | "few" | "many" | "other";
}
