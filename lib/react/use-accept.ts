import { isServiceError, ServiceError } from "@handijitcom/data";
import { useRef } from "react";

import { useTreasuryTexts } from "./provider";

/**
 * Runs a write that may be refused with a question (`details.accept`): the refusal is shown with
 * how to say yes, and the same input sent once more is that yes. Another input is asked again.
 */
const useAccept = (): (<Result>(
  input: unknown,
  write: (yes: { accept?: string[] }) => Promise<Result>
) => Promise<Result>) => {
  const { askAgain } = useTreasuryTexts().screens.common;
  const answered = useRef<{ key: string; words: string[] }>({
    key: "",
    words: [],
  });
  return async (input, write) => {
    const key = JSON.stringify(input);
    const words = answered.current.key === key ? answered.current.words : [];
    try {
      return await write(words.length === 0 ? {} : { accept: words });
    } catch (refusal) {
      const word = isServiceError(refusal) ? refusal.details["accept"] : null;
      if (!isServiceError(refusal) || typeof word !== "string") throw refusal;
      answered.current = { key, words: [...words, word] };
      const { message, code, fields, details } = refusal;
      throw new ServiceError(`${message} ${askAgain}`, code, {
        fields,
        details,
        cause: refusal,
      });
    }
  };
};

export { useAccept };
