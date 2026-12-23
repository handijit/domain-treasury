import { describe, expect, test } from "vitest";

import { formatCashDifference } from "../../lib/react";

describe("a count's difference in words", () => {
  test("in lira and the day end's words when nothing is given", () => {
    expect(formatCashDifference(0)).toBe("Fark yok");
    expect(formatCashDifference(-100)).toBe("Eksik 1,00 TL");
    expect(formatCashDifference(123_456)).toBe("Fazla 1.234,56 TL");
  });

  test("in the till's currency and the program's words", () => {
    expect(formatCashDifference(-500, { currency: "USD" })).toMatch(
      /^Eksik .*5,00/
    );
    const texts = {
      noDifference: "Tamam",
      shortage: "{amount} açık",
      surplus: "{amount} fazla",
    };
    expect(formatCashDifference(0, { texts })).toBe("Tamam");
    expect(formatCashDifference(-100, { texts })).toBe("1,00 TL açık");
    expect(formatCashDifference(100, { texts })).toBe("1,00 TL fazla");
  });
});
