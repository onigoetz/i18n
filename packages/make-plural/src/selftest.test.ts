import ordinals from "test-cldr-data/supplemental_ordinals.json" with {
  type: "json",
};
import plurals from "test-cldr-data/supplemental_plurals.json" with {
  type: "json",
};
import { describe, expect, test } from "vitest";

import makePlural from "./index.js";

const combined = {
  supplemental: {
    "plurals-type-cardinal": plurals.supplemental["plurals-type-cardinal"],
    "plurals-type-ordinal": ordinals.supplemental["plurals-type-ordinal"],
  },
};

function getTestValues(rules: {
  [key: string]: string;
}): [string, string, string[]][] {
  const tests: [string, string, string[]][] = [];

  for (const r of Object.keys(rules)) {
    const [cond, ...examples] = rules[r].trim().split(/\s*@\w*/);
    const cat = r.replace("pluralRule-count-", "");

    tests.push([
      cat,
      cond,
      examples
        .join(" ")
        .replace(/^[ ,]+|[ ,…]+$/g, "")
        .replace(/(0\.[0-9])~(1\.[1-9])/g, "$1 1.0 $2")
        .split(/[ ,~…]+/),
    ]);
  }

  return tests;
}

function testPluralData(type: "cardinal" | "ordinal", locale: string) {
  const key: "plurals-type-cardinal" | "plurals-type-ordinal" =
    `plurals-type-${type}` as any;
  const rules: { [key: string]: string } =
    combined.supplemental[key][locale as "en"];
  const fn = makePlural(rules);

  const testValues = getTestValues(rules);

  for (const [category, condition, values] of testValues) {
    for (const value of values) {
      // eslint-disable-next-line no-loop-func
      test(`${locale}: ${condition} = ${category}, ${value}`, () => {
        expect(fn(value as unknown as number)).toEqual(category);
        if (!/\.0+$/.test(value)) {
          expect(fn(Number(value))).toEqual(category);
        }
      });
    }
  }
}

describe("Cardinal rules", () => {
  for (const locale of Object.keys(
    combined.supplemental["plurals-type-cardinal"],
  )) {
    testPluralData("cardinal", locale);
  }
});

describe("Ordinal rules", () => {
  for (const locale of Object.keys(
    combined.supplemental["plurals-type-ordinal"],
  )) {
    testPluralData("ordinal", locale);
  }
});

// Non-negative integers take an arithmetic fast path. The same values passed as
// strings always take the string-based path, so both must agree.
describe("Integer fast path matches the string path", () => {
  const values = Array.from({ length: 1201 }, (_, i) => i).concat([
    1e4,
    1e5,
    1e6,
    1e6 + 1,
    2e6,
    123456789,
    Number.MAX_SAFE_INTEGER,
  ]);

  for (const type of ["cardinal", "ordinal"] as const) {
    const data = combined.supplemental[`plurals-type-${type}`];
    for (const locale of Object.keys(data)) {
      test(`${type} ${locale}`, () => {
        const fn = makePlural(data[locale as keyof typeof data]);
        for (const value of values) {
          expect(fn(value), String(value)).toEqual(
            fn(String(value) as unknown as number),
          );
        }
      });
    }
  }
});
