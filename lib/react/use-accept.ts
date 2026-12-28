import { ProgramRefusalError } from "@handijitcom/app-kit";
import { isServiceError, ServiceError } from "@handijitcom/data";
import { useRef } from "react";

import { useTreasuryTexts } from "./provider";

/** The refusal with how to say yes in its sentence, of the class the calling screen knows it by. */
const asked = (refusal: ServiceError, message: string): Error => {
  const { code, fields, details } = refusal;
  return refusal instanceof ProgramRefusalError
    ? new ProgramRefusalError({
        ok: false,
        code,
        message,
        fields: [...fields],
        details,
      })
    : new ServiceError(message, code, { fields, details, cause: refusal });
};

/**
 * Runs a write that may be refused with a question (`details.accept`): the refusal is shown with
 * how to say yes, and the same input sent once more is that yes. Another input is asked again. For
 * a program's own dialog too, whether its call throws data's `ServiceError` or app-kit's
 * `ProgramRefusalError`: the error thrown on is of the same class.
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
      // By its shape: a program's call throws app-kit's `ProgramRefusalError`.
      const word = isServiceError(refusal) ? refusal.details["accept"] : null;
      if (!isServiceError(refusal) || typeof word !== "string") throw refusal;
      answered.current = { key, words: [...words, word] };
      throw asked(refusal, `${refusal.message} ${askAgain}`);
    }
  };
};

export { useAccept };
