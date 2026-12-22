import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as ts from "typescript";
import { xdr } from "@stellar/stellar-sdk";
import { Client } from "@stellar/stellar-sdk/contract";
import { BindingGenerator } from "../src/bindings";
import { Network } from "../src/types";

/**
 * Helpers to build real XDR ScSpecFunctionV0 fixtures — this project avoids
 * mocking the Stellar SDK, so these are the same types a real contract spec
 * would produce.
 */
function input(name: string, type: xdr.ScSpecTypeDef): xdr.ScSpecFunctionInputV0 {
  return new xdr.ScSpecFunctionInputV0({ doc: "", name, type });
}

function func(
  name: string,
  inputs: xdr.ScSpecFunctionInputV0[],
  outputs: xdr.ScSpecTypeDef[] = []
): xdr.ScSpecFunctionV0 {
  return new xdr.ScSpecFunctionV0({ doc: "", name, inputs, outputs });
}

describe("BindingGenerator constructor", () => {
  it("rejects an unknown network name", () => {
    expect(
      () =>
        new BindingGenerator({
          contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
          outputDir: "/tmp/does-not-matter",
          network: "testnett" as Network,
        })
    ).toThrow('Unknown network "testnett"');
  });

  it("accepts a custom NetworkConfig, not just a Network name, so it can use a custom RPC endpoint", () => {
    // Note: headers are NOT respected here, unlike ContractSimulator/
    // ContractMonitor — stellar-sdk's Client.from() (which generate() uses)
    // has no headers option in its ClientOptions. NetworkConfig still allows
    // a custom rpcUrl/networkPassphrase, just not auth headers.
    expect(
      () =>
        new BindingGenerator({
          contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
          outputDir: "/tmp/does-not-matter",
          network: {
            network: "mainnet",
            rpcUrl: "https://my-provider.example/rpc",
            networkPassphrase: "Public Global Stellar Network ; September 2015",
          },
        })
    ).not.toThrow();
  });
});

describe("BindingGenerator.outputPath", () => {
  it("returns the exact path generate() writes to, so callers don't have to re-derive the filename convention", () => {
    const generator = new BindingGenerator({
      contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
      outputDir: "/tmp/does-not-matter",
      network: "testnet",
    });
    expect(generator.outputPath()).toBe("/tmp/does-not-matter/CB5YCY5C_bindings.ts");
  });

  it("resolves a relative outputDir the same way write() does", () => {
    const generator = new BindingGenerator({
      contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
      outputDir: "./generated",
      network: "testnet",
    });
    expect(generator.outputPath()).toBe(path.resolve("./generated", "CB5YCY5C_bindings.ts"));
  });
});

