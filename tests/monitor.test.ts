import { xdr } from "@stellar/stellar-sdk";
import { ContractMonitor } from "../src/monitor";
import { ContractEvent, Network } from "../src/types";

describe("ContractMonitor", () => {
  describe("constructor", () => {
    it("accepts a network name string", () => {
      expect(() => new ContractMonitor("testnet")).not.toThrow();
    });

    it.each(["testnett", "toString"])("rejects the unknown network name %s", (name) => {
      expect(() => new ContractMonitor(name as Network)).toThrow(`Unknown network "${name}"`);
    });

    it("accepts a custom NetworkConfig object", () => {
      expect(
        () =>
          new ContractMonitor({
            network: "local",
            rpcUrl: "http://localhost:8000/soroban/rpc",
            networkPassphrase: "Standalone Network ; February 2017",
          })
      ).not.toThrow();
    });

    it("accepts a NetworkConfig with custom auth headers, for paid RPC providers", () => {
      expect(
        () =>
          new ContractMonitor({
            network: "mainnet",
            rpcUrl: "https://my-provider.example/rpc",
            networkPassphrase: "Public Global Stellar Network ; September 2015",
            headers: { "X-Api-Key": "secret" },
          })
      ).not.toThrow();
    });
  });

  describe("watch", () => {
    it("returns the same monitor instance for chaining", () => {
      const monitor = new ContractMonitor("testnet");
      const result = monitor.watch({ contractIds: ["CTEST"] });
      expect(result).toBe(monitor);
    });

    it("stores the provided options", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"], pollingIntervalMs: 2000 });
      expect(monitor.getOptions().contractIds).toEqual(["CABC"]);
      expect(monitor.getOptions().pollingIntervalMs).toBe(2000);
    });
  });

  describe("getLastProcessedLedger", () => {
    it("returns undefined before the first poll", () => {
      expect(new ContractMonitor("testnet").getLastProcessedLedger()).toBeUndefined();
    });
  });

  describe("on", () => {
    it("returns the same monitor instance for chaining", () => {
      const monitor = new ContractMonitor("testnet");
      const result = monitor.on("event", () => {});
      expect(result).toBe(monitor);
    });

    it("registers an event callback", () => {
      const monitor = new ContractMonitor("testnet");
      const cb = jest.fn();
      monitor.on("event", cb);
      expect(monitor.getEventCallbackCount()).toBe(1);
    });

    it("registers an error callback", () => {
      const monitor = new ContractMonitor("testnet");
      const cb = jest.fn();
      monitor.on("error", cb);
      expect(monitor.getErrorCallbackCount()).toBe(1);
    });
  });

  describe("buildEventFilters", () => {
    it("returns an empty filter list when no contractIds are set", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});
      expect(monitor.buildEventFilters()).toEqual([]);
    });

    it("still applies eventFilter when no contractIds are set", () => {
      // contractIds is documented as "empty means watch all", so watching
      // one event name across every contract is a supported combination.
      // It used to fall into the no-contractIds early return and drop the
      // topic filter entirely, turning `sdev monitor --filter transfer`
      // into a firehose of every event on the network.
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ eventFilter: "transfer" });
      const filters = monitor.buildEventFilters();

      expect(filters).toHaveLength(1);
      expect(filters[0].contractIds).toBeUndefined();

      const topicSegment = filters[0].topics?.[0]?.[0];
      expect(topicSegment).toBeDefined();
      const decoded = xdr.ScVal.fromXDR(topicSegment as string, "base64");
      expect(decoded.sym().toString()).toBe("transfer");
    });

    it("builds a contract filter for each contract ID", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC", "CXYZ"] });
      const filters = monitor.buildEventFilters();
      expect(filters).toHaveLength(1);
      expect(filters[0].contractIds).toEqual(["CABC", "CXYZ"]);
    });

    it("includes topic filter when eventFilter is set", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"], eventFilter: "transfer" });
      const filters = monitor.buildEventFilters();
      expect(filters[0].topics).toBeDefined();
    });

    it("encodes eventFilter as a real base64 XDR Symbol, matching what contracts actually emit", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"], eventFilter: "transfer" });
      const filters = monitor.buildEventFilters();

      const topicSegment = filters[0].topics?.[0]?.[0];
      expect(topicSegment).toBeDefined();
      // Must round-trip through the SDK's own XDR parser — a fabricated
      // string like "SCS:transfer" would throw here.
      const decoded = xdr.ScVal.fromXDR(topicSegment as string, "base64");
      expect(decoded.switch()).toBe(xdr.ScValType.scvSymbol());
      expect(decoded.sym().toString()).toBe("transfer");
    });

    it("omits topic filter when eventFilter is not set", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"] });
      const filters = monitor.buildEventFilters();
      expect(filters[0].topics).toBeUndefined();
    });

    it("accepts eventFilter as an array of event names, matching contractIds' own array support", () => {
      // contractIds has always been string[] — eventFilter being string-only
      // was the one inconsistency left in this option set. Soroban's own
      // EventFilter.topics is string[][], where each inner array is one
      // full topic pattern and multiple entries are OR'd together, so a
      // multi-name filter is just one entry per name, not one entry
      // containing every name (that would require all of them on the same
      // topic position at once, which no event has).
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"], eventFilter: ["transfer", "mint"] });
      const filters = monitor.buildEventFilters();

      expect(filters[0].topics).toHaveLength(2);
      const names = filters[0].topics!.map(
        (topic) => xdr.ScVal.fromXDR(topic[0], "base64").sym().toString()
      );
      expect(names).toEqual(["transfer", "mint"]);
    });

    it("still builds a single-entry topics filter for a single-element eventFilter array", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"], eventFilter: ["transfer"] });
      const filters = monitor.buildEventFilters();
      expect(filters[0].topics).toHaveLength(1);
    });

    it("treats an empty eventFilter array the same as not setting it at all", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"], eventFilter: [] });
      const filters = monitor.buildEventFilters();
      expect(filters[0].topics).toBeUndefined();
    });
  });

  describe("normalizeRawEvent", () => {
    it("maps raw RPC event fields to ContractEvent shape", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});

      const fakeRaw = {
        ledger: 500,
        ledgerClosedAt: "2024-06-01T00:00:00Z",
        contractId: "CTEST",
        id: "abc123",
        type: "contract",
        topic: [{ toXDR: (_: string) => "TOPICXDR" }],
        value: { toXDR: (_: string) => "DATAXDR" },
      };

      const event = monitor.normalizeRawEvent(fakeRaw as never);

      expect(event.ledger).toBe(500);
      expect(event.contractId).toBe("CTEST");
      expect(event.id).toBe("abc123");
      expect(event.type).toBe("contract");
      expect(event.topics).toHaveLength(1);
    });
  });

  describe("stop", () => {
    it("can be called before start without throwing", () => {
      const monitor = new ContractMonitor("testnet");
      expect(() => monitor.stop()).not.toThrow();
    });

    it("is a no-op when called twice, and does not restart polling", async () => {
      jest.useFakeTimers();
      const monitor = new ContractMonitor("testnet");
      try {
        monitor.watch({ contractIds: ["CTEST"], pollingIntervalMs: 1000, startLedger: 100 });
        const getEvents = jest
          .spyOn(monitor.getServer(), "getEvents")
          .mockResolvedValue({ events: [], latestLedger: 100 } as never);

        await monitor.start();
        await jest.advanceTimersByTimeAsync(1000);
        // Polling really was running, so the silence below isn't vacuous.
        expect(getEvents).toHaveBeenCalledTimes(1);

        monitor.stop();
        expect(() => monitor.stop()).not.toThrow();

        expect(jest.getTimerCount()).toBe(0);
        await jest.advanceTimersByTimeAsync(5000);
        expect(getEvents).toHaveBeenCalledTimes(1);
      } finally {
        monitor.stop();
        jest.useRealTimers();
      }
    });

    it("does not schedule another poll when stopped while the interval is still being resolved", async () => {
      // With no pollingIntervalMs, schedulePoll() awaits getHealth() before
      // setting its timer. stop() has no timer to clear during that await.
      jest.useFakeTimers();
      const monitor = new ContractMonitor("testnet");
      try {
        monitor.watch({ contractIds: ["CTEST"], startLedger: 100 });
        const getEvents = jest
          .spyOn(monitor.getServer(), "getEvents")
          .mockResolvedValue({ events: [], latestLedger: 100 } as never);
        let resolveHealth!: (health: never) => void;
        jest
          .spyOn(monitor.getServer(), "getHealth")
          .mockReturnValue(new Promise<never>((resolve) => (resolveHealth = resolve)));

        const started = monitor.start();
        await jest.advanceTimersByTimeAsync(0);
        expect(monitor.getServer().getHealth).toHaveBeenCalledTimes(1);

        monitor.stop();
        monitor.stop();
        resolveHealth({ latestLedger: 100, latestLedgerCloseTime: "1000" } as never);
        await started;

        expect(jest.getTimerCount()).toBe(0);
        await jest.advanceTimersByTimeAsync(30000);
        expect(getEvents).not.toHaveBeenCalled();
      } finally {
        monitor.stop();
        jest.useRealTimers();
      }
    });
  });

  describe("once", () => {
    it("fetches and emits one batch without scheduling another poll", async () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CTEST"], startLedger: 100, decode: false });
      const eventCallback = jest.fn();
      monitor.on("event", eventCallback);
      jest.spyOn(monitor.getServer(), "getEvents").mockResolvedValue({
        latestLedger: 101,
        events: [{ ledger: 101, ledgerClosedAt: "2024-06-01T00:00:00Z", contractId: "CTEST", id: "event-1", type: "contract", topic: [], value: { toXDR: () => "DATA" } }],
      } as never);

      const events = await monitor.once();

      expect(events).toHaveLength(1);
      expect(events[0].id).toBe("event-1");
      expect(eventCallback).toHaveBeenCalledWith(events[0]);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe("start — poll cycle with zero new events", () => {
    it("never calls the event callback when a poll finds nothing new", async () => {
      jest.useFakeTimers();
      const monitor = new ContractMonitor("testnet");
      try {
        monitor.watch({ contractIds: ["CTEST"], pollingIntervalMs: 1000 });
        jest.spyOn(monitor.getServer(), "getHealth").mockResolvedValue({
          status: "healthy",
          latestLedger: 100,
          oldestLedger: 1,
          ledgerRetentionWindow: 1000,
        } as never);
        const getEvents = jest
          .spyOn(monitor.getServer(), "getEvents")
          .mockResolvedValue({ events: [], latestLedger: 100 } as never);

        const onEvent = jest.fn();
        const onError = jest.fn();
        monitor.on("event", onEvent);
        monitor.on("error", onError);

        await monitor.start();
        await jest.advanceTimersByTimeAsync(1000);
        await jest.advanceTimersByTimeAsync(1000);

        // Two cycles really ran, so the silence below isn't vacuous.
        expect(getEvents).toHaveBeenCalledTimes(2);
        expect(onEvent).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
      } finally {
        monitor.stop();
        jest.useRealTimers();
      }
    });
  });

  describe("start — configured polling interval", () => {
    it("respects the configured pollingIntervalMs between polls, using fake timers", async () => {
      jest.useFakeTimers();
      const monitor = new ContractMonitor("testnet");
      try {
        monitor.watch({
          contractIds: ["CTEST"],
          pollingIntervalMs: 3000,
          startLedger: 100,
        });
        const getEvents = jest
          .spyOn(monitor.getServer(), "getEvents")
          .mockResolvedValue({ events: [], latestLedger: 100 } as never);

        await monitor.start();

        // No poll before the configured interval elapses.
        expect(getEvents).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(2999);
        expect(getEvents).not.toHaveBeenCalled();

        // The first poll runs exactly at 3000ms.
        await jest.advanceTimersByTimeAsync(1);
        expect(getEvents).toHaveBeenCalledTimes(1);

        // The next poll waits the full configured interval again — never
        // faster, and not slower.
        await jest.advanceTimersByTimeAsync(2999);
        expect(getEvents).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(getEvents).toHaveBeenCalledTimes(2);
      } finally {
        monitor.stop();
        jest.useRealTimers();
      }
    });
  });

  describe("start — throwing user event callback", () => {
    function rawEvent(ledger: number) {
      return {
        ledger,
        ledgerClosedAt: "2024-01-01T00:00:00Z",
        contractId: { toString: () => "CTEST" },
        id: `${ledger}-0`,
        type: "contract",
        topic: [],
        value: { toXDR: (_: string) => "" },
      };
    }

    it("reports the exception through the error callback and keeps polling, instead of crashing the loop", async () => {
      jest.useFakeTimers();
      const monitor = new ContractMonitor("testnet");
      try {
        monitor.watch({
          contractIds: ["CTEST"],
          pollingIntervalMs: 1000,
          startLedger: 9,
          decode: false,
        });
        const getEvents = jest
          .spyOn(monitor.getServer(), "getEvents")
          .mockResolvedValueOnce({ events: [rawEvent(10)], latestLedger: 10 } as never)
          .mockResolvedValueOnce({ events: [rawEvent(11)], latestLedger: 11 } as never)
          .mockResolvedValue({ events: [], latestLedger: 11 } as never);

        const delivered: number[] = [];
        monitor.on("event", (event) => {
          delivered.push(event.ledger);
          if (event.ledger === 10) throw new Error("boom from a buggy user callback");
        });
        const errors: Error[] = [];
        monitor.on("error", (err) => errors.push(err));

        await monitor.start();
        await jest.advanceTimersByTimeAsync(1000); // poll 1: callback throws
        await jest.advanceTimersByTimeAsync(1000); // poll 2: must still run
        await jest.advanceTimersByTimeAsync(1000); // poll 3: must still run

        expect(getEvents).toHaveBeenCalledTimes(3);
        // The cursor kept advancing past the throwing event.
        expect((getEvents.mock.calls[1][0] as { startLedger: number }).startLedger).toBe(11);
        // Later events are still delivered after the failure.
        expect(delivered).toEqual([10, 11]);
        expect(errors).toHaveLength(1);
        expect(errors[0].message).toBe("boom from a buggy user callback");
      } finally {
        monitor.stop();
        jest.useRealTimers();
      }
    });
  });

  describe("start — mid-session RPC failure", () => {
    it("routes a schedulePoll() failure through the error callback and keeps polling, instead of dying as an unhandled rejection", async () => {
      // runPollCycle() used to call schedulePoll() via
      // `.finally(() => void this.schedulePoll())`, discarding the
      // returned promise. schedulePoll() itself had no try/catch around
      // its `await this.resolvePollingIntervalMs()` call. So a transient
      // RPC failure mid-session (the exact kind fetchAndEmitEvents()
      // already survives via its own .catch(emitError)) bypassed every
      // error-reporting path this library has and became a bare
      // unhandled promise rejection — silently killing all future polling
      // with no "error" event ever firing.
      jest.useFakeTimers();
      try {
        const monitor = new ContractMonitor("testnet");
        monitor.watch({ contractIds: ["CTEST"] }); // no pollingIntervalMs: forces the adaptive getHealth() path

        jest.spyOn(monitor.getServer(), "getEvents").mockResolvedValue({
          events: [],
          latestLedger: 100,
        } as never);

        const healthResponse = {
          status: "healthy",
          latestLedger: 100,
          latestLedgerCloseTime: "1000",
          oldestLedger: 1,
          ledgerRetentionWindow: 1000,
        };
        const injectedError = new Error("RPC temporarily unreachable");
        jest
          .spyOn(monitor.getServer(), "getHealth")
          // resolveStartLedger() in start()
          .mockResolvedValueOnce(healthResponse as never)
          // schedulePoll() in start()
          .mockResolvedValueOnce(healthResponse as never)
          // schedulePoll() from the first runPollCycle() — the failure
          .mockRejectedValueOnce(injectedError)
          // schedulePoll() from the next runPollCycle() — recovery
          .mockResolvedValueOnce(healthResponse as never);

        const errors: Error[] = [];
        monitor.on("error", (err) => errors.push(err));

        await monitor.start();
        // First poll cycle: fetchAndEmitEvents (no events) → schedulePoll(),
        // which is the mocked rejection.
        await jest.advanceTimersByTimeAsync(5000);

        expect(errors).toHaveLength(1);
        expect(errors[0].message).toBe("RPC temporarily unreachable");

        // Polling must have recovered (fallen back to DEFAULT_POLL_MS)
        // rather than stopping silently after the failure.
        await jest.advanceTimersByTimeAsync(5000);
        expect(monitor.getServer().getHealth).toHaveBeenCalledTimes(4);

        monitor.stop();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});

describe("ContractMonitor — additional edge cases", () => {
  describe("watch", () => {
    it("overwrites previous options when called again", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CFIRST"], pollingIntervalMs: 1000 });
      monitor.watch({ contractIds: ["CSECOND"], pollingIntervalMs: 2000 });
      expect(monitor.getOptions().contractIds).toEqual(["CSECOND"]);
      expect(monitor.getOptions().pollingIntervalMs).toBe(2000);
    });

    it("accepts empty contractIds array", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: [] });
      expect(monitor.getOptions().contractIds).toEqual([]);
    });
  });

  describe("buildEventFilters", () => {
    it("returns empty filters when contractIds is an empty array", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: [] });
      expect(monitor.buildEventFilters()).toEqual([]);
    });

    it("sets filter type to contract", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ contractIds: ["CABC"] });
      const filters = monitor.buildEventFilters();
      expect(filters[0].type).toBe("contract");
    });
  });

  describe("on", () => {
    it("allows multiple event callbacks", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.on("event", () => {});
      monitor.on("event", () => {});
      expect(monitor.getEventCallbackCount()).toBe(2);
    });

    it("fires every registered listener for the same event", async () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ decode: false });
      jest.spyOn(monitor.getServer(), "getEvents").mockResolvedValueOnce({
        events: [
          {
            ledger: 10,
            ledgerClosedAt: "2024-01-01T00:00:00Z",
            contractId: { toString: () => "CTEST" },
            id: "10-0",
            type: "contract",
            topic: [],
            value: { toXDR: (_: string) => "" },
          },
        ],
        latestLedger: 10,
      } as never);

      const first = jest.fn();
      const second = jest.fn();
      monitor.on("event", first);
      monitor.on("event", second);

      await monitor.fetchAndEmitEvents();

      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      expect(first.mock.calls[0][0]).toBe(second.mock.calls[0][0]);
      expect(first.mock.calls[0][0].ledger).toBe(10);
    });

    it("allows multiple error callbacks", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.on("error", () => {});
      monitor.on("error", () => {});
      expect(monitor.getErrorCallbackCount()).toBe(2);
    });
  });

  describe("normalizeRawEvent", () => {
    it("sets event type from raw type string", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});
      const raw = {
        ledger: 1,
        ledgerClosedAt: "",
        contractId: "CTEST",
        id: "x",
        type: "diagnostic",
        topic: [],
        value: { toXDR: (_: string) => "" },
      };
      const event = monitor.normalizeRawEvent(raw as never);
      expect(event.type).toBe("diagnostic");
    });

    it("maps all topics to base64 strings", () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});
      const raw = {
        ledger: 1,
        ledgerClosedAt: "",
        contractId: "CTEST",
        id: "x",
        type: "contract",
        topic: [{ toXDR: (_: string) => "TOPIC1" }, { toXDR: (_: string) => "TOPIC2" }],
        value: { toXDR: (_: string) => "" },
      };
      const event = monitor.normalizeRawEvent(raw as never);
      expect(event.topics).toEqual(["TOPIC1", "TOPIC2"]);
    });
  });

  describe("computeAdaptiveIntervalMs", () => {
    const monitor = new ContractMonitor("testnet");

    it("returns the 5000ms default with no previous sample", () => {
      const result = monitor.computeAdaptiveIntervalMs(undefined, {
        sequence: 100,
        closeTimeMs: 1_000_000,
      });
      expect(result).toBe(5000);
    });

    it("computes seconds-per-ledger from one ledger advancing over 6000ms", () => {
      const result = monitor.computeAdaptiveIntervalMs(
        { sequence: 100, closeTimeMs: 1_000_000 },
        { sequence: 101, closeTimeMs: 1_006_000 }
      );
      expect(result).toBe(6000);
    });

    it("averages across multiple ledgers advancing", () => {
      const result = monitor.computeAdaptiveIntervalMs(
        { sequence: 100, closeTimeMs: 1_000_000 },
        { sequence: 103, closeTimeMs: 1_015_000 } // 3 ledgers over 15000ms = 5000ms/ledger
      );
      expect(result).toBe(5000);
    });

    it("clamps an implausibly fast cadence to the 2000ms floor", () => {
      const result = monitor.computeAdaptiveIntervalMs(
        { sequence: 100, closeTimeMs: 1_000_000 },
        { sequence: 101, closeTimeMs: 1_000_500 } // 500ms/ledger
      );
      expect(result).toBe(2000);
    });

    it("clamps a stalled/slow cadence to the 30000ms ceiling", () => {
      const result = monitor.computeAdaptiveIntervalMs(
        { sequence: 100, closeTimeMs: 1_000_000 },
        { sequence: 101, closeTimeMs: 1_060_000 } // 60000ms/ledger
      );
      expect(result).toBe(30000);
    });

    it("falls back to the default if the ledger sequence didn't advance and there's no prior calibration", () => {
      const result = monitor.computeAdaptiveIntervalMs(
        { sequence: 100, closeTimeMs: 1_000_000 },
        { sequence: 100, closeTimeMs: 1_010_000 }
      );
      expect(result).toBe(5000);
    });

    it("keeps the last calibrated interval if the sequence didn't advance, instead of resetting to the default", () => {
      // Testnet's real ledger close cadence (measured: ~5-6s) sits close
      // enough to DEFAULT_POLL_MS (5000ms) that deltaSeq === 0 happens
      // routinely at the default rate, not as the rare case the old
      // docstring described ("shouldn't normally happen"). Discarding a
      // real 6000ms calibration and resetting to 5000ms every time that
      // happens makes the next poll more likely to land early again —
      // self-perpetuating jitter instead of settling near the real cadence.
      const result = monitor.computeAdaptiveIntervalMs(
        { sequence: 100, closeTimeMs: 1_000_000 },
        { sequence: 100, closeTimeMs: 1_003_000 },
        6000
      );
      expect(result).toBe(6000);
    });

    it("still falls back to the default if the sequence didn't advance and no prior interval was passed", () => {
      const result = monitor.computeAdaptiveIntervalMs(
        { sequence: 100, closeTimeMs: 1_000_000 },
        { sequence: 100, closeTimeMs: 1_003_000 },
        undefined
      );
      expect(result).toBe(5000);
    });
  });

  describe("resolvePollingIntervalMs", () => {
    it("returns the explicit pollingIntervalMs without calling the RPC", async () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ pollingIntervalMs: 9000 });
      const spy = jest.spyOn(monitor.getServer(), "getHealth");

      const result = await monitor.resolvePollingIntervalMs();

      expect(result).toBe(9000);
      expect(spy).not.toHaveBeenCalled();
    });

    it("calls the RPC and calibrates when pollingIntervalMs is not set", async () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});
      const spy = jest
        .spyOn(monitor.getServer(), "getHealth")
        .mockResolvedValueOnce({
          status: "healthy",
          latestLedger: 100,
          latestLedgerCloseTime: "1000",
          oldestLedger: 1,
          ledgerRetentionWindow: 1000,
        } as never)
        .mockResolvedValueOnce({
          status: "healthy",
          latestLedger: 101,
          latestLedgerCloseTime: "1007",
          oldestLedger: 1,
          ledgerRetentionWindow: 1000,
        } as never);

      const first = await monitor.resolvePollingIntervalMs();
      const second = await monitor.resolvePollingIntervalMs();

      expect(spy).toHaveBeenCalledTimes(2);
      expect(first).toBe(5000); // no prior sample yet
      expect(second).toBe(7000); // (1007 - 1000) * 1000ms / 1 ledger
    });

    it("keeps a real calibration across a poll where the ledger didn't advance", async () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});
      jest
        .spyOn(monitor.getServer(), "getHealth")
        .mockResolvedValueOnce({ status: "healthy", latestLedger: 100, latestLedgerCloseTime: "1000", oldestLedger: 1, ledgerRetentionWindow: 1000 } as never)
        .mockResolvedValueOnce({ status: "healthy", latestLedger: 101, latestLedgerCloseTime: "1006", oldestLedger: 1, ledgerRetentionWindow: 1000 } as never)
        .mockResolvedValueOnce({ status: "healthy", latestLedger: 101, latestLedgerCloseTime: "1009", oldestLedger: 1, ledgerRetentionWindow: 1000 } as never);

      await monitor.resolvePollingIntervalMs(); // 5000ms, no prior sample
      const second = await monitor.resolvePollingIntervalMs(); // 6000ms, real calibration
      const third = await monitor.resolvePollingIntervalMs(); // sequence stalled at 101

      expect(second).toBe(6000);
      expect(third).toBe(6000); // keeps the real calibration, not the 5000ms default
    });

    it("falls back to the default if latestLedgerCloseTime is absent from the response", async () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});
      jest.spyOn(monitor.getServer(), "getHealth").mockResolvedValueOnce({
        status: "healthy",
        latestLedger: 100,
        oldestLedger: 1,
        ledgerRetentionWindow: 1000,
      } as never);

      const result = await monitor.resolvePollingIntervalMs();

      expect(result).toBe(5000);
    });

    it("calibrates correctly against the real live RPC, not just mocks", async () => {
      // server.getLatestLedger() parses the response's headerXdr into a
      // full structured object internally, which started failing against
      // real testnet with "XDR Read Error: unknown StellarValueType member
      // for value 3" — the pinned SDK can't parse a StellarValue variant
      // the live network now actually produces. This broke every default
      // (adaptive) sdev monitor invocation: resolvePollingIntervalMs threw
      // on its first call, and since nothing upstream of it catches that,
      // the whole monitor process crashed with a blank error message.
      // getHealth()'s response needs no such parsing — it's a few plain
      // JSON fields — and genuinely works against the real network right
      // now, confirmed directly: resolvePollingIntervalMs must not throw.
      const monitor = new ContractMonitor("testnet");
      monitor.watch({});
      await expect(monitor.resolvePollingIntervalMs()).resolves.toEqual(expect.any(Number));
    }, 15000);
  });

  describe("fetchAndEmitEvents", () => {
    function fakeRawEvent(ledger: number) {
      return {
        ledger,
        ledgerClosedAt: "2024-01-01T00:00:00Z",
        contractId: { toString: () => "CTEST" },
        id: `${ledger}-0`,
        type: "contract",
        topic: [],
        value: { toXDR: (_: string) => "" },
      };
    }

    it("emits every event in the batch, even when the callback for one throws", async () => {
      // Previously: one throwing callback aborted the whole for-loop,
      // silently dropping every later event in the same batch — even
      // though they had nothing to do with the failure, and lastLedger
      // had already advanced past all of them before any callback ran,
      // so they could never be redelivered on the next poll either.
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ decode: false });
      jest.spyOn(monitor.getServer(), "getEvents").mockResolvedValueOnce({
        events: [fakeRawEvent(10), fakeRawEvent(11), fakeRawEvent(12)],
        latestLedger: 12,
      } as never);

      const seen: number[] = [];
      monitor.on("event", (event) => {
        seen.push(event.ledger);
        if (event.ledger === 11) {
          throw new Error("boom from a buggy user callback");
        }
      });
      const errors: Error[] = [];
      monitor.on("error", (err) => errors.push(err));

      await monitor.fetchAndEmitEvents();

      expect(seen).toEqual([10, 11, 12]);
      expect(errors).toHaveLength(1);
      expect(errors[0].message).toContain("boom");
    });

    it("advances the cursor to latestLedger when a poll returns no events, instead of staying pinned to a stale startLedger", async () => {
      // lastLedger only advanced when events arrived. On a quiet contract
      // the start ledger never moved, so once the RPC's event retention
      // window rolled past it, every later poll would fail with an
      // out-of-range startLedger error, forever, with no way to recover
      // short of restarting the monitor.
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ decode: false });
      const getEvents = jest
        .spyOn(monitor.getServer(), "getEvents")
        .mockResolvedValueOnce({ events: [], latestLedger: 5000 } as never)
        .mockResolvedValueOnce({ events: [], latestLedger: 5010 } as never);

      await monitor.fetchAndEmitEvents();
      await monitor.fetchAndEmitEvents();

      const secondCallArgs = getEvents.mock.calls[1][0] as { startLedger: number };
      expect(secondCallArgs.startLedger).toBe(5001);
    });

    it("never moves the cursor backwards if latestLedger is behind it", async () => {
      const monitor = new ContractMonitor("testnet");
      monitor.watch({ decode: false });
      const getEvents = jest
        .spyOn(monitor.getServer(), "getEvents")
        .mockResolvedValueOnce({ events: [fakeRawEvent(9000)], latestLedger: 9000 } as never)
        .mockResolvedValueOnce({ events: [], latestLedger: 8000 } as never)
        .mockResolvedValueOnce({ events: [], latestLedger: 9500 } as never);

      await monitor.fetchAndEmitEvents();
      await monitor.fetchAndEmitEvents();
      await monitor.fetchAndEmitEvents();

      expect((getEvents.mock.calls[2][0] as { startLedger: number }).startLedger).toBe(9001);
    });
  });

  describe("extractErrorMessage", () => {
    it("returns a real Error's message", () => {
      const monitor = new ContractMonitor("testnet");
      expect(monitor.extractErrorMessage(new Error("boom"))).toBe("boom");
    });

    it("returns .message from a thrown plain object that isn't an Error instance", () => {
      // @stellar/stellar-sdk/contract's Client.from() throws exactly this
      // shape for a non-existent contract — confirmed live. emitError's
      // old `err instanceof Error ? err : new Error(String(err))`
      // discarded this object's real .message and produced an Error
      // whose own message was the literal string "[object Object]".
      const monitor = new ContractMonitor("testnet");
      const sdkStyleError = { code: 404, message: "Could not obtain contract hash from server" };
      expect(monitor.extractErrorMessage(sdkStyleError)).toBe(
        "Could not obtain contract hash from server"
      );
    });

    it("falls back to String() for an object with no message property", () => {
      const monitor = new ContractMonitor("testnet");
      expect(monitor.extractErrorMessage({ code: 500 })).toBe("[object Object]");
    });
  });
});

