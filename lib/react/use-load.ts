import { useCallback, useEffect, useState } from "react";

import { useTreasury } from "./provider";

/** What a screen's query holds. */
type Load<Value> = {
  data: Value | null;
  error: string | null;
  isLoading: boolean;
  reload: () => void;
};

type Answer<Value> = {
  request: string;
  data: Value | null;
  error: string | null;
};

/**
 * Runs `load` when `key` changes and after every write (`version`), keeping the last answer
 * on screen while the next one comes; an answer that comes after a newer request is dropped.
 */
const useLoad = <Value>(
  load: () => Promise<Value>,
  key: string
): Load<Value> => {
  const { version, messageOf } = useTreasury();
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<Answer<Value>>({
    request: "",
    data: null,
    error: null,
  });
  const request = `${key}\u0000${String(version)}\u0000${String(round)}`;
  useEffect(() => {
    let isCurrent = true;
    load().then(
      (value) => {
        if (isCurrent) setAnswer({ request, data: value, error: null });
      },
      (failure: unknown) => {
        if (isCurrent) {
          setAnswer((current) => ({
            request,
            data: current.data,
            error: messageOf(failure),
          }));
        }
      }
    );
    return () => {
      isCurrent = false;
    };
    // `load` is a new function every render; `request` says when it asks something else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, messageOf]);
  const reload = useCallback(() => {
    setRound((current) => current + 1);
  }, []);
  return {
    data: answer.data,
    error: answer.error,
    isLoading: answer.request !== request,
    reload,
  };
};

export { useLoad };
export type { Load };