describe("BindingGenerator.buildBindings", () => {
  const generator = new BindingGenerator({
    contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
    outputDir: "/tmp/does-not-matter",
    network: "testnet",
  });

  it("includes the contract ID and a do-not-edit header", () => {
    const content = generator.buildBindings("CCNGT...", []);
    expect(content).toContain('CONTRACT_ID = "CCNGT..."');
    expect(content).toContain("DO NOT EDIT MANUALLY");
  });

  it("handles a contract spec with zero functions gracefully, producing a minimal valid binding file", () => {
    // An edge-case spec with no invokable functions is still a valid spec
    // shape. The generator must not crash and must emit a complete class
    // with no methods — a minimal file that still compiles.
    let content = "";
    expect(() => {
      content = generator.buildBindings("CCNGT...", []);
    }).not.toThrow();
    expect(content).toContain("export const CONTRACT_ID = \"CCNGT...\";");
    expect(content).toContain("export class GeneratedContract {");
    expect(content).toContain("constructor(network: Network | NetworkConfig, contractId: string = CONTRACT_ID)");
    expect(content.trimEnd().endsWith("}")).toBe(true);
  });

  it("generates a method with typed parameters for a function with inputs", () => {
    const spec = func("transfer", [
      input("from", xdr.ScSpecTypeDef.scSpecTypeAddress()),
      input("to", xdr.ScSpecTypeDef.scSpecTypeAddress()),
      input("amount", xdr.ScSpecTypeDef.scSpecTypeI128()),
    ]);
    const content = generator.buildBindings("CCNGT...", [spec]);

    expect(content).toContain(
      "async transfer(from: string, to: string, amount: string, callerAddress: string): Promise<SimulationResult>"
    );
    expect(content).toContain('"transfer",');
    expect(content).toContain("this.encoder.encodeArgs([from, to, amount])");
  });

  it("generates a method with no contract params for a function with no inputs", () => {
    const spec = func("get_admin", [], [xdr.ScSpecTypeDef.scSpecTypeAddress()]);
    const content = generator.buildBindings("CCNGT...", [spec]);

    expect(content).toContain("async get_admin(callerAddress: string): Promise<SimulationResult>");
    expect(content).toContain('"get_admin",');
    expect(content).toContain("this.encoder.encodeArgs([])");
  });

  it.each([
    ["no declared outputs", []],
    ["an explicit void output", [xdr.ScSpecTypeDef.scSpecTypeVoid()]],
  ])("generates a complete method for a void-returning function with %s", (_label, outputs) => {
    const spec = func("set_admin", [input("admin", xdr.ScSpecTypeDef.scSpecTypeAddress())], outputs);
    const content = generator.buildBindings("CCNGT...", [spec]);

    // A void call still resolves to a SimulationResult (cost, footprint,
    // success) — not Promise<void>, which would discard all of that.
    expect(content).toContain(
      `  async set_admin(admin: string, callerAddress: string): Promise<SimulationResult> {
    return this.simulator.simulate(
      this.contractId,
      "set_admin",
      this.encoder.encodeArgs([admin]),
      callerAddress
    );
  }`
    );
  });

  it("does not collide with a contract input literally named 'caller' (common in this project's own contracts, e.g. access-control.grant_role)", () => {
    const spec = func("grant_role", [
      input("caller", xdr.ScSpecTypeDef.scSpecTypeAddress()),
      input("role", xdr.ScSpecTypeDef.scSpecTypeSymbol()),
      input("to", xdr.ScSpecTypeDef.scSpecTypeAddress()),
    ]);
    const content = generator.buildBindings("CCNGT...", [spec]);

    // Would previously emit `caller: string` twice — a TypeScript
    // "Duplicate identifier" compile error in the generated file.
    expect(content).toContain(
      "async grant_role(caller: string, role: string, to: string, callerAddress: string): Promise<SimulationResult>"
    );
    expect(content).toContain("this.encoder.encodeArgs([caller, role, to])");
  });

  it("throws a clear error instead of emitting a broken file when a contract input is named 'callerAddress' too", () => {
    const spec = func("weird", [input("callerAddress", xdr.ScSpecTypeDef.scSpecTypeAddress())]);
    expect(() => generator.buildBindings("CCNGT...", [spec])).toThrow(
      /reserved parameter name/i
    );
  });

  describe("unsigned integer args", () => {
    it("wraps a u32 arg in the $u32 hint, so ArgEncoder doesn't default it to scvI32", () => {
      const spec = func("get_proposal", [input("proposal_id", xdr.ScSpecTypeDef.scSpecTypeU32())]);
      const content = generator.buildBindings("CCNGT...", [spec]);

      // Without the hint, ArgEncoder would infer scvI32 for a plain number,
      // and a real u32-typed contract parameter would reject it with an
      // opaque host trap — confirmed against a real deployed contract.
      expect(content).toContain("this.encoder.encodeArgs([{ $u32: proposal_id }])");
    });

    it("wraps a u64 arg in the $u64 hint", () => {
      const spec = func("f", [input("count", xdr.ScSpecTypeDef.scSpecTypeU64())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $u64: count }])");
    });

    it("wraps a u128 arg in the $u128 hint", () => {
      const spec = func("f", [input("total", xdr.ScSpecTypeDef.scSpecTypeU128())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $u128: total }])");
    });

    it("wraps a u256 arg in the $u256 hint", () => {
      // Without this case, argExpression's switch fell through to `default`
      // and passed the raw arg name through unwrapped — the same
      // opaque-host-trap risk as the u32/u64/u128 cases above, just for
      // U256-typed contract parameters instead.
      const spec = func("f", [input("amount", xdr.ScSpecTypeDef.scSpecTypeU256())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $u256: amount }])");
    });

    it("does not wrap an i32/i128 arg — ArgEncoder's default already matches those two", () => {
      // i64 is deliberately not in this list: a plain number infers scvI32
      // and a digit string infers scvI128, so i64 needs its own hint like
      // every other width. It used to be asserted as unwrapped here, which
      // was only ever true in the sense that no $i64 hint existed yet.
      const spec = func("f", [
        input("a", xdr.ScSpecTypeDef.scSpecTypeI32()),
        input("c", xdr.ScSpecTypeDef.scSpecTypeI128()),
      ]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([a, c])");
    });

    it("wraps an i64 arg in the $i64 hint — the default is scvI128, not scvI64", () => {
      const spec = func("f", [input("delta", xdr.ScSpecTypeDef.scSpecTypeI64())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $i64: delta }])");
    });

    it("wraps an i256 arg in the $i256 hint", () => {
      const spec = func("f", [input("big", xdr.ScSpecTypeDef.scSpecTypeI256())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $i256: big }])");
    });

    it("wraps a Timepoint arg in the $timepoint hint", () => {
      // Deadlines, cliffs and expirations are declared as Timepoint, and
      // this project's own vesting/escrow/dao-voting contracts are built on
      // them — an unwrapped digit string reaches the contract as an i128.
      const spec = func("f", [input("deadline", xdr.ScSpecTypeDef.scSpecTypeTimepoint())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $timepoint: deadline }])");
    });

    it("wraps a Duration arg in the $duration hint", () => {
      const spec = func("f", [input("lock", xdr.ScSpecTypeDef.scSpecTypeDuration())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $duration: lock }])");
    });

    it("wraps a Bytes arg in the $bytes hint, since hex otherwise infers Symbol or String", () => {
      const spec = func("f", [input("payload", xdr.ScSpecTypeDef.scSpecTypeBytes())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $bytes: payload }])");
    });

    it("wraps a String arg in the $string hint, since a short value otherwise infers Symbol", () => {
      // Confirmed live against dao-voting.propose(description: String, ...):
      // a short alphanumeric description traps unwrapped, inferring as
      // scvSymbol instead of the scvString the parameter actually is.
      const spec = func("f", [input("description", xdr.ScSpecTypeDef.scSpecTypeString())]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $string: description }])");
    });

    it("wraps a BytesN arg in the $bytes hint too — a 32-byte hash is the common case", () => {
      const spec = func("f", [
        input("hash", xdr.ScSpecTypeDef.scSpecTypeBytesN(new xdr.ScSpecTypeBytesN({ n: 32 }))),
      ]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain("this.encoder.encodeArgs([{ $bytes: hash }])");
    });

    it("wraps an Option<u32> arg in the $u32 hint too, not just a bare u32", () => {
      // argExpression switched on the top-level spec type, so an Option<u32>
      // (switch() == scSpecTypeOption) fell to the default case and the arg
      // went through unwrapped. scSpecTypeToTs already looks inside Option
      // for the TS type (-> "number | undefined"); argExpression needs the
      // same unwrapping for the hint, or a present value hits the same
      // opaque host trap a bare u32 used to.
      const optU32 = xdr.ScSpecTypeDef.scSpecTypeOption(
        new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeU32() })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("max_age", optU32)])]);
      expect(content).toContain("this.encoder.encodeArgs([{ $u32: max_age }])");
    });

    it("wraps an Option<Timepoint> arg in the $timepoint hint", () => {
      const optTimepoint = xdr.ScSpecTypeDef.scSpecTypeOption(
        new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeTimepoint() })
      );
      const content = generator.buildBindings("CCNGT...", [
        func("f", [input("deadline", optTimepoint)]),
      ]);
      expect(content).toContain("this.encoder.encodeArgs([{ $timepoint: deadline }])");
    });

    it("does not wrap an Option<Address> — the inner type needs no hint", () => {
      const optAddr = xdr.ScSpecTypeDef.scSpecTypeOption(
        new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeAddress() })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("who", optAddr)])]);
      expect(content).toContain("this.encoder.encodeArgs([who])");
    });

    it("mixes wrapped and unwrapped args in the same call, preserving order", () => {
      const spec = func("vote", [
        input("proposal_id", xdr.ScSpecTypeDef.scSpecTypeU32()),
        input("voter", xdr.ScSpecTypeDef.scSpecTypeAddress()),
        input("support", xdr.ScSpecTypeDef.scSpecTypeBool()),
      ]);
      const content = generator.buildBindings("CCNGT...", [spec]);
      expect(content).toContain(
        "this.encoder.encodeArgs([{ $u32: proposal_id }, voter, support])"
      );
    });

    it("wraps each element of a Vec<u32> arg in the $u32 hint", () => {
      // argExpression only unwrapped Option<T> to find the inner type that
      // needs a hint — a Vec<T> fell straight to the default case and the
      // whole array went through unwrapped. ArgEncoder's own array handling
      // (encode()'s Array.isArray branch) then infers each element
      // independently with no spec to consult, so a Vec<u32> element — a
      // plain number — got the same scvI32 default a bare u32 scalar used
      // to get before that hint existed, failing the same way against a
      // real contract expecting Vec<u32>.
      const vecU32 = xdr.ScSpecTypeDef.scSpecTypeVec(
        new xdr.ScSpecTypeVec({ elementType: xdr.ScSpecTypeDef.scSpecTypeU32() })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("items", vecU32)])]);
      expect(content).toContain(
        "this.encoder.encodeArgs([items.map((v) => ({ $u32: v }))])"
      );
    });

    it("wraps each element of a Vec<Timepoint> arg in the $timepoint hint", () => {
      const vecTimepoint = xdr.ScSpecTypeDef.scSpecTypeVec(
        new xdr.ScSpecTypeVec({ elementType: xdr.ScSpecTypeDef.scSpecTypeTimepoint() })
      );
      const content = generator.buildBindings("CCNGT...", [
        func("f", [input("deadlines", vecTimepoint)]),
      ]);
      expect(content).toContain(
        "this.encoder.encodeArgs([deadlines.map((v) => ({ $timepoint: v }))])"
      );
    });

    it("does not wrap a Vec<Address> arg — the element type needs no hint", () => {
      const vecAddr = xdr.ScSpecTypeDef.scSpecTypeVec(
        new xdr.ScSpecTypeVec({ elementType: xdr.ScSpecTypeDef.scSpecTypeAddress() })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("signers", vecAddr)])]);
      expect(content).toContain("this.encoder.encodeArgs([signers])");
    });

    it("wraps a hinted element of a Tuple arg, leaving unhinted elements alone", () => {
      // Same gap as Vec<T>, one spec type over: a Tuple value is encoded
      // exactly like a Vec at runtime (ArgEncoder's Array.isArray branch
      // handles both identically), so a Tuple<u32, Address> element without
      // a hint fails the same way a bare u32 scalar used to.
      const tuple = xdr.ScSpecTypeDef.scSpecTypeTuple(
        new xdr.ScSpecTypeTuple({
          valueTypes: [xdr.ScSpecTypeDef.scSpecTypeU32(), xdr.ScSpecTypeDef.scSpecTypeAddress()],
        })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("pair", tuple)])]);
      expect(content).toContain("this.encoder.encodeArgs([[{ $u32: pair[0] }, pair[1]]])");
    });

    it("does not wrap a Tuple arg at all when no element needs a hint", () => {
      const tuple = xdr.ScSpecTypeDef.scSpecTypeTuple(
        new xdr.ScSpecTypeTuple({
          valueTypes: [xdr.ScSpecTypeDef.scSpecTypeAddress(), xdr.ScSpecTypeDef.scSpecTypeBool()],
        })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("pair", tuple)])]);
      expect(content).toContain("this.encoder.encodeArgs([pair])");
    });

    it("wraps a Map<Symbol, u32> arg's values in the $u32 hint", () => {
      // Same gap as Vec<T>/Tuple: a Map's values are encoded through
      // ArgEncoder's own per-value inference with no spec to consult, so a
      // Map<Symbol, u32>'s values got the same scvI32 default a bare u32
      // used to get before its hint existed. Keys (Symbol/String/Address)
      // never need a hint, so only values are touched.
      const mapType = xdr.ScSpecTypeDef.scSpecTypeMap(
        new xdr.ScSpecTypeMap({
          keyType: xdr.ScSpecTypeDef.scSpecTypeSymbol(),
          valueType: xdr.ScSpecTypeDef.scSpecTypeU32(),
        })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("balances", mapType)])]);
      expect(content).toContain(
        "this.encoder.encodeArgs([Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, { $u32: v }]))])"
      );
    });

    it("does not wrap a Map arg at all when its value type needs no hint", () => {
      const mapType = xdr.ScSpecTypeDef.scSpecTypeMap(
        new xdr.ScSpecTypeMap({
          keyType: xdr.ScSpecTypeDef.scSpecTypeSymbol(),
          valueType: xdr.ScSpecTypeDef.scSpecTypeAddress(),
        })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("owners", mapType)])]);
      expect(content).toContain("this.encoder.encodeArgs([owners])");
    });
  });

  it("generates one method per function, for multiple functions", () => {
    const content = generator.buildBindings("CCNGT...", [
      func("mint", [input("to", xdr.ScSpecTypeDef.scSpecTypeAddress())]),
      func("burn", [input("from", xdr.ScSpecTypeDef.scSpecTypeAddress())]),
    ]);
    expect(content).toContain("async mint(");
    expect(content).toContain("async burn(");
  });

  describe("type mapping", () => {
    it.each([
      [xdr.ScSpecTypeDef.scSpecTypeBool(), "boolean"],
      [xdr.ScSpecTypeDef.scSpecTypeU32(), "number"],
      [xdr.ScSpecTypeDef.scSpecTypeI32(), "number"],
      [xdr.ScSpecTypeDef.scSpecTypeU64(), "string"],
      [xdr.ScSpecTypeDef.scSpecTypeI64(), "string"],
      [xdr.ScSpecTypeDef.scSpecTypeU128(), "string"],
      [xdr.ScSpecTypeDef.scSpecTypeI128(), "string"],
      [xdr.ScSpecTypeDef.scSpecTypeAddress(), "string"],
      // Previously fell through to the default case as the literal
      // TypeScript type "unknown" — a real, decodable M... address type
      // (confirmed live via Address.fromString) had no case here, unlike
      // every other address-like type.
      [xdr.ScSpecTypeDef.scSpecTypeMuxedAddress(), "string"],
      [xdr.ScSpecTypeDef.scSpecTypeSymbol(), "string"],
      [xdr.ScSpecTypeDef.scSpecTypeString(), "string"],
      [xdr.ScSpecTypeDef.scSpecTypeBytes(), "string"],
    ])("maps %s to %s", (type, expectedTs) => {
      const content = generator.buildBindings("CCNGT...", [func("f", [input("x", type)])]);
      expect(content).toContain(`x: ${expectedTs}`);
    });

    it("maps a Vec<U32> to number[]", () => {
      const vecType = xdr.ScSpecTypeDef.scSpecTypeVec(
        new xdr.ScSpecTypeVec({ elementType: xdr.ScSpecTypeDef.scSpecTypeU32() })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("items", vecType)])]);
      expect(content).toContain("items: number[]");
    });

    it("maps an Option<Address> to string | undefined", () => {
      const optType = xdr.ScSpecTypeDef.scSpecTypeOption(
        new xdr.ScSpecTypeOption({ valueType: xdr.ScSpecTypeDef.scSpecTypeAddress() })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("who", optType)])]);
      expect(content).toContain("who: string | undefined");
    });

    it("maps a user-defined type (Udt) to any, noting its name in a comment", () => {
      const udtType = xdr.ScSpecTypeDef.scSpecTypeUdt(
        new xdr.ScSpecTypeUdt({ name: "TokenMetadata" })
      );
      const content = generator.buildBindings("CCNGT...", [func("f", [input("meta", udtType)])]);
      expect(content).toContain("meta: any");
      expect(content).toContain("TokenMetadata");
    });
  });
});

