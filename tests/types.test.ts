import * as path from "path";
import * as ts from "typescript";
import { rpc } from "@stellar/stellar-sdk";
import { NETWORK_CONFIGS, Network, isNetwork } from "../src/types";
import { EXPECTED_NETWORKS } from "./network-type-drift";

describe("NETWORK_CONFIGS", () => {
  const networks: Network[] = ["mainnet", "testnet", "futurenet", "local"];

  it("contains an entry for every supported network", () => {
    for (const net of networks) {
      expect(NETWORK_CONFIGS[net]).toBeDefined();
    }
  });

  it("every config has a non-empty rpcUrl", () => {
    for (const net of networks) {
      expect(NETWORK_CONFIGS[net].rpcUrl.length).toBeGreaterThan(0);
    }
  });

  it("every config has a non-empty networkPassphrase", () => {
    for (const net of networks) {
      expect(NETWORK_CONFIGS[net].networkPassphrase.length).toBeGreaterThan(0);
    }
  });

  it("mainnet rpcUrl uses HTTPS", () => {
    expect(NETWORK_CONFIGS.mainnet.rpcUrl.startsWith("https://")).toBe(true);
  });

  it("testnet rpcUrl uses HTTPS", () => {
    expect(NETWORK_CONFIGS.testnet.rpcUrl.startsWith("https://")).toBe(true);
  });

  it("local rpcUrl uses HTTP", () => {
    expect(NETWORK_CONFIGS.local.rpcUrl.startsWith("http://")).toBe(true);
  });

  it("has no duplicate rpcUrl values across networks", () => {
    // A copy-paste error when adding a network could accidentally reuse
    // another network's RPC URL. Catch that class of mistake at test time.
    const urls = networks.map((net) => NETWORK_CONFIGS[net].rpcUrl);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("network field matches the key", () => {
    for (const net of networks) {
      expect(NETWORK_CONFIGS[net].network).toBe(net);
    }
  });

  it("mainnet's default rpcUrl is actually reachable without an API key", async () => {
    // The previous default (validationcloud.io's endpoint) returns
    // {"error":"invalid api key"} for every request with no credentials
    // configured — confirmed live. Unlike testnet/futurenet/local, mainnet
    // was silently unusable out of the box despite being documented
    // identically to the others in the README's Supported Networks table.
    // Verified against the real endpoint here, not just a health-check
    // assumption, matching this project's testnet integration tests.
    const server = new rpc.Server(NETWORK_CONFIGS.mainnet.rpcUrl);
    const health = await server.getHealth();
    expect(health.status).toBe("healthy");
  }, 15000);

  it("futurenet's default rpcUrl is actually reachable", async () => {
    // Unlike mainnet (above) and testnet (exercised constantly by
    // simulator.test.ts/monitor.test.ts), nothing ever actually calls
    // futurenet's RPC endpoint live — it's just as able to silently go
    // stale (a provider shutting it down, moving it, or requiring an API
    // key it never used to) with nothing here to catch it.
    const server = new rpc.Server(NETWORK_CONFIGS.futurenet.rpcUrl);
    const health = await server.getHealth();
    expect(health.status).toBe("healthy");
  }, 15000);
});

describe("Network type and NETWORK_CONFIGS stay in sync (issue #120)", () => {
  it("NETWORK_CONFIGS has exactly the expected networks as keys at runtime", () => {
    expect(Object.keys(NETWORK_CONFIGS).sort()).toEqual([...EXPECTED_NETWORKS].sort());
  });

  it("the Network union and NETWORK_CONFIGS' keys type-check as exactly the expected networks", () => {
    // ts-jest only transpiles here and `npm run build` skips tests/, so the
    // compile-time assertions in network-type-drift.ts would never actually
    // be checked without running the compiler on that file directly.
    const repoRoot = path.resolve(__dirname, "..");
    const configPath = path.join(repoRoot, "tsconfig.json");
    const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
    const { options } = ts.parseJsonConfigFileContent(config, ts.sys, repoRoot);
    const program = ts.createProgram([path.join(__dirname, "network-type-drift.ts")], {
      ...options,
      noEmit: true,
      rootDir: repoRoot,
    });

    const errors = ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(errors).toEqual([]);
  }, 30000);
});

describe("isNetwork", () => {
  it("returns true for all four known network names", () => {
    expect(isNetwork("mainnet")).toBe(true);
    expect(isNetwork("testnet")).toBe(true);
    expect(isNetwork("futurenet")).toBe(true);
    expect(isNetwork("local")).toBe(true);
  });

  it("returns false for an unknown string", () => {
    expect(isNetwork("devnet")).toBe(false);
    expect(isNetwork("staging")).toBe(false);
  });

  it("returns false for an empty string", () => {
    expect(isNetwork("")).toBe(false);
  });

  it("returns false for non-string values", () => {
    expect(isNetwork(undefined)).toBe(false);
    expect(isNetwork(null)).toBe(false);
    expect(isNetwork(42)).toBe(false);
    expect(isNetwork({})).toBe(false);
  });

  it("narrows the type to Network inside the truthy branch", () => {
    const value: unknown = "testnet";
    if (isNetwork(value)) {
      // TypeScript should accept `value` as `Network` here — a compile
      // error means the type guard signature is broken.
      const config = NETWORK_CONFIGS[value];
      expect(config).toBeDefined();
    }
  });
});
