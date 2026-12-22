import { xdr } from "@stellar/stellar-sdk";
import { Client } from "@stellar/stellar-sdk/contract";
import * as fs from "fs";
import * as path from "path";
import { BindingGeneratorOptions, resolveNetworkConfig } from "./types";

/**
 * Words that can't name a parameter or a type in a strict-mode ES module
 * (generated bindings are one). Each is a legal Rust identifier, so a
 * contract spec can carry any of them as a parameter, struct or union name.
 * Rust keywords that are also reserved here (e.g. `const`, `enum`) are kept
 * for completeness even though a contract can't produce them.
 */
const RESERVED_WORDS = new Set([
  "arguments",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "eval",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

/**
 * Names a generated interface or type alias can't take: TypeScript's
 * built-in type names, plus every name the generated file itself already
 * declares or imports.
 */
const RESERVED_TYPE_NAMES = new Set([
  "any",
  "bigint",
  "boolean",
  "never",
  "number",
  "object",
  "string",
  "symbol",
  "undefined",
  "unknown",
  "GeneratedContract",
  "ContractSimulator",
  "ArgEncoder",
  "SimulationResult",
  "Network",
  "NetworkConfig",
]);

/**
 * Method names that would clash with the generated class's own members: a
 * method called `constructor` would be parsed as an (async, so invalid)
 * constructor, and the rest are its private fields.
 */
const RESERVED_METHOD_NAMES = new Set(["constructor", "simulator", "encoder", "contractId"]);

/**
 * Append `_` to `name` until it's neither reserved nor already taken.
 */
function safeName(name: string, reserved: Set<string>, taken: Set<string> = new Set()): string {
  if (!reserved.has(name)) return name;
  let candidate = `${name}_`;
  while (reserved.has(candidate) || taken.has(candidate)) candidate += "_";
  return candidate;
}

/** Accepted spec entry shapes passed to buildBindings() alongside function specs. */
export type ScSpecEntry = xdr.ScSpecUdtStructV0 | xdr.ScSpecUdtUnionV0;

/**
 * BindingGenerator
 *
 * Reads a deployed Soroban contract's on-chain spec and generates a
 * TypeScript class with one typed method per contract function. Each
 * generated method delegates to ContractSimulator + ArgEncoder, so the
 * generated file has no Stellar SDK dependency of its own.
 *
 * Type mapping: Bool -> boolean; U32/I32 -> number;
 * U64/I64/U128/I128/U256/I256/Timepoint/Duration -> string; Address/
 * MuxedAddress/Symbol/String/Bytes/BytesN -> string; Vec<T> -> T[]; Option<T> ->
 * T | undefined; Map<K,V> -> Record<string, V>; Tuple -> a TS tuple;
 * Result<T,_> -> T; struct whose fields are all primitives or other generated
 * UDTs (nested to any depth) -> generated interface; tag-only union (all void
 * cases) -> string-literal union type; any other Udt, including one that is
 * part of a reference cycle or points at an unknown name -> any (its name is
 * kept in a comment).
 *
 * Reserved names: the class is always `GeneratedContract`, whatever the
 * contract, so it can't collide with anything. Names that do come from the
 * spec get a trailing `_` when they'd otherwise break the generated file: a
 * parameter, struct or union named after a JS/TS reserved word (`new`,
 * `default`, `class`, ...), a struct or union named after a built-in type or
 * one of the file's own imports (`string`, `Network`, ...), and a function
 * named after one of the class's own members (`constructor`, `encoder`, ...).
 * Only the TypeScript identifier changes; the generated method still
 * simulates the contract's real function name.
 *
 * @example
 * ```ts
 * const gen = new BindingGenerator({
 *   contractId: "CXXXXXX...",
 *   outputDir: "./generated",
 *   network: "testnet",
 * });
 * await gen.generate();
 * // Writes: ./generated/CXXXXXX_bindings.ts
 * await gen.preview();
 * // Returns the same generated source as a string, writing nothing.
 * ```
 */
export class BindingGenerator {
  private options: BindingGeneratorOptions;

  constructor(options: BindingGeneratorOptions) {
    resolveNetworkConfig(options.network);
    this.options = options;
  }

  /**
   * Fetch the contract's spec from the network and generate TypeScript bindings.
   */
  async generate(): Promise<string> {
    const content = await this.preview();
    this.write(content);
    return content;
  }

  /**
   * Fetch the contract's spec from the network and return the generated
   * TypeScript source without writing anything to disk — a `--dry-run`
   * style preview for callers (including a future CLI flag) that want to
   * see the exact output before a file lands anywhere.
   *
   * `generate()` is exactly this method plus `write()`, so the string
   * previewed here is byte-for-byte the file `generate()` would have
   * written to `outputPath()`.
   */
  async preview(): Promise<string> {
    const config = resolveNetworkConfig(this.options.network);
    const client = await Client.from({
      contractId: this.options.contractId,
      networkPassphrase: config.networkPassphrase,
      rpcUrl: config.rpcUrl,
      allowHttp: config.network === "local",
    });

    return this.buildBindings(this.options.contractId, client.spec.funcs());
  }

  /**
   * Generate the TypeScript source for a contract from its already-parsed
   * function specs. Pure — no network access — so it can be tested in
   * isolation with hand-built XDR fixtures.
   *
   * @param contractId - The deployed contract ID.
   * @param funcs - Function specs from the contract's on-chain spec.
   * @param udtEntries - Optional UDT spec entries (structs, unions) used to
   *   generate interface/type definitions above the class. When omitted,
   *   UDT-typed parameters still fall back to `any`.
   */
  buildBindings(
    contractId: string,
    funcs: xdr.ScSpecFunctionV0[],
    udtEntries: ScSpecEntry[] = []
  ): string {
    // Build a lookup from UDT name -> generated TS type name, for use in
    // scSpecTypeToTs when resolving Udt references in function signatures.
    const udtMap = this.buildUdtMap(udtEntries);
    const udtDefs = this.buildUdtDefinitions(udtEntries, udtMap);

    const methods = funcs.map((f) => this.buildMethod(f, udtMap)).join("\n\n");
    const udtBlock = udtDefs.length > 0 ? udtDefs.join("\n\n") + "\n\n" : "";

    return `/**
 * Auto-generated TypeScript bindings for Soroban contract
 * Contract ID: ${contractId}
 * Generated by @soroban-devkit/core BindingGenerator
 *
 * DO NOT EDIT MANUALLY — regenerate with: sdev bindings generate
 */

import { ContractSimulator, ArgEncoder, SimulationResult, Network, NetworkConfig } from "@soroban-devkit/core";

export const CONTRACT_ID = "${contractId}";

${udtBlock}export class GeneratedContract {
  private simulator: ContractSimulator;
  private encoder = new ArgEncoder();
  private contractId: string;

  constructor(network: Network | NetworkConfig, contractId: string = CONTRACT_ID) {
    this.simulator = new ContractSimulator(network);
    this.contractId = contractId;
  }
${methods ? "\n" + methods + "\n" : ""}}
`;
  }

  /**
   * Name of the synthetic parameter each generated method appends to carry
   * the simulate() caller — distinct from `caller`, which several of this
   * project's own sample contracts already use as a genuine input name
   * (e.g. access-control.grant_role, escrow.release). Colliding with a real
   * input would silently emit TypeScript with a duplicate parameter name.
   */
  private static readonly CALLER_PARAM = "callerAddress";

  /**
   * Build one typed method for a single contract function.
   */
  private buildMethod(func: xdr.ScSpecFunctionV0, udtMap: Map<string, string> = new Map()): string {
    const name = func.name().toString();
    const methodName = safeName(name, RESERVED_METHOD_NAMES);
    const inputs = func.inputs();
    const argNames = inputs.map((i) => i.name().toString());

    if (argNames.includes(BindingGenerator.CALLER_PARAM)) {
      throw new Error(
        `BindingGenerator: contract function "${name}" has a parameter named ` +
          `"${BindingGenerator.CALLER_PARAM}", which is a reserved parameter name ` +
          `used internally for the simulate() caller. Rename it in the contract.`
      );
    }

    const taken = new Set([...argNames, BindingGenerator.CALLER_PARAM]);
    const paramNames = argNames.map((argName) => safeName(argName, RESERVED_WORDS, taken));

    const params = inputs.map(
      (i, idx) => `${paramNames[idx]}: ${this.scSpecTypeToTs(i.type(), udtMap)}`
    );
    params.push(`${BindingGenerator.CALLER_PARAM}: string`);

    const argExpressions = inputs.map((i, idx) => this.argExpression(paramNames[idx], i.type()));

    return `  async ${methodName}(${params.join(", ")}): Promise<SimulationResult> {
    return this.simulator.simulate(
      this.contractId,
      "${name}",
      this.encoder.encodeArgs([${argExpressions.join(", ")}]),
      ${BindingGenerator.CALLER_PARAM}
    );
  }`;
  }

  /**
   * Build the expression passed to encodeArgs() for one argument.
   *
   * ArgEncoder has no spec to consult, so it can only infer: a plain number
   * becomes scvI32 and a digit string becomes scvI128. Every other numeric
   * width, the u64-based Timepoint/Duration, and Bytes are unreachable that
   * way — a real u32 parameter receiving scvI32, or a Timepoint receiving
   * i128, is rejected with an opaque host trap (confirmed against a live
   * deployed contract). Bytes and String are worse: both are typed as
   * `string` here with no inference available at all — hex infers scvSymbol
   * when short and scvString at 64 characters, and a String parameter's own
   * value infers scvSymbol whenever it happens to be short and
   * alphanumeric, confirmed live against dao-voting.propose's `description`.
   *
   * The on-chain spec does know the true type, so wrap the argument in the
   * matching ArgEncoder hint rather than passing the raw name through. Only
   * i32 and i128 need no hint, being exactly what inference already yields.
   */
  private argExpression(argName: string, type: xdr.ScSpecTypeDef): string {
    // scSpecTypeToTs looks inside Option<T> to type the parameter as
    // `T | undefined`; the hint has to look inside it the same way, or an
    // Option<u32>/Option<Timepoint>/etc. falls to the default case below
    // and reaches ArgEncoder unwrapped — the same opaque host trap a bare
    // u32 used to hit, just reachable through an optional parameter instead.
    const innerType =
      type.switch() === xdr.ScSpecType.scSpecTypeOption() ? type.option().valueType() : type;

    // Same gap, one level deeper: a Vec<T> reached the default case below
    // and the whole array went through unwrapped. ArgEncoder's own array
    // handling then infers each element independently with no spec to
    // consult, so a Vec<u32>'s elements got the same scvI32 default a bare
    // u32 used to get before its hint existed — failing the same way
    // against a real contract expecting Vec<u32>. Recursing per element
    // means this also composes for Vec<Option<T>> and nested Vec<Vec<T>>.
    if (innerType.switch() === xdr.ScSpecType.scSpecTypeVec()) {
      const elementExpr = this.argExpression("v", innerType.vec().elementType());
      return elementExpr === "v" ? argName : `${argName}.map((v) => (${elementExpr}))`;
    }

    // Same gap, a different spec shape: a Soroban Tuple is encoded exactly
    // like a Vec at the value level (ArgEncoder's encode() handles both via
    // the same Array.isArray branch) — so each position needs its own hint
    // the same way a Vec's elements do, rather than one hint for the whole
    // tuple. Left as a bare pass-through only when no position needs one.
    if (innerType.switch() === xdr.ScSpecType.scSpecTypeTuple()) {
      const valueTypes = innerType.tuple().valueTypes();
      const elementExprs = valueTypes.map((t, i) => this.argExpression(`${argName}[${i}]`, t));
      const needsHint = elementExprs.some((expr, i) => expr !== `${argName}[${i}]`);
      return needsHint ? `[${elementExprs.join(", ")}]` : argName;
    }

    // Same gap, for a Map<K, V>'s values: ArgEncoder's encodeObject() infers
    // each value independently with no spec to consult, the same way its
    // array handling does for Vec/Tuple elements. Map keys (Symbol/String/
    // Address in practice) never need a hint, so only values are touched.
    if (innerType.switch() === xdr.ScSpecType.scSpecTypeMap()) {
      const valueExpr = this.argExpression("v", innerType.map().valueType());
      if (valueExpr === "v") return argName;
      return `Object.fromEntries(Object.entries(${argName}).map(([k, v]) => [k, ${valueExpr}]))`;
    }

    switch (innerType.switch()) {
      case xdr.ScSpecType.scSpecTypeU32():
        return `{ $u32: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeU64():
        return `{ $u64: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeU128():
        return `{ $u128: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeU256():
        return `{ $u256: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeI64():
        return `{ $i64: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeI256():
        return `{ $i256: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeTimepoint():
        return `{ $timepoint: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeDuration():
        return `{ $duration: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeBytes():
      case xdr.ScSpecType.scSpecTypeBytesN():
        return `{ $bytes: ${argName} }`;
      case xdr.ScSpecType.scSpecTypeString():
        return `{ $string: ${argName} }`;
      default:
        return argName;
    }
  }

  /**
   * Map a contract spec type to its TypeScript equivalent.
   * Public so it can be tested in isolation without a network call.
   *
   * @param udtMap - Optional map from UDT name to generated TS type name.
   *   When provided, Udt references resolve to the generated interface/type
   *   instead of falling back to `any`.
   */
  scSpecTypeToTs(type: xdr.ScSpecTypeDef, udtMap: Map<string, string> = new Map()): string {
    const kind = type.switch();

    switch (kind) {
      case xdr.ScSpecType.scSpecTypeBool():
        return "boolean";

      case xdr.ScSpecType.scSpecTypeVoid():
      case xdr.ScSpecType.scSpecTypeVal():
        return "void";

      case xdr.ScSpecType.scSpecTypeU32():
      case xdr.ScSpecType.scSpecTypeI32():
        return "number";

      case xdr.ScSpecType.scSpecTypeU64():
      case xdr.ScSpecType.scSpecTypeI64():
      case xdr.ScSpecType.scSpecTypeU128():
      case xdr.ScSpecType.scSpecTypeI128():
      case xdr.ScSpecType.scSpecTypeU256():
      case xdr.ScSpecType.scSpecTypeI256():
      case xdr.ScSpecType.scSpecTypeTimepoint():
      case xdr.ScSpecType.scSpecTypeDuration():
        return "string";

      case xdr.ScSpecType.scSpecTypeAddress():
      case xdr.ScSpecType.scSpecTypeMuxedAddress():
      case xdr.ScSpecType.scSpecTypeSymbol():
      case xdr.ScSpecType.scSpecTypeString():
      case xdr.ScSpecType.scSpecTypeBytes():
        return "string";

      case xdr.ScSpecType.scSpecTypeBytesN():
        return "string";

      case xdr.ScSpecType.scSpecTypeOption():
        return `${this.scSpecTypeToTs(type.option().valueType(), udtMap)} | undefined`;

      case xdr.ScSpecType.scSpecTypeResult():
        return this.scSpecTypeToTs(type.result().okType(), udtMap);

      case xdr.ScSpecType.scSpecTypeVec():
        return `${this.scSpecTypeToTs(type.vec().elementType(), udtMap)}[]`;

      case xdr.ScSpecType.scSpecTypeMap():
        return `Record<string, ${this.scSpecTypeToTs(type.map().valueType(), udtMap)}>`;

      case xdr.ScSpecType.scSpecTypeTuple():
        return `[${type
          .tuple()
          .valueTypes()
          .map((t) => this.scSpecTypeToTs(t, udtMap))
          .join(", ")}]`;

      case xdr.ScSpecType.scSpecTypeUdt(): {
        const name = type.udt().name().toString();
        // If we have a generated definition for this UDT, use it.
        if (udtMap.has(name)) return udtMap.get(name)!;
        // Struct/union/enum UDTs need their own generated definitions to be
        // fully typed; that's a separate, larger feature. Keep the name
        // visible so a contributor knows what to look up.
        return `any /* ${name} */`;
      }

      default:
        return "unknown";
    }
  }

  /**
   * Build a map from UDT name -> TS type name for UDTs we can fully generate.
   *
   * - Struct: included when every field is a primitive or a UDT that is
   *   itself included (nested to any depth).
   * - Tag-only union (all void cases): included.
   * - Anything else — data-carrying union, reference to an unknown name, or
   *   a member of a reference cycle — is left out and falls back to `any`
   *   in scSpecTypeToTs.
   *
   * Depth-first with a visited set: each entry is expanded once, and an
   * entry re-entered while still on the stack (a cycle) is simply not yet
   * resolved, so its dependents fail instead of recursing forever.
   * O(U + T) time and O(U) space for U entries and T total spec-type nodes.
   */
  private buildUdtMap(entries: ScSpecEntry[]): Map<string, string> {
    const byName = new Map(entries.map((e) => [e.name().toString(), e] as const));
    const resolved = new Map<string, string>();
    const visited = new Set<string>();

    const visit = (name: string): void => {
      const entry = byName.get(name);
      if (!entry || visited.has(name)) return;
      visited.add(name);

      const generable =
        entry instanceof xdr.ScSpecUdtStructV0
          ? this.resolveStructDependencies(entry, visit, resolved)
          : this.isTagOnlyUnion(entry);
      if (generable) resolved.set(name, this.safeTypeName(name, byName));
    };

    byName.forEach((_, name) => visit(name));
    return resolved;
  }

  /**
   * The TS name to emit for a UDT: its own name, unless that's reserved,
   * in which case `_` is appended (more than once if the spec already has
   * a UDT by that name).
   */
  private safeTypeName(name: string, byName: Map<string, ScSpecEntry>): string {
    const reserved = new Set([...RESERVED_WORDS, ...RESERVED_TYPE_NAMES]);
    return safeName(name, reserved, new Set(byName.keys()));
  }

  /**
   * Visit every UDT a struct's fields reference, then report whether the
   * struct is generable: all of them resolved, and no field is `unknown`.
   */
  private resolveStructDependencies(
    entry: xdr.ScSpecUdtStructV0,
    visit: (name: string) => void,
    resolved: Map<string, string>
  ): boolean {
    const fieldTypes = entry.fields().map((f) => f.type());
    const refs = fieldTypes.flatMap((t) => this.collectUdtNames(t));
    refs.forEach(visit);
    return (
      refs.every((name) => resolved.has(name)) &&
      fieldTypes.every((t) => this.scSpecTypeToTs(t, resolved) !== "unknown")
    );
  }

  /**
   * Names of every UDT a type refers to, through Option/Result/Vec/Map/Tuple.
   * Walks exactly the positions scSpecTypeToTs renders (a Map's key and a
   * Result's error type never appear in the output, so they aren't deps).
   */
  private collectUdtNames(type: xdr.ScSpecTypeDef): string[] {
    switch (type.switch()) {
      case xdr.ScSpecType.scSpecTypeUdt():
        return [type.udt().name().toString()];
      case xdr.ScSpecType.scSpecTypeOption():
        return this.collectUdtNames(type.option().valueType());
      case xdr.ScSpecType.scSpecTypeResult():
        return this.collectUdtNames(type.result().okType());
      case xdr.ScSpecType.scSpecTypeVec():
        return this.collectUdtNames(type.vec().elementType());
      case xdr.ScSpecType.scSpecTypeMap():
        return this.collectUdtNames(type.map().valueType());
      case xdr.ScSpecType.scSpecTypeTuple():
        return type
          .tuple()
          .valueTypes()
          .flatMap((t) => this.collectUdtNames(t));
      default:
        return [];
    }
  }

  /**
   * Generate TypeScript interface/type definitions for every UDT in `udtMap`.
   */
  private buildUdtDefinitions(entries: ScSpecEntry[], udtMap: Map<string, string>): string[] {
    return entries
      .filter((entry) => udtMap.has(entry.name().toString()))
      .map((entry) =>
        entry instanceof xdr.ScSpecUdtStructV0
          ? this.buildStructInterface(entry, udtMap)
          : this.buildUnionType(entry, udtMap)
      );
  }

  /**
   * A "tag-only union" has only void-type cases (no data-carrying cases).
   */
  private isTagOnlyUnion(entry: xdr.ScSpecUdtUnionV0): boolean {
    return entry.cases().every((c) => {
      // A void case has the voidV0 arm set.
      return c.switch() === xdr.ScSpecUdtUnionCaseV0Kind.scSpecUdtUnionCaseVoidV0();
    });
  }

  /** Emit: export interface Name { field: Type; ... } */
  private buildStructInterface(entry: xdr.ScSpecUdtStructV0, udtMap: Map<string, string>): string {
    const name = udtMap.get(entry.name().toString()) ?? entry.name().toString();
    const fields = entry
      .fields()
      .map((f) => `  ${f.name().toString()}: ${this.scSpecTypeToTs(f.type(), udtMap)};`)
      .join("\n");
    return `export interface ${name} {\n${fields}\n}`;
  }

  /** Emit: export type Name = "CaseA" | "CaseB"; */
  private buildUnionType(entry: xdr.ScSpecUdtUnionV0, udtMap: Map<string, string>): string {
    const name = udtMap.get(entry.name().toString()) ?? entry.name().toString();
    const cases = entry
      .cases()
      .map((c) => `"${c.voidCase().name().toString()}"`)
      .join(" | ");
    return `export type ${name} = ${cases};`;
  }

  /**
   * The exact path generate() writes to. Public so callers (e.g. the CLI's
   * success message) don't have to re-derive the filename convention
   * themselves — a second, independent copy of this logic could silently
   * drift out of sync with what actually gets written.
   */
  outputPath(): string {
    const dir = path.resolve(this.options.outputDir);
    return path.join(dir, `${this.options.contractId.slice(0, 8)}_bindings.ts`);
  }

  private write(content: string): void {
    const dir = path.resolve(this.options.outputDir);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.outputPath(), content, "utf-8");
  }
}
