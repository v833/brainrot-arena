import assert from "node:assert/strict";
import fs from "node:fs";
import { Readable } from "node:stream";
import { afterEach, beforeEach, mock, test } from "node:test";
import { MsEdgeTTS } from "msedge-tts";
import { ttsService } from "./tts-service.js";

const nativeSetTimeout = globalThis.setTimeout;
const nativeClearTimeout = globalThis.clearTimeout;
const timers: NodeJS.Timeout[] = [];
const streams: Readable[] = [];
const clearedTimers: Array<Parameters<typeof clearTimeout>[0]> = [];
let deadlineMs = 15_000;
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  deadlineMs = 15_000;
  clearedTimers.length = 0;
  mock.method(fs.promises, "access", async () => { throw new Error("cache miss"); });
  mock.method(fs.promises, "writeFile", async () => {});
  mock.method(MsEdgeTTS.prototype, "setMetadata", async () => {});
  mock.method(MsEdgeTTS.prototype, "close", () => {});
  mock.method(MsEdgeTTS.prototype, "toStream", () => {
    const audioStream = Readable.from([Buffer.from("audio")]);
    streams.push(audioStream);
    return { audioStream, metadataStream: null };
  });
  mock.method(globalThis, "setTimeout", (callback: () => void, ms: number) => {
    const timer = nativeSetTimeout(callback, ms === 15_000 ? deadlineMs : ms);
    timers.push(timer);
    return timer;
  });
  mock.method(globalThis, "clearTimeout", (timer: Parameters<typeof clearTimeout>[0]) => {
    clearedTimers.push(timer);
    nativeClearTimeout(timer);
  });
});

afterEach(() => {
  for (const timer of timers.splice(0)) nativeClearTimeout(timer);
  for (const stream of streams.splice(0)) stream.destroy();
  mock.restoreAll();
});

function assertTimersCleared() {
  for (const timer of timers) {
    assert(clearedTimers.includes(timer),
      "synthesis deadline must be cleared when the request settles");
  }
}

test("successful synthesis closes the connection and clears its deadline", async () => {
  const closeMock = mock.method(MsEdgeTTS.prototype, "close");
  const result = await ttsService.synthesize({ text: "successful synthesis" });
  assert.match(result.url || "", /^\/static\/tts\/.+\.mp3$/);
  assert.equal(closeMock.mock.callCount(), 1);
  assertTimersCleared();
});

test("disk cache hits bypass synthesis and cache writes", async () => {
  mock.method(fs.promises, "access", async () => {});
  const metadataMock = mock.method(MsEdgeTTS.prototype, "setMetadata");
  const writeMock = mock.method(fs.promises, "writeFile");
  const result = await ttsService.synthesize({ text: "disk cache hit" });
  assert(result.url);
  assert.equal(metadataMock.mock.callCount(), 0);
  assert.equal(writeMock.mock.callCount(), 0);
});

test("metadata initialization failure still closes the connection", async () => {
  const closeMock = mock.method(MsEdgeTTS.prototype, "close");
  mock.method(MsEdgeTTS.prototype, "setMetadata", async () => {
    throw new Error("metadata failed");
  });
  await assert.rejects(ttsService.synthesize({ text: "metadata failure" }), /metadata failed/);
  assert.equal(closeMock.mock.callCount(), 1);
});

test("stream creation failure still closes the connection", async () => {
  const closeMock = mock.method(MsEdgeTTS.prototype, "close");
  mock.method(MsEdgeTTS.prototype, "toStream", () => { throw new Error("stream failed"); });
  await assert.rejects(ttsService.synthesize({ text: "stream creation failure" }), /stream failed/);
  assert.equal(closeMock.mock.callCount(), 1);
});

test("stream errors close the connection and clear the deadline", async () => {
  const closeMock = mock.method(MsEdgeTTS.prototype, "close");
  mock.method(MsEdgeTTS.prototype, "toStream", () => {
    const audioStream = new Readable({ read() { this.destroy(new Error("audio failed")); } });
    streams.push(audioStream);
    return { audioStream, metadataStream: null };
  });
  await assert.rejects(ttsService.synthesize({ text: "stream error" }), /audio failed/);
  assert.equal(closeMock.mock.callCount(), 1);
  assertTimersCleared();
});