// ---------------------------------------------------------------------------
// Issue #15 — struct interface generation
// ---------------------------------------------------------------------------

describe("BindingGenerator struct interface generation", () => {
  const generator = new BindingGenerator({
    contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
    outputDir: "/tmp/does-not-matter",
    network: "testnet",
  });

  function makeStruct(name: string, fields: { name: string; type: xdr.ScSpecTypeDef }[]): xdr.ScSpecUdtStructV0 {
    return new xdr.ScSpecUdtStructV0({
      doc: "",
      lib: "",
      name,
      fields: fields.map(
        (f) => new xdr.ScSpecUdtStructFieldV0({ doc: "", name: f.name, type: f.type })
      ),
    });
  }

  function udt(name: string): xdr.ScSpecTypeDef {
    return xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name }));
  }

  it("emits export interface for a struct with only primitive fields (amount: i128, recipient: Address)", () => {
    const structSpec = makeStruct("Payment", [
      { name: "amount", type: xdr.ScSpecTypeDef.scSpecTypeI128() },
      { name: "recipient", type: xdr.ScSpecTypeDef.scSpecTypeAddress() },
    ]);
    const content = generator.buildBindings("CCNGT...", [], [structSpec]);

    expect(content).toContain("export interface Payment {");
    expect(content).toContain("amount: string;");
    expect(content).toContain("recipient: string;");
  });

  it("uses the generated interface name instead of any for a UDT-typed parameter", () => {
    const structSpec = makeStruct("Payment", [
      { name: "amount", type: xdr.ScSpecTypeDef.scSpecTypeI128() },
      { name: "recipient", type: xdr.ScSpecTypeDef.scSpecTypeAddress() },
    ]);
    const udtType = xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Payment" }));
    const content = generator.buildBindings("CCNGT...", [func("pay", [input("p", udtType)])], [structSpec]);

    expect(content).toContain("p: Payment");
    expect(content).not.toContain("p: any");
  });

  it("still maps to any for a struct whose nested UDT has no spec entry", () => {
    const nestedUdt = udt("Inner");
    const structSpec = makeStruct("Outer", [
      { name: "amount", type: xdr.ScSpecTypeDef.scSpecTypeI128() },
      { name: "inner", type: nestedUdt },
    ]);
    const content = generator.buildBindings(
      "CCNGT...",
      [func("f", [input("x", udt("Outer"))])],
      [structSpec]
    );

    expect(content).toContain("x: any");
    expect(content).not.toContain("export interface Outer");
  });

  describe("nested UDTs (issue #17)", () => {
    const addr = xdr.ScSpecTypeDef.scSpecTypeAddress();
    const i128 = xdr.ScSpecTypeDef.scSpecTypeI128();

    function tagOnlyUnion(name: string, cases: string[]): xdr.ScSpecUdtUnionV0 {
      return new xdr.ScSpecUdtUnionV0({
        doc: "",
        lib: "",
        name,
        cases: cases.map((c) =>
          xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
            new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: c })
          )
        ),
      });
    }

    function build(entries: Parameters<typeof generator.buildBindings>[2]): string {
      return generator.buildBindings("CCNGT...", [], entries);
    }

    it("references the nested struct's interface instead of any", () => {
      const content = build([
        makeStruct("Inner", [{ name: "amount", type: i128 }]),
        makeStruct("Outer", [{ name: "inner", type: udt("Inner") }]),
      ]);

      expect(content).toContain("export interface Inner {");
      expect(content).toContain("export interface Outer {\n  inner: Inner;\n}");
    });

    it("resolves two levels of nesting (A -> B -> C)", () => {
      const content = build([
        makeStruct("A", [{ name: "b", type: udt("B") }]),
        makeStruct("B", [{ name: "c", type: udt("C") }]),
        makeStruct("C", [{ name: "owner", type: addr }]),
      ]);

      expect(content).toContain("export interface A {\n  b: B;\n}");
      expect(content).toContain("export interface B {\n  c: C;\n}");
      expect(content).toContain("export interface C {\n  owner: string;\n}");
      expect(content).not.toContain("any");
    });

    it("references a nested tag-only union by name", () => {
      const content = build([
        tagOnlyUnion("Status", ["Active", "Closed"]),
        makeStruct("Order", [{ name: "status", type: udt("Status") }]),
      ]);

      expect(content).toContain(`export type Status = "Active" | "Closed";`);
      expect(content).toContain("export interface Order {\n  status: Status;\n}");
    });

    it("resolves a nested UDT inside Option, Vec, Map and Tuple fields", () => {
      const optional = xdr.ScSpecTypeDef.scSpecTypeOption(
        new xdr.ScSpecTypeOption({ valueType: udt("Inner") })
      );
      const list = xdr.ScSpecTypeDef.scSpecTypeVec(
        new xdr.ScSpecTypeVec({ elementType: udt("Inner") })
      );
      const map = xdr.ScSpecTypeDef.scSpecTypeMap(
        new xdr.ScSpecTypeMap({ keyType: addr, valueType: udt("Inner") })
      );
      const tuple = xdr.ScSpecTypeDef.scSpecTypeTuple(
        new xdr.ScSpecTypeTuple({ valueTypes: [udt("Inner"), i128] })
      );
      const content = build([
        makeStruct("Inner", [{ name: "amount", type: i128 }]),
        makeStruct("Outer", [
          { name: "optional", type: optional },
          { name: "list", type: list },
          { name: "map", type: map },
          { name: "pair", type: tuple },
        ]),
      ]);

      expect(content).toContain("optional: Inner | undefined;");
      expect(content).toContain("list: Inner[];");
      expect(content).toContain("map: Record<string, Inner>;");
      expect(content).toContain("pair: [Inner, string];");
      expect(content).not.toContain("any");
    });

    it("does not depend on the order entries are declared in", () => {
      const inner = makeStruct("Inner", [{ name: "amount", type: i128 }]);
      const outer = makeStruct("Outer", [{ name: "inner", type: udt("Inner") }]);

      for (const entries of [[inner, outer], [outer, inner]]) {
        const content = build(entries);
        expect(content).toContain("inner: Inner;");
        expect(content).not.toContain("any");
      }
    });

    it("types a function parameter as the outer struct once its nested struct resolves", () => {
      const content = generator.buildBindings(
        "CCNGT...",
        [func("f", [input("x", udt("Outer"))])],
        [
          makeStruct("Inner", [{ name: "amount", type: i128 }]),
          makeStruct("Outer", [{ name: "inner", type: udt("Inner") }]),
        ]
      );

      expect(content).toContain("x: Outer");
      expect(content).not.toContain("x: any");
    });

    it("degrades two mutually-referencing structs to any instead of looping forever", () => {
      const content = generator.buildBindings(
        "CCNGT...",
        [func("f", [input("a", udt("A")), input("b", udt("B"))])],
        [
          makeStruct("A", [{ name: "b", type: udt("B") }]),
          makeStruct("B", [{ name: "a", type: udt("A") }]),
        ]
      );

      expect(content).toContain("a: any /* A */");
      expect(content).toContain("b: any /* B */");
      expect(content).not.toContain("export interface");
    });

    it("degrades a self-referencing struct to any", () => {
      const children = xdr.ScSpecTypeDef.scSpecTypeVec(
        new xdr.ScSpecTypeVec({ elementType: udt("Node") })
      );
      const content = generator.buildBindings(
        "CCNGT...",
        [func("f", [input("n", udt("Node"))])],
        [makeStruct("Node", [{ name: "children", type: children }])]
      );

      expect(content).toContain("n: any /* Node */");
      expect(content).not.toContain("export interface Node");
    });

    it("degrades a struct that depends on a cycle, but still generates unrelated structs", () => {
      const content = build([
        makeStruct("A", [{ name: "b", type: udt("B") }]),
        makeStruct("B", [{ name: "a", type: udt("A") }]),
        makeStruct("UsesCycle", [{ name: "a", type: udt("A") }]),
        makeStruct("Plain", [{ name: "amount", type: i128 }]),
      ]);

      expect(content).not.toContain("export interface UsesCycle");
      expect(content).toContain("export interface Plain {");
    });

    it("degrades a struct that nests a data-carrying union", () => {
      const dataCase = xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseTupleV0(
        new xdr.ScSpecUdtUnionCaseTupleV0({ doc: "", name: "Value", type: [i128] })
      );
      const union = new xdr.ScSpecUdtUnionV0({ doc: "", lib: "", name: "Payload", cases: [dataCase] });
      const content = build([union, makeStruct("Outer", [{ name: "p", type: udt("Payload") }])]);

      expect(content).not.toContain("export interface Outer");
    });
  });

  it("generates correct interface fields for bool, number and string types", () => {
    const structSpec = makeStruct("Config", [
      { name: "active", type: xdr.ScSpecTypeDef.scSpecTypeBool() },
      { name: "threshold", type: xdr.ScSpecTypeDef.scSpecTypeU32() },
      { name: "label", type: xdr.ScSpecTypeDef.scSpecTypeString() },
    ]);
    const content = generator.buildBindings("CCNGT...", [], [structSpec]);

    expect(content).toContain("export interface Config {");
    expect(content).toContain("active: boolean;");
    expect(content).toContain("threshold: number;");
    expect(content).toContain("label: string;");
  });
});

