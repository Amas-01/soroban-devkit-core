/**
 * examples/simulate.ts
 *
 * Simulate a real Soroban testnet contract call and print the result.
 *
 *   npx ts-node examples/simulate.ts
 *
 * Uses the token contract from soroban-devkit-contracts (read-only balance
 * call — no key needed).
 */
import { ContractSimulator, ArgEncoder } from "../src";

const TOKEN = "CCIHBZTH725SORDJYCH74HKP7GSSC52S6JT3BNH2JEQDLAKY5UXUSXST";
const HOLDER = "GC3BJ52UL6CBAJBSZRX5DIPHXUW6OGJFVWMQKV3GLBMXHEZ66BWLXZN6";

async function main() {
  const simulator = new ContractSimulator("testnet");
  const encoder = new ArgEncoder();

  console.log(`Simulating ${TOKEN}.balance(${HOLDER}) on testnet…`);

  const result = await simulator.simulate(
    TOKEN,
    "balance",
    encoder.encodeArgs([HOLDER]),
    HOLDER
  );

  if (result.success) {
    console.log("Return value:      ", result.returnValue);
    console.log("Min resource fee:  ", result.cost.minResourceFee, "stroops");
    console.log("Instructions:      ", result.footprint.instructions);
  } else {
    console.error("Simulation failed:", result.error);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
