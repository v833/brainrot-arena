import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { ArenaVoicePlayer, type VoiceQueueItem } from "./voice-player";

class FakeAudio extends EventTarget {
  static instances: FakeAudio[] = [];
  crossOrigin = "";
  preload = "";
  currentTime = 0;
  duration = 10;
  ended = false;
  paused = true;
  emitPause = true;

  constructor(public src: string) {
    super();
    FakeAudio.instances.push(this);
  }

  async play() {
    this.paused = false;
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    if (this.emitPause) {
      queueMicrotask(() => this.dispatchEvent(new Event("pause")));
    }
  }

  end() {
    this.ended = true;
    this.paused = true;
    this.dispatchEvent(new Event("ended"));
  }
}

class FakeAudioNode {
  static instances: FakeAudioNode[] = [];
  pan = { value: 0 };
  disconnected = false;

  constructor() {
    FakeAudioNode.instances.push(this);
  }

  connect() {}

  disconnect() {
    this.disconnected = true;
  }
}

class FakeAudioContext {
  state = "running";
  destination = {};
  createMediaElementSource() { return new FakeAudioNode(); }
  createStereoPanner() { return new FakeAudioNode(); }
  async resume() { this.state = "running"; }
  async close() { this.state = "closed"; }
}

const originalAudio = Object.getOwnPropertyDescriptor(globalThis, "Audio");
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const players: ArenaVoicePlayer[] = [];
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const speechResponse = (url = "/test.mp3") => Response.json({ url });
const item = (key: string): VoiceQueueItem => ({
  key,
  text: key,
  voiceId: "zh-CN-XiaoyiNeural",
  pan: -0.55,
});

function createPlayer() {
  const player = new ArenaVoicePlayer();
  players.push(player);
  return player;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  FakeAudio.instances = [];
  FakeAudioNode.instances = [];
  Object.defineProperty(globalThis, "Audio", { configurable: true, value: FakeAudio });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { AudioContext: FakeAudioContext },
  });
  mock.method(globalThis, "fetch", async () => speechResponse());
});

afterEach(() => {
  for (const player of players.splice(0)) player.dispose();
  mock.restoreAll();
  if (originalAudio) Object.defineProperty(globalThis, "Audio", originalAudio);
  else Reflect.deleteProperty(globalThis, "Audio");
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("sequential playback advances and disconnects completed audio nodes", async () => {
  const player = createPlayer();
  let playing = new Set<string>();
  player.setListener((keys) => { playing = keys; });
  player.enqueue(item("first"));
  player.enqueue(item("second"));
  await flush();
  assert.equal(FakeAudio.instances.length, 1);
  assert.deepEqual([...playing], ["first"]);

  FakeAudio.instances[0].end();
  await flush();
  assert.equal(FakeAudio.instances.length, 2);
  assert.deepEqual([...playing], ["second"]);
  assert(FakeAudioNode.instances.slice(0, 2).every((node) => node.disconnected));

  FakeAudio.instances[1].end();
  await flush();
  assert.equal(playing.size, 0);
});

test("stopAll prevents pending synthesis from reviving old speech", async () => {
  const pending = deferred<Response>();
  mock.method(globalThis, "fetch", () => pending.promise);
  const player = createPlayer();
  player.enqueue(item("old"));
  player.stopAll();
  pending.resolve(speechResponse());
  await flush();
  assert.equal(FakeAudio.instances.length, 0);
});

test("a new queue does not wait for or get consumed by a cancelled queue", async () => {
  const pending = deferred<Response>();
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { text } = JSON.parse(init.body as string) as { text: string };
    return text === "old" ? pending.promise : speechResponse(`/${text}.mp3`);
  });
  const player = createPlayer();
  player.enqueue(item("old"));
  player.stopAll();
  player.enqueue(item("new"));
  player.enqueue(item("next"));
  await flush();
  assert.deepEqual(FakeAudio.instances.map((audio) => audio.src), ["/new.mp3"]);

  pending.resolve(speechResponse("/old.mp3"));
  await flush();
  assert.equal(FakeAudio.instances.length, 1);
  FakeAudio.instances[0].end();
  await flush();
  assert.equal(FakeAudio.instances[1].src, "/next.mp3");
});

test("playNow invalidates older overlapping requests", async () => {
  const pending = deferred<Response>();
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { text } = JSON.parse(init.body as string) as { text: string };
    return text === "old" ? pending.promise : speechResponse("/new.mp3");
  });
  const player = createPlayer();
  player.enqueue(item("old"), true);
  player.playNow(item("new"));
  await flush();
  pending.resolve(speechResponse("/old.mp3"));
  await flush();
  assert.deepEqual(FakeAudio.instances.map((audio) => audio.src), ["/new.mp3"]);
});