// ---------------------------------------------------------------------------
// Issue #16 — tag-only union string-literal type generation
// ---------------------------------------------------------------------------

describe("BindingGenerator union string-literal type generation", () => {
  const generator = new BindingGenerator({
    contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
    outputDir: "/tmp/does-not-matter",
    network: "testnet",
  });

  function makeVoidCase(name: string): xdr.ScSpecUdtUnionCaseV0 {
    return xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
      new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name })
    );
  }

  function makeTupleCase(name: string, type: xdr.ScSpecTypeDef): xdr.ScSpecUdtUnionCaseV0 {
    return xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseTupleV0(
      new xdr.ScSpecUdtUnionCaseTupleV0({ doc: "", name, type: [type] })
    );
  }

  function makeUnion(name: string, cases: xdr.ScSpecUdtUnionCaseV0[]): xdr.ScSpecUdtUnionV0 {
    return new xdr.ScSpecUdtUnionV0({ doc: "", lib: "", name, cases });
  }

  it("emits a string-literal union type for a tag-only union (all void cases)", () => {
    const unionSpec = makeUnion("Status", [makeVoidCase("Active"), makeVoidCase("Closed")]);
    const content = generator.buildBindings("CCNGT...", [], [unionSpec]);

    expect(content).toContain(`export type Status = "Active" | "Closed";`);
  });

  it("uses the generated union type name instead of any for a UDT-typed parameter", () => {
    const unionSpec = makeUnion("Status", [makeVoidCase("Active"), makeVoidCase("Closed")]);
    const udtType = xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Status" }));
    const content = generator.buildBindings("CCNGT...", [func("set_status", [input("s", udtType)])], [unionSpec]);

    expect(content).toContain("s: Status");
    expect(content).not.toContain("s: any");
  });

  it("still maps to any for a union with at least one data-carrying case", () => {
    const unionSpec = makeUnion("Payload", [
      makeVoidCase("Empty"),
      makeTupleCase("Value", xdr.ScSpecTypeDef.scSpecTypeU32()),
    ]);
    const udtType = xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Payload" }));
    const content = generator.buildBindings("CCNGT...", [func("f", [input("p", udtType)])], [unionSpec]);

    // Data-carrying case — isTagOnlyUnion returns false — falls back to any
    expect(content).toContain("p: any");
    expect(content).not.toContain("export type Payload");
  });

  it("handles a single-case tag-only union", () => {
    const unionSpec = makeUnion("Flag", [makeVoidCase("On")]);
    const content = generator.buildBindings("CCNGT...", [], [unionSpec]);

    expect(content).toContain(`export type Flag = "On";`);
  });
});

