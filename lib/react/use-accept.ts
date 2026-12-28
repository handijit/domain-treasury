import { useAcceptQuestion } from "@handijitcom/app-kit/react";
import { useCallback } from "react";

/**
 * A write that may be refused with a question (`details.accept`), for a program's own dialog:
 * app-kit's question is asked and "Evet, yine de" sends the same input with the yes. On "Düzelt"
 * the refusal is thrown on: app-kit's `isBeingCorrected` tells it from one still to be shown. The
 * input is the caller's own copy of what it sends; `write` gives the yes.
 */
const useAccept = (): (<Result>(
  input: unknown,
  write: (yes: { accept?: string[] }) => Promise<Result>
) => Promise<Result>) => {
  const ask = useAcceptQuestion();
  return useCallback(
    async (_input, write) => {
      let refusal: unknown;
      const written = await ask(async (yes) => {
        try {
          return { result: await write(yes) };
        } catch (cause) {
          refusal = cause;
          throw cause;
        }
      });
      if (written === null) throw refusal;
      return written.result;
    },
    [ask]
  );
};

export { useAccept };
