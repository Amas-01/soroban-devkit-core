/**
 * examples/decode-event.ts
 *
 * Decode real base64 XDR event blobs into plain JavaScript values.
 *
 *   npx ts-node examples/decode-event.ts
 *
 * The blobs below are real event fields captured from a live testnet
 * event-rich.emit_time_types transaction.
 */
import { EventDecoder } from "../src";

const decoder = new EventDecoder();

// Timepoint event (scvTimepoint)
const timepointBlob = "AAAABwAAAABlU/EA";
// Duration event (scvDuration)
const durationBlob = "AAAACAAAAAAAAA4Q";

console.log("Decoding timepoint event:", timepointBlob);
console.log("  =>", decoder.decodeData(timepointBlob));

console.log("Decoding duration event: ", durationBlob);
console.log("  =>", decoder.decodeData(durationBlob));

// Decode a full ContractEvent shape
const rawEvent = {
  ledger: 1234567,
  ledgerClosedAt: "2024-01-01T00:00:00Z",
  contractId: "CCIHBZTH725SORDJYCH74HKP7GSSC52S6JT3BNH2JEQDLAKY5UXUSXST",
  id: "0000000000000001",
  type: "contract" as const,
  topics: [
    "AAAADwAAAAh0cmFuc2Zlcg==", // scvSymbol "transfer"
    "AAAAEgAAAAAAAAAAFbCFxJDpn9PcLmNDxkRBN5KZTMwBgqj3HWWQGBAB+5A=", // scvAddress
  ],
  data: "AAAACgAAAAAAAAAAAAAAAAAAAAA=", // scvI128 0
};

const decoded = decoder.decode(rawEvent);
console.log("\nDecoded full event:");
console.log("  decodedTopics:", decoded.decodedTopics);
console.log("  decodedData:  ", decoded.decodedData);