describe("ContractMonitor — overlapping ledger ranges across polls (issue #54)", () => {
  function rawEvent(ledger: number, idSuffix = "0") {
    return {
      ledger,
      ledgerClosedAt: "2024-01-01T00:00:00Z",
      contractId: { toString: () => "CTEST" },
      id: `${ledger}-${idSuffix}`,
      type: "contract",
      topic: [],
      value: { toXDR: (_: string) => "" },
    };
  }

  function setup() {
    const monitor = new ContractMonitor("testnet");
    monitor.watch({ contractIds: ["CTEST"], startLedger: 9, decode: false });
    const getEvents = jest
      .spyOn(monitor.getServer(), "getEvents")
      // Poll 1: one event at ledger 10.
      .mockResolvedValueOnce({ events: [rawEvent(10)], latestLedger: 10 } as never)
      // Poll 2: the same ledger-10 event again (overlapping range), plus a
      // genuinely new event at ledger 11.
      .mockResolvedValueOnce({ events: [rawEvent(10), rawEvent(11)], latestLedger: 11 } as never)
      .mockResolvedValue({ events: [], latestLedger: 11 } as never);
    return { monitor, getEvents };
  }

  it("never emits the same event twice when the second poll's range overlaps the first's", async () => {
    const { monitor, getEvents } = setup();
    const delivered: string[] = [];
    monitor.on("event", (event) => delivered.push(event.id));

    await monitor.fetchAndEmitEvents();
    await monitor.fetchAndEmitEvents();

    expect(getEvents).toHaveBeenCalledTimes(2);
    // The overlapping ledger-10 event is emitted exactly once; the new
    // ledger-11 event still gets through.
    expect(delivered).toEqual(["10-0", "11-0"]);
  });

  it("advances the cursor past the overlap, so the next poll starts after the last emitted ledger", async () => {
    const { monitor, getEvents } = setup();

    await monitor.fetchAndEmitEvents();
    await monitor.fetchAndEmitEvents();
    await monitor.fetchAndEmitEvents();

    expect((getEvents.mock.calls[1][0] as { startLedger: number }).startLedger).toBe(11);
    expect((getEvents.mock.calls[2][0] as { startLedger: number }).startLedger).toBe(12);
    expect(monitor.getLastProcessedLedger()).toBe(11);
  });

  it("still emits a same-ledger event that was never emitted before, only skipping the exact overlap", async () => {
    // Same ledger sequence as poll 1's event but a different event id: a
    // second event emitted in the same ledger as one already delivered is
    // legitimately new and must not be dropped by an over-broad dedupe.
    const monitor = new ContractMonitor("testnet");
    monitor.watch({ contractIds: ["CTEST"], startLedger: 9, decode: false });
    jest
      .spyOn(monitor.getServer(), "getEvents")
      .mockResolvedValueOnce({ events: [rawEvent(10)], latestLedger: 10 } as never)
      .mockResolvedValueOnce({ events: [rawEvent(10), rawEvent(10, "1")], latestLedger: 11 } as never);

    const delivered: string[] = [];
    monitor.on("event", (event) => delivered.push(event.id));

    await monitor.fetchAndEmitEvents();
    await monitor.fetchAndEmitEvents();

    expect(delivered).toEqual(["10-0", "10-1"]);
  });
});
