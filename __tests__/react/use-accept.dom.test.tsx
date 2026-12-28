import { ProgramRefusalError } from "@handijitcom/app-kit";
import { AppKitProvider, isBeingCorrected } from "@handijitcom/app-kit/react";
import { ServiceError } from "@handijitcom/data";
import {
  act,
  fireEvent,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import { useAccept } from "../../lib/react";

const question = (word: string) =>
  new ServiceError(`${word}?`, "BLOCKED", { details: { accept: word } });

const hook = () =>
  renderHook(() => useAccept(), { wrapper: AppKitProvider }).result;
const answer = async (sentence: string, name: string): Promise<void> => {
  // The sentence is drawn a step before its dialog opens: the button is there once it is open.
  await screen.findByText(sentence);
  fireEvent.click(await screen.findByRole("button", { name }));
};

describe("useAccept", () => {
  test("each question is asked, and the yes goes with the same input", async () => {
    const ask = hook();
    const write = vi.fn((yes: { accept?: string[] }) => {
      for (const word of ["low", "over"])
        if (yes.accept?.includes(word) !== true)
          return Promise.reject(question(word));
      return Promise.resolve("written");
    });
    const said = vi.fn();
    act(() => {
      void ask.current({ amount: 1 }, write).then(said);
    });
    await answer("low?", "Evet, yine de");
    await answer("over?", "Evet, yine de");
    await waitFor(() => {
      expect(said).toHaveBeenCalledWith("written");
    });
    expect(write.mock.calls).toEqual([
      [{}],
      [{ accept: ["low"] }],
      [{ accept: ["low", "over"] }],
    ]);
  });

  test("on 'Düzelt' the refusal itself is thrown on, known as one being corrected", async () => {
    const ask = hook();
    const refusal = new ProgramRefusalError({
      ok: false,
      code: "BLOCKED",
      message: "Kasada 50 TL var.",
      details: { accept: "insufficient_balance", held: 5_000 },
    });
    const caught = vi.fn();
    act(() => {
      ask.current(1, () => Promise.reject(refusal)).catch(caught);
    });
    await answer("Kasada 50 TL var.", "Düzelt");
    await waitFor(() => {
      expect(caught).toHaveBeenCalledWith(refusal);
    });
    expect(isBeingCorrected(refusal)).toBe(true);
  });

  test("a refusal that is no question comes through as it is", async () => {
    const ask = hook();
    const plain = new ServiceError("Olmaz.", "WRONG_STATUS");
    await expect(ask.current({}, () => Promise.reject(plain))).rejects.toBe(
      plain
    );
    const broken = new Error("pipe");
    await expect(ask.current({}, () => Promise.reject(broken))).rejects.toBe(
      broken
    );
  });
});
