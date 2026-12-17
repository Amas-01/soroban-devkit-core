/**
 * examples/monitor.ts
 *
 * Watch a real Soroban testnet contract for events for a few seconds and
 * print any that arrive.
 *
 *   npx ts-node examples/monitor.ts
 *
 * Uses the token contract from soroban-devkit-contracts.
 */
import { ContractMonitor } from "../src";

const TOKEN = "CCIHBZTH725SORDJYCH74HKP7GSSC52S6JT3BNH2JEQDLAKY5UXUSXST";
const WATCH_MS = 10_000;

async function main() {
  const monitor = new ContractMonitor("testnet");

  console.log(`Watching ${TOKEN} for ${WATCH_MS / 1000}s…`);

  monitor
    .watch({
      contractIds: [TOKEN],
      pollingIntervalMs: 3000,
    })
    .on("event", (event) => {
      console.log(
        `[Ledger ${event.ledger}] ${event.type} — topics: ${JSON.stringify(event.decodedTopics)}`
      );
    })
    .on("error", (err) => {
      console.error("Monitor error:", err);
    });

  await monitor.start();

  // Stop after WATCH_MS
  await new Promise<void>((resolve) => setTimeout(resolve, WATCH_MS));
  monitor.stop();
  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
