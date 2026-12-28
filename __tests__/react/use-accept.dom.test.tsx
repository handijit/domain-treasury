import { ServiceError } from "@handijitcom/data";
import { renderHook } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { TREASURY_TEXTS } from "../../lib/index";
import { useAccept } from "../../lib/react/use-accept";

const question = (word: string) =>
  new ServiceError(`${word}?`, "BLOCKED", { details: { accept: word } });

describe("useAccept", () => {
  test("the same input once more is the yes, question after question", async () => {
    const { result } = renderHook(() => useAccept());
    const write = vi.fn((yes: { accept?: string[] }) => {
      for (const word of ["low", "over"])
        if (yes.accept?.includes(word) !== true) throw question(word);
      return Promise.resolve("written");
    });
    const send = (amount: number) =>
      result.current({ amount }, (yes) => Promise.resolve(yes).then(write));
    await expect(send(1)).rejects.toMatchObject({
      message: `low? ${TREASURY_TEXTS.screens.common.askAgain}`,
      code: "BLOCKED",
      details: { accept: "low" },
    });
    await expect(send(1)).rejects.toMatchObject({
      details: { accept: "over" },
    });
    // Another input is asked from the start.
    await expect(send(2)).rejects.toMatchObject({ details: { accept: "low" } });
    await expect(send(2)).rejects.toMatchObject({
      details: { accept: "over" },
    });
    expect(await send(2)).toBe("written");
    expect(write).toHaveBeenLastCalledWith({ accept: ["low", "over"] });
  });

  test("a refusal that is no question comes through as it is", async () => {
    const { result } = renderHook(() => useAccept());
    const plain = new ServiceError("Olmaz.", "WRONG_STATUS");
    await expect(result.current({}, () => Promise.reject(plain))).rejects.toBe(
      plain
    );
    const broken = new Error("pipe");
    await expect(result.current({}, () => Promise.reject(broken))).rejects.toBe(
      broken
    );
  });
});
