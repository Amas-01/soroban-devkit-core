import { StrKey } from "@stellar/stellar-sdk";
import { NetworkConfig, ContractEvent, SimulationResult } from "./types";
import { isNetwork } from "./types";

/**
 * Runtime shape guard for `ContractEvent`. Catches an accidental field
 * rename/drop in a future refactor before it reaches a downstream consumer
 * (e.g. `soroban-devkit-cli`'s formatters) as a silent `undefined`.
 */
export function isContractEvent(value: unknown): value is ContractEvent {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.ledger === "number" &&
    typeof v.ledgerClosedAt === "string" &&
    typeof v.contractId === "string" &&
    typeof v.id === "string" &&
    (v.type === "contract" || v.type === "system" || v.type === "diagnostic") &&
    Array.isArray(v.topics) &&
    typeof v.data === "string"
  );
}

/**
 * Runtime shape guard for `SimulationResult`. See `isContractEvent` for why
 * this exists — same accidental-drift concern, for `ContractSimulator`'s
 * output instead of `EventDecoder`'s.
 */
export function isSimulationResult(value: unknown): value is SimulationResult {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const footprint = v.footprint as Record<string, unknown> | undefined;
  const cost = v.cost as Record<string, unknown> | undefined;
  return (
    typeof v.success === "boolean" &&
    typeof footprint === "object" &&
    footprint !== null &&
    typeof footprint.instructions === "number" &&
    typeof cost === "object" &&
    cost !== null &&
    typeof cost.minResourceFee === "string"
  );
}

/**
 * validation.ts
 *
 * Pure strkey validation helpers. Single Responsibility: is this string a
 * well-formed address of a given kind — nothing about encoding/decoding
 * values, which is ArgEncoder/EventDecoder's job.
 */

/**
 * Returns true if `value` is a syntactically valid Soroban contract ID
 * (a `C...` strkey) — correct length, base32 alphabet, version byte, and
 * checksum. Does not check that a contract is actually deployed at that
 * address, only that the string could be one.
 *
 * A length-56 string starting with "C" is not enough on its own: base32
 * excludes `0`, `1`, `8`, and `9`, and even a string using only valid
 * base32 characters can still fail the checksum. A caller-supplied
 * placeholder that merely looks like a contract ID — the kind that ends up
 * in a config file's alias map — passes an `isPlainStringRecord`-style
 * shape check without this.
 */
export function isValidContractId(value: string): boolean {
  if (typeof value !== "string") return false;
  return StrKey.isValidContract(value);
}

/**
 * Validate a custom `NetworkConfig` and return a list of human-readable
 * error messages. Returns an empty array when the config is valid.
 *
 * Mirrors the `validateConfig` pattern from `soroban-devkit-cli` so the CLI
 * can eventually import this helper instead of maintaining its own copy.
 *
 * Checks performed:
 * - `rpcUrl` must be a parseable URL with an `http:` or `https:` protocol.
 * - `networkPassphrase` must be a non-empty string.
 * - `network`, when present, must be one of the four known `Network` values.
 *
 * @example
 * ```ts
 * const errors = validateNetworkConfig(myConfig);
 * if (errors.length > 0) throw new Error(errors.join("\n"));
 * ```
 */
export function validateNetworkConfig(config: NetworkConfig): string[] {
  const errors: string[] = [];

  // Validate rpcUrl
  try {
    const url = new URL(config.rpcUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      errors.push(`rpcUrl must use http or https protocol, got "${url.protocol}".`);
    }
  } catch {
    errors.push(`rpcUrl is not a valid URL: "${config.rpcUrl}".`);
  }

  // Validate networkPassphrase
  if (typeof config.networkPassphrase !== "string" || config.networkPassphrase.trim().length === 0) {
    errors.push("networkPassphrase must be a non-empty string.");
  }

  // Validate network field when set
  if (config.network !== undefined && !isNetwork(config.network)) {
    errors.push(
      `network must be one of "mainnet", "testnet", "futurenet", or "local", got "${config.network}".`
    );
  }

  return errors;
}
