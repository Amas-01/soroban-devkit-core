/**
 * Compile-time half of the `Network` / `NETWORK_CONFIGS` drift check
 * (issue #120). Not a test file itself — tests/types.test.ts imports
 * EXPECTED_NETWORKS for the runtime half and type-checks this file with the
 * TypeScript compiler, because `npm test` (ts-jest with isolatedModules)
 * only transpiles and `npm run build` doesn't cover tests/.
 */
import { NETWORK_CONFIGS, Network } from "../src/types";

/**
 * Every supported network, spelled out once at runtime. The type-level
 * checks below pin this to the `Network` union; the runtime test pins it
 * to `NETWORK_CONFIGS`' real keys.
 */
export const EXPECTED_NETWORKS = ["mainnet", "testnet", "futurenet", "local"] as const;

/** True only when A and B are exactly the same type (not merely assignable). */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

type Assert<T extends true> = T;

/** Fails to compile if `Network` gains or loses a member without this list. */
export type NetworkMatchesExpected = Assert<Equals<Network, (typeof EXPECTED_NETWORKS)[number]>>;

/** Fails to compile if `NETWORK_CONFIGS`' declared keys drift from `Network`. */
export type ConfigKeysMatchNetwork = Assert<Equals<keyof typeof NETWORK_CONFIGS, Network>>;
