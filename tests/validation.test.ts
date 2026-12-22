import { isValidContractId, validateNetworkConfig, isContractEvent, isSimulationResult } from "../src/validation";
import { ContractSimulator } from "../src/simulator";
import { EventDecoder } from "../src/decoder";
import { ArgEncoder } from "../src/encoder";

describe("isValidContractId", () => {
  it("accepts a real deployed contract ID", () => {
    // soroban-devkit-contracts' token, from ADDRESSES.md.
    expect(isValidContractId("CCEQRERHTDQU5Q45JRBRWSFF6QS22TWRURAIOH27FK23ZPOB6YNXRHSX")).toBe(
      true
    );
  });

  it("rejects a placeholder that merely looks the right length", () => {
    // This is the exact string an external PR used as a config example —
    // 56 characters starting with C, but not valid base32 (0/1/8/9 aren't
    // in the base32 alphabet) and fails StrKey's checksum regardless.
    expect(isValidContractId("CABCDEF01234567890ABCDEF01234567890ABCDEF01234567890AB")).toBe(
      false
    );
  });

  it("rejects a G... account address — not a contract ID", () => {
    expect(isValidContractId("GC3BJ52UL6CBAJBSZRX5DIPHXUW6OGJFVWMQKV3GLBMXHEZ66BWLXZN6")).toBe(
      false
    );
  });

  it("rejects a muxed M... address — not a contract ID", () => {
    expect(
      isValidContractId(
        "MAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAAAAAAAAAAAAFQGI"
      )
    ).toBe(false);
  });

  it("rejects a string of the right alphabet but wrong length", () => {
    expect(isValidContractId("CCEQRERHTDQU5Q45JRBRWSFF6QS22TWRURAIOH27FK23ZPOB6YN")).toBe(false);
  });

  it("rejects an empty string", () => {
    expect(isValidContractId("")).toBe(false);
  });

  it("rejects undefined and non-string input without throwing", () => {
    expect(isValidContractId(undefined as unknown as string)).toBe(false);
    expect(isValidContractId(123 as unknown as string)).toBe(false);
  });
});

describe("validateNetworkConfig", () => {
  const validConfig = {
    network: "testnet" as const,
    rpcUrl: "https://soroban-testnet.stellar.org",
    networkPassphrase: "Test SDF Network ; September 2015",
  };

  it("returns an empty array for a valid config", () => {
    expect(validateNetworkConfig(validConfig)).toEqual([]);
  });

  it("returns an error when rpcUrl is not a valid URL", () => {
    const errors = validateNetworkConfig({ ...validConfig, rpcUrl: "not-a-url" });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/rpcUrl/);
  });

  it("returns an error when rpcUrl uses a non-http protocol", () => {
    const errors = validateNetworkConfig({ ...validConfig, rpcUrl: "ftp://example.com/rpc" });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/rpcUrl/);
  });

  it("accepts an http rpcUrl (for local network)", () => {
    const errors = validateNetworkConfig({
      ...validConfig,
      rpcUrl: "http://localhost:8000/soroban/rpc",
    });
    expect(errors).toEqual([]);
  });

  it("returns an error when networkPassphrase is empty", () => {
    const errors = validateNetworkConfig({ ...validConfig, networkPassphrase: "" });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/networkPassphrase/);
  });

  it("returns an error when networkPassphrase is whitespace only", () => {
    const errors = validateNetworkConfig({ ...validConfig, networkPassphrase: "   " });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/networkPassphrase/);
  });

  it("returns an error when network is an unknown value", () => {
    const errors = validateNetworkConfig({
      ...validConfig,
      network: "staging" as never,
    });
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/network/);
  });

  it("accumulates errors for multiple invalid fields", () => {
    const errors = validateNetworkConfig({
      network: "staging" as never,
      rpcUrl: "not-a-url",
      networkPassphrase: "",
    });
    expect(errors.length).toBe(3);
  });
});

describe("isSimulationResult", () => {
  it("accepts real ContractSimulator.simulate() output against live testnet", async () => {
    // Same live token deployment/holder used by simulator.test.ts.
    const token = "CCIHBZTH725SORDJYCH74HKP7GSSC52S6JT3BNH2JEQDLAKY5UXUSXST";
    const holder = "GC3BJ52UL6CBAJBSZRX5DIPHXUW6OGJFVWMQKV3GLBMXHEZ66BWLXZN6";
    const sim = new ContractSimulator("testnet");
    const result = await sim.simulate(token, "balance", new ArgEncoder().encodeArgs([holder]), holder);
    expect(isSimulationResult(result)).toBe(true);
  }, 15000);

  it("rejects an unrelated shape", () => {
    expect(isSimulationResult({ foo: "bar" })).toBe(false);
  });
});

describe("isContractEvent", () => {
  it("accepts real EventDecoder.decode() output", () => {
    const decoder = new EventDecoder();
    const decoded = decoder.decode({
      ledger: 12345,
      ledgerClosedAt: new Date().toISOString(),
      contractId: "CCIHBZTH725SORDJYCH74HKP7GSSC52S6JT3BNH2JEQDLAKY5UXUSXST",
      id: "0000012345-0000000001",
      type: "contract",
      topics: [],
      data: "AAAAAA==",
    });
    expect(isContractEvent(decoded)).toBe(true);
  });

  it("rejects an unrelated shape", () => {
    expect(isContractEvent({ foo: "bar" })).toBe(false);
  });
});