describe("BindingGenerator determinism", () => {
  // Built from scratch per call, like re-reading an unchanged on-chain spec.
  function generateOnce(): string {
    const generator = new BindingGenerator({
      contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
      outputDir: "/tmp/does-not-matter",
      network: "testnet",
    });
    const config = new xdr.ScSpecUdtStructV0({
      doc: "",
      lib: "",
      name: "Config",
      fields: [
        new xdr.ScSpecUdtStructFieldV0({
          doc: "",
          name: "threshold",
          type: xdr.ScSpecTypeDef.scSpecTypeU32(),
        }),
      ],
    });
    const configType = xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: "Config" }));
    return generator.buildBindings(
      "CCNGT...",
      [
        func("get_admin", [], [xdr.ScSpecTypeDef.scSpecTypeAddress()]),
        func("configure", [
          input("config", configType),
          input("deadline", xdr.ScSpecTypeDef.scSpecTypeTimepoint()),
        ]),
      ],
      [config]
    );
  }

  it("produces byte-identical output when regenerating an unchanged contract", () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date("2024-01-01T00:00:00Z"));
      const first = generateOnce();
      // A later run must not differ either, e.g. through an embedded timestamp.
      jest.setSystemTime(new Date("2025-06-15T12:34:56Z"));
      const second = generateOnce();

      expect(first).toContain("export interface Config");
      expect(first).toContain("async configure(");
      expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// Issue #119 — generated names vs reserved TS/JS words
