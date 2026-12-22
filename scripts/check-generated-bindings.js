/**
 * CI guard (issue #57): generate bindings for a known test contract and run
 * the real `tsc --noEmit` against the generated file, so CI fails whenever
 * BindingGenerator emits TypeScript that does not compile.
 *
 * Uses the pure, network-free BindingGenerator.buildBindings() with the same
 * hand-built XDR spec fixtures the bindings test suite uses — no network,
 * no Stellar SDK mocking.
 *
 * Run via `npm run check:bindings` (after `npm run build`, so dist/ exists).
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { xdr } = require("@stellar/stellar-sdk");
const { BindingGenerator } = require(path.join(__dirname, "..", "dist", "bindings"));

const REPO_ROOT = path.join(__dirname, "..");
const OUT_DIR = path.join(REPO_ROOT, ".bindings-check");
const OUT_FILE = path.join(OUT_DIR, "generated.ts");

const CONTRACT_ID = "CB5YCY5CYLNO3PTH3OXQKKT6XFXTSNIOYSC5B65XE4ZZE6MVIWGD2LNH";

const i128 = xdr.ScSpecTypeDef.scSpecTypeI128();
const address = xdr.ScSpecTypeDef.scSpecTypeAddress();

function udt(name) {
  return xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name }));
}

function input(name, type) {
  return new xdr.ScSpecFunctionInputV0({ doc: "", name, type });
}

function func(name, inputs, outputs = []) {
  return new xdr.ScSpecFunctionV0({ doc: "", name, inputs, outputs });
}

function struct(name, fields) {
  return new xdr.ScSpecUdtStructV0({
    doc: "",
    lib: "",
    name,
    fields: fields.map(
      ({ name: fieldName, type }) =>
        new xdr.ScSpecUdtStructFieldV0({ doc: "", name: fieldName, type })
    ),
  });
}

function tagUnion(name, cases) {
  return new xdr.ScSpecUdtUnionV0({
    doc: "",
    lib: "",
    name,
    cases: cases.map(
      (caseName) =>
        xdr.ScSpecUdtUnionCaseV0.scSpecUdtUnionCaseVoidV0(
          new xdr.ScSpecUdtUnionCaseVoidV0({ doc: "", name: caseName })
        )
    ),
  });
}

const generator = new BindingGenerator({
  contractId: CONTRACT_ID,
  outputDir: OUT_DIR,
  network: "testnet",
});

// A representative sample: primitive args, a UDT (struct) arg, and both a
// struct and a tag-only union among the UDT entries — exercising the method
// bodies and the generated UDT type block together.
const content = generator.buildBindings(
  CONTRACT_ID,
  [
    func("transfer", [input("from", address), input("to", address), input("amount", i128)], []),
    func("record_payment", [input("payment", udt("Payment"))], []),
    func("status", [], []),
  ],
  [
    struct("Payment", [
      { name: "amount", type: i128 },
      { name: "payer", type: address },
    ]),
    tagUnion("Status", ["Pending", "Done"]),
  ]
);

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, content, "utf8");

const tsc = require.resolve("typescript/lib/tsc.js");
const result = spawnSync(process.execPath, [tsc, "-p", "bindings-check.tsconfig.json", "--noEmit"], {
  cwd: REPO_ROOT,
  stdio: "inherit",
});

fs.rmSync(OUT_DIR, { recursive: true, force: true });

if (result.status !== 0) {
  console.error("check-generated-bindings: generated bindings failed to compile");
  process.exit(result.status ?? 1);
}
console.log("check-generated-bindings: generated bindings type-check cleanly with tsc --noEmit");