test("synthesis timeout closes the connection and clears the deadline", async () => {
  deadlineMs = 1;
  const closeMock = mock.method(MsEdgeTTS.prototype, "close");
  mock.method(MsEdgeTTS.prototype, "toStream", () => {
    const audioStream = new Readable({ read() {} });
    streams.push(audioStream);
    return { audioStream, metadataStream: null };
  });
  await assert.rejects(ttsService.synthesize({ text: "synthesis timeout" }), /timeout/);
  assert.equal(closeMock.mock.callCount(), 1);
  assertTimersCleared();
});

test("identical concurrent requests share one synthesis and one async cache write", async () => {
  const streamMock = mock.method(MsEdgeTTS.prototype, "toStream");
  const writeMock = mock.method(fs.promises, "writeFile");
  const syncWriteMock = mock.method(fs, "writeFileSync", () => {});
  const results = await Promise.all(Array.from({ length: 5 }, () =>
    ttsService.synthesize({ text: "shared synthesis" })));
  assert.equal(streamMock.mock.callCount(), 1);
  assert.equal(writeMock.mock.callCount(), 1);
  assert.equal(syncWriteMock.mock.callCount(), 0);
  assert(results.every((result) => result.url === results[0].url));
});

test("requests during an async cache write wait for the complete file", async () => {
  let writeStarted = false;
  let releaseWrite!: () => void;
  const writeDone = new Promise<void>((resolve) => { releaseWrite = resolve; });
  mock.method(fs.promises, "access", async () => {
    if (!writeStarted) throw new Error("cache miss");
  });
  mock.method(fs.promises, "writeFile", async () => {
    writeStarted = true;
    await writeDone;
  });
  const first = ttsService.synthesize({ text: "pending cache write" });
  await flush();
  assert.equal(writeStarted, true);
  let secondSettled = false;
  const second = ttsService.synthesize({ text: "pending cache write" }).then((result) => {
    secondSettled = true;
    return result;
  });
  await flush();
  const returnedBeforeWrite = secondSettled;
  releaseWrite();
  const results = await Promise.all([first, second]);
  assert.equal(returnedBeforeWrite, false);
  assert.equal(results[0].url, results[1].url);
});

test("failed synthesis is removed from inflight so it can be retried", async () => {
  let attempts = 0;
  mock.method(MsEdgeTTS.prototype, "setMetadata", async () => {
    if (++attempts === 1) throw new Error("temporary failure");
  });
  await assert.rejects(ttsService.synthesize({ text: "retry synthesis" }), /temporary failure/);
  const result = await ttsService.synthesize({ text: "retry synthesis" });
  assert(result.url);
  assert.equal(attempts, 2);
});

test("concurrent synthesis remains limited to three connections", async () => {
  let active = 0;
  let peak = 0;
  mock.method(MsEdgeTTS.prototype, "setMetadata", async () => {
    active++;
    peak = Math.max(peak, active);
  });
  mock.method(MsEdgeTTS.prototype, "close", () => { active--; });
  mock.method(MsEdgeTTS.prototype, "toStream", () => {
    const audioStream = new Readable({ read() {} });
    streams.push(audioStream);
    return { audioStream, metadataStream: null };
  });
  const jobs = Array.from({ length: 8 }, (_, i) =>
    ttsService.synthesize({ text: `bounded synthesis ${i}` }));
  await flush();
  assert.equal(streams.length, 3);
  for (let i = 0; i < jobs.length; i++) {
    assert(streams[i], "queued synthesis should acquire a released slot");
    streams[i].push(Buffer.from("audio"));
    streams[i].push(null);
    await flush();
  }
  await Promise.all(jobs);
  assert.equal(peak, 3);
  assert.equal(active, 0);
});