// ---------------------------------------------------------------------------

describe("BindingGenerator reserved-word names (issue #119)", () => {
  const generator = new BindingGenerator({
    contractId: "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH",
    outputDir: "/tmp/does-not-matter",
    network: "testnet",
  });
  const u32 = xdr.ScSpecTypeDef.scSpecTypeU32();

  function udt(name: string): xdr.ScSpecTypeDef {
    return xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name }));
  }

  function struct(name: string): xdr.ScSpecUdtStructV0 {
    return new xdr.ScSpecUdtStructV0({
      doc: "",
      lib: "",
      name,
      fields: [new xdr.ScSpecUdtStructFieldV0({ doc: "", name: "value", type: u32 })],
    });
  }

  function tagUnion(name: string): xdr.ScSpecUdtUnionV0 {
    const on = xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
      new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: "On" })
    );
    return new xdr.ScSpecUdtUnionV0({ doc: "", lib: "", name, cases: [on] });
  }

  /** Syntax errors only — fast, no type information needed. */
  function syntaxErrors(source: string): string[] {
    const { diagnostics = [] } = ts.transpileModule(source, { reportDiagnostics: true });
    return diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
  }

  /**
   * Full type-check of a generated file against this repo's real src/, the
   * way a consumer's compiler would see it. Catches what a syntax-only pass
   * can't, e.g. `interface string` or a name clashing with an import.
   */
  function typeErrors(source: string): string[] {
    const repoRoot = path.resolve(__dirname, "..");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devkit-bindings-"));
    const file = path.join(dir, "generated.ts");
    fs.writeFileSync(file, source);
    try {
      const { config } = ts.readConfigFile(path.join(repoRoot, "tsconfig.json"), ts.sys.readFile);
      const { options } = ts.parseJsonConfigFileContent(config, ts.sys, repoRoot);
      const program = ts.createProgram([file], {
        ...options,
        noEmit: true,
        rootDir: undefined,
        baseUrl: repoRoot,
        paths: { "@soroban-devkit/core": [path.join(repoRoot, "src/index.ts")] },
      });
      return ts
        .getPreEmitDiagnostics(program)
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("always names the generated class GeneratedContract — nothing from the contract feeds into it", () => {
    // The class name is a constant, not derived from the contract ID or any
    // spec name, so no contract can make it a reserved word.
    const content = generator.buildBindings(
      "CDZNH3VIJXIFINLQFUVU7NLUPSMRX7C6YHWRLOKWW2OC6BWBGOPOAFJE",
      [func("class", [input("x", u32)])],
      [struct("delete")]
    );

    expect(content.match(/export class (\S+)/g)).toEqual(["export class GeneratedContract"]);
  });

  it("renames a parameter whose name is a reserved word, so the method still parses", () => {
    // Legal Rust identifiers that are reserved in strict-mode JS/TS.
    const reserved = ["new", "default", "class", "function", "delete", "switch", "var", "static"];
    const content = generator.buildBindings("CCNGT...", [
      func(
        "configure",
        reserved.map((name) => input(name, u32))
      ),
    ]);

    expect(syntaxErrors(content)).toEqual([]);
    expect(content).toContain("new_: number");
    expect(content).toContain("{ $u32: new_ }");
    // The on-chain function name is still what gets simulated.
    expect(content).toContain('"configure",');
  });

  it("doesn't let a renamed parameter collide with another parameter that already has that name", () => {
    const content = generator.buildBindings("CCNGT...", [
      func("f", [input("new", u32), input("new_", u32)]),
    ]);

    expect(syntaxErrors(content)).toEqual([]);
    expect(content).toContain("async f(new__: number, new_: number, callerAddress: string)");
  });

  it("renames a struct or union whose name is a reserved word, and every reference to it", () => {
    const content = generator.buildBindings(
      "CCNGT...",
      [func("f", [input("a", udt("class")), input("b", udt("delete"))])],
      [struct("class"), tagUnion("delete")]
    );

    expect(syntaxErrors(content)).toEqual([]);
    expect(content).toContain("export interface class_ {");
    expect(content).toContain('export type delete_ = "On";');
    expect(content).toContain("a: class_, b: delete_");
  });

  it("renames a method whose name would clash with the generated class's own members", () => {
    const content = generator.buildBindings("CCNGT...", [
      func("constructor", []),
      func("encoder", []),
    ]);

    expect(content).toContain("async constructor_(callerAddress: string)");
    expect(content).toContain("async encoder_(callerAddress: string)");
    // The real on-chain names are still what gets simulated.
    expect(content).toContain('"constructor",');
    expect(content).toContain('"encoder",');
  });

  it("generates bindings that type-check even when every name in the spec is a collision", () => {
    const content = generator.buildBindings(
      "CCNGT...",
      [
        func("constructor", [input("new", udt("string"))]),
        func("simulator", [input("default", udt("Network"))]),
        func("contractId", [input("class", udt("delete"))]),
        func("encoder", [input("eval", u32), input("arguments", u32)]),
      ],
      [struct("string"), struct("Network"), tagUnion("delete")]
    );

    expect(typeErrors(content)).toEqual([]);
  }, 30000);
});

