const { Address } = require("@stellar/stellar-sdk");
const { ArgEncoder } = require("../dist/encoder");

const encoder = new ArgEncoder();
const address = Address.fromString("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF").toString();
const values = [address, { $u64: "18446744073709551615" }, { $bytes: "deadbeefcafebabe" }, [address, { $u32: 42 }, [{ $bytes: [1, 2, 3, 4] }, "nested"]]];
const iterations = 1_000_000;
const started = process.hrtime.bigint();
for (let i = 0; i < iterations; i += 1) encoder.encode(values[i % values.length]);
const elapsedSeconds = Number(process.hrtime.bigint() - started) / 1e9;
console.log(`${Math.round(iterations / elapsedSeconds)} ops/sec`);