test("stopAll cleans up without depending on a browser pause event", async () => {
  const player = createPlayer();
  player.enqueue(item("first"));
  await flush();
  FakeAudio.instances[0].emitPause = false;
  player.stopAll();
  assert(FakeAudioNode.instances.every((node) => node.disconnected));
  player.enqueue(item("second"));
  await flush();
  assert.equal(FakeAudio.instances.length, 2);
});

test("mid-speech interruption cuts audio and then advances the queue", async () => {
  const player = createPlayer();
  let cuts = 0;
  player.enqueue({
    ...item("main"),
    interrupt: { ...item("interrupt"), cutRatio: 0.55, onCut: () => { cuts++; } },
  });
  player.enqueue(item("next"));
  await flush();
  const main = FakeAudio.instances[0];
  main.currentTime = 6;
  main.dispatchEvent(new Event("timeupdate"));
  await flush();
  assert.equal(main.paused, true);
  assert.equal(cuts, 1);
  assert.equal(FakeAudio.instances.length, 2);
  FakeAudio.instances[1].end();
  await flush();
  assert.equal(FakeAudio.instances.length, 3);
});

test("stopAll during an interruption callback prevents follow-up audio", async () => {
  const player = createPlayer();
  player.enqueue({
    ...item("main"),
    interrupt: { ...item("interrupt"), cutRatio: 0.55, onCut: () => player.stopAll() },
  });
  await flush();
  FakeAudio.instances[0].currentTime = 6;
  FakeAudio.instances[0].dispatchEvent(new Event("timeupdate"));
  await flush();
  assert.equal(FakeAudio.instances.length, 1);
});

test("stopped audio no longer handles stale timeupdate events", async () => {
  const player = createPlayer();
  let cuts = 0;
  player.enqueue({
    ...item("main"),
    interrupt: { ...item("interrupt"), cutRatio: 0.55, onCut: () => { cuts++; } },
  });
  await flush();
  player.stopAll();
  await flush();
  FakeAudio.instances[0].currentTime = 6;
  FakeAudio.instances[0].dispatchEvent(new Event("timeupdate"));
  assert.equal(cuts, 0);
});

for (const failure of ["http", "network", "empty"] as const) {
  test(`failed synthesis (${failure}) can be retried`, async () => {
    let requests = 0;
    mock.method(globalThis, "fetch", async () => {
      if (++requests > 1) return speechResponse();
      if (failure === "network") throw new Error("offline");
      return failure === "http" ? new Response(null, { status: 503 }) : Response.json({});
    });
    const player = createPlayer();
    player.enqueue(item("retry"));
    await flush();
    player.enqueue(item("retry"));
    await flush();
    assert.equal(requests, 2);
    assert.equal(FakeAudio.instances.length, 1);
  });
}

test("successful synthesis requests remain shared and cached", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async () => speechResponse());
  const player = createPlayer();
  player.enqueue(item("same"));
  player.enqueue({ ...item("same"), key: "second" });
  await flush();
  FakeAudio.instances[0].end();
  await flush();
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(FakeAudio.instances.length, 2);
});

test("the URL cache stays bounded while retaining recent entries", async () => {
  const fetchMock = mock.method(globalThis, "fetch", async () => speechResponse());
  const player = createPlayer();
  for (let i = 0; i < 150; i++) player.enqueue(item(`cached-${i}`));
  player.stopAll();
  await flush();
  player.playNow(item("cached-0"));
  await flush();
  assert.equal(fetchMock.mock.callCount(), 151);
  player.playNow(item("cached-149"));
  await flush();
  assert.equal(fetchMock.mock.callCount(), 151);
});

test("playback rejection cleans up and advances to the next item", async () => {
  let plays = 0;
  mock.method(FakeAudio.prototype, "play", async function (this: FakeAudio) {
    if (++plays === 1) throw new Error("playback blocked");
    this.paused = false;
  });
  const player = createPlayer();
  player.enqueue(item("blocked"));
  player.enqueue(item("next"));
  await flush();
  assert.equal(FakeAudio.instances.length, 2);
  assert(FakeAudioNode.instances.slice(0, 2).every((node) => node.disconnected));
});

test("dispose prevents pending and future playback", async () => {
  const pending = deferred<Response>();
  mock.method(globalThis, "fetch", () => pending.promise);
  const player = createPlayer();
  player.enqueue(item("pending"));
  player.dispose();
  pending.resolve(speechResponse());
  await flush();
  player.enqueue(item("after-dispose"));
  player.playNow(item("after-dispose"));
  await flush();
  assert.equal(FakeAudio.instances.length, 0);
});