describe("BindingGenerator.preview (issue #53)", () => {
  const CONTRACT_ID = "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH";

  function makeGenerator(outputDir: string): BindingGenerator {
    return new BindingGenerator({ contractId: CONTRACT_ID, outputDir, network: "testnet" });
  }

  afterEach(() => jest.restoreAllMocks());

  it("returns exactly the string generate() would write, without touching the filesystem", async () => {
    // Run preview()'s real body: stub only the network touchpoint
    // (stellar-sdk's Client.from, whose class object is shared with the
    // module under test) and the fs calls, then assert the fs ones never
    // fire — that's the dry-run guarantee.
    jest.spyOn(Client, "from").mockResolvedValue({ spec: { funcs: () => [] } } as never);
    const writeFileSync = jest.spyOn(fs, "writeFileSync").mockImplementation(() => undefined);
    const mkdirSync = jest.spyOn(fs, "mkdirSync").mockImplementation(() => undefined as never);

    const generator = makeGenerator("/tmp/does-not-matter-preview");
    const previewed = await generator.preview();

    expect(typeof previewed).toBe("string");
    expect(previewed).toContain(`CONTRACT_ID = "${CONTRACT_ID}"`);
    // Byte-for-byte the same source generate() derives its write from:
    // generate() is exactly preview() + write().
    expect(previewed).toBe(generator.buildBindings(CONTRACT_ID, []));
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(mkdirSync).not.toHaveBeenCalled();
  });

  it("generate() returns exactly the string preview() produced, and writes that same string to outputPath()", async () => {
    const preview = jest
      .spyOn(BindingGenerator.prototype, "preview")
      .mockResolvedValue("// previewed bindings source");
    const writeFileSync = jest.spyOn(fs, "writeFileSync").mockImplementation(() => undefined);
    jest.spyOn(fs, "existsSync").mockReturnValue(true);

    const generator = makeGenerator("/tmp/does-not-matter-generate");
    const returned = await generator.generate();

    expect(returned).toBe("// previewed bindings source");
    expect(preview).toHaveBeenCalledTimes(1);
    // Existing write-to-disk behavior is unchanged: one write, to the same
    // path as before, carrying exactly the previewed content.
    expect(writeFileSync).toHaveBeenCalledTimes(1);
    expect(writeFileSync).toHaveBeenCalledWith(
      generator.outputPath(),
      "// previewed bindings source",
      "utf-8"
    );
  });
});
