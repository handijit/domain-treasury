import { createLocalClient } from "@handijitcom/data";
import type {
  TreasuryApi,
  TreasuryClient,
  TreasuryMethod,
} from "@handijitcom/domain-treasury";
import {
  TREASURY_API_METHODS,
  TREASURY_ERROR_REVIVERS,
  TREASURY_WRITE_METHODS,
} from "@handijitcom/domain-treasury";

/**
 * The service as the screens call it, through `@handijitcom/data`'s local client: every call goes
 * through the dispatcher and a structured clone, as an IPC round trip makes it, and a refusal
 * comes back as a `TreasuryError` with its code and fields. For tests, stories and a
 * single-process host; `readOnly` refuses the writes as an expired program does.
 */
const asTreasuryClient = (
  api: TreasuryApi,
  { readOnly }: { readOnly?: () => boolean } = {}
): TreasuryClient =>
  createLocalClient<TreasuryApi, TreasuryMethod>({
    methods: TREASURY_API_METHODS,
    service: api,
    writes: TREASURY_WRITE_METHODS,
    errors: TREASURY_ERROR_REVIVERS,
    ...(readOnly === undefined ? {} : { readOnly }),
  });

export { asTreasuryClient };
