import plurals from "test-cldr-data/supplemental_plurals.json" with {
  type: "json",
};
import { expect, test } from "vitest";

import makePlural, { type Rules } from "./index.js";

const enCardinal = {
  "pluralRule-count-one": "i = 1 and v = 0 @integer 1",
  "pluralRule-count-other":
    " @integer 0, 2~16, 100, 1000, 10000, 100000, 1000000, … @decimal 0.0~1.5, 10.0, 100.0, 1000.0, 10000.0, 100000.0, 1000000.0, …",
};

const enOrdinal = {
  "pluralRule-count-one":
    "n % 10 = 1 and n % 100 != 11 @integer 1, 21, 31, 41, 51, 61, 71, 81, 101, 1001, …",
  "pluralRule-count-two":
    "n % 10 = 2 and n % 100 != 12 @integer 2, 22, 32, 42, 52, 62, 72, 82, 102, 1002, …",
  "pluralRule-count-few":
    "n % 10 = 3 and n % 100 != 13 @integer 3, 23, 33, 43, 53, 63, 73, 83, 103, 1003, …",
  "pluralRule-count-other":
    " @integer 0, 4~18, 100, 1000, 10000, 100000, 1000000, …",
};

const enOrdinalReduced = {
  "pluralRule-count-one": "n % 10 = 1 and n % 100 != 11",
  "pluralRule-count-two": "n % 10 = 2 and n % 100 != 12",
  "pluralRule-count-few": "n % 10 = 3 and n % 100 != 13",
};

test("Answer with 'other' in case of no data", () => {
  const m = makePlural(undefined as unknown as Rules);

  expect(m(1)).toEqual("other");
  expect(m(21)).toEqual("other");
  expect(m(72)).toEqual("other");
  expect(m(33)).toEqual("other");
  expect(m(8)).toEqual("other");
});

test("EN Cardinal Plurals", () => {
  const m = makePlural(enCardinal);

  expect(m(1)).toEqual("one");
  expect(m(2)).toEqual("other");
  expect(m(3)).toEqual("other");
});

test("EN Ordinal Plurals", () => {
  const m = makePlural(enOrdinal);

  expect(m(1)).toEqual("one");
  expect(m(21)).toEqual("one");
  expect(m(72)).toEqual("two");
  expect(m(33)).toEqual("few");
  expect(m(8)).toEqual("other");
});

test("EN Ordinal Plurals, Reduced CLDR data", () => {
  const m = makePlural(enOrdinalReduced);

  expect(m(1)).toEqual("one");
  expect(m(21)).toEqual("one");
  expect(m(72)).toEqual("two");
  expect(m(33)).toEqual("few");
  expect(m(8)).toEqual("other");
});

test("AR Cardinal Plurals", () => {
  const m = makePlural(plurals.supplemental["plurals-type-cardinal"].ar);

  expect(m(0)).toEqual("zero");
  expect(m(1)).toEqual("one");
  expect(m(2)).toEqual("two");
  expect(m(4)).toEqual("few");
  expect(m(80)).toEqual("many");
  expect(m(104)).toEqual("few");
  expect(m(111)).toEqual("many");
  expect(m(1.1)).toEqual("other");
  expect(m(100)).toEqual("other");
});

test("SHI Cardinal Plurals", () => {
  const m = makePlural(plurals.supplemental["plurals-type-cardinal"].shi);

  expect(m(0)).toEqual("one");
  expect(m(1)).toEqual("one");
  expect(m(2)).toEqual("few");
  expect(m(4)).toEqual("few");
  expect(m(80)).toEqual("other");
  expect(m(104)).toEqual("other");
  expect(m(111)).toEqual("other");
  expect(m(1.1)).toEqual("other");
  expect(m(100)).toEqual("other");
});

test("FR Cardinal Plurals", () => {
  const m = makePlural(plurals.supplemental["plurals-type-cardinal"].fr);

  expect(m(0)).toEqual("one");
  expect(m(1)).toEqual("one");
  expect(m(2)).toEqual("other");
  expect(m(4)).toEqual("other");
  expect(m(80)).toEqual("other");
  expect(m(104)).toEqual("other");
  expect(m(111)).toEqual("other");
  expect(m(1.1)).toEqual("one");
  expect(m(100)).toEqual("other");
});

test("IS Cardinal Plurals", () => {
  const m = makePlural(plurals.supplemental["plurals-type-cardinal"].is);

  expect(m(0)).toEqual("other");
  expect(m(1)).toEqual("one");
  expect(m(2)).toEqual("other");
  expect(m(4)).toEqual("other");
  expect(m(80)).toEqual("other");
  expect(m(104)).toEqual("other");
  expect(m(111)).toEqual("other");
  expect(m(1.1)).toEqual("one");
  expect(m(100)).toEqual("other");
});

test("FIL Cardinal Plurals", () => {
  const m = makePlural(plurals.supplemental["plurals-type-cardinal"].fil);

  expect(m(0)).toEqual("one");
  expect(m(1)).toEqual("one");
  expect(m(2)).toEqual("one");
  expect(m(4)).toEqual("other");
  expect(m(5)).toEqual("one");
  expect(m(80)).toEqual("one");
  expect(m(104)).toEqual("other");
  expect(m(111)).toEqual("one");
  expect(m(1.1)).toEqual("one");
  expect(m(100)).toEqual("one");
});

test("SI Cardinal Plurals", () => {
  const m = makePlural(plurals.supplemental["plurals-type-cardinal"].si);

  expect(m(0)).toEqual("one");
  expect(m(1)).toEqual("one");
  expect(m(2)).toEqual("other");
  expect(m(4)).toEqual("other");
  expect(m(80)).toEqual("other");
  expect(m(104)).toEqual("other");
  expect(m(111)).toEqual("other");
  expect(m(1.1)).toEqual("other");
  expect(m(100)).toEqual("other");
});

// CLDR plural operands use the absolute value of the number
test("Negative numbers get the category of their absolute value", () => {
  const ar = makePlural(plurals.supplemental["plurals-type-cardinal"].ar);
  expect(ar(-3)).toEqual("few");
  expect(ar(-11)).toEqual("many");
  expect(ar("-3" as unknown as number)).toEqual("few");

  const en = makePlural(enCardinal);
  expect(en(-1)).toEqual("one");
  expect(en("-1.0" as unknown as number)).toEqual("other");

  const fr = makePlural(plurals.supplemental["plurals-type-cardinal"].fr);
  expect(fr(-1.5)).toEqual("one");

  const ordinal = makePlural(enOrdinal);
  expect(ordinal(-21)).toEqual("one");
  expect(ordinal(-33)).toEqual("few");
});

test("Every locale treats -x like x", () => {
  const values = [
    0, 1, 2, 3, 5, 6, 11, 12, 21, 22, 101, 111, 1000000, 0.5, 1.5, 2.5, 10.1,
  ];
  const strings = ["1.0", "1.50", "3.00", "21.1"];
  const cardinal: { [locale: string]: Rules } =
    plurals.supplemental["plurals-type-cardinal"];

  for (const locale of Object.keys(cardinal)) {
    const m = makePlural(cardinal[locale]);
    for (const v of values) {
      expect(m(-v), `${locale} -${v}`).toEqual(m(v));
    }
    for (const s of strings) {
      expect(m(`-${s}` as unknown as number), `${locale} -"${s}"`).toEqual(
        m(s as unknown as number),
      );
    }
  }
});
