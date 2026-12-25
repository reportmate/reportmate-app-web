import { act, renderHook } from "@testing-library/react"
import { CHANGE_STREAM_PATH, FIRST_RETRY_MS, JITTER_MS, SILENCE_MS, useChangeStream } from "./useChangeStream"

class FakeEventSource {
  static all: FakeEventSource[] = []
  onerror: (() => void) | null = null
  closed = false
  private listeners: Record<string, () => void> = {}
  constructor(public url: string) {
    FakeEventSource.all.push(this)
  }
  addEventListener(name: string, listener: () => void) {
    this.listeners[name] = listener
  }
  close() {
    this.closed = true
  }
  send(name: string) {
    act(() => this.listeners[name]?.())
  }
}

const latest = () => FakeEventSource.all[FakeEventSource.all.length - 1]
const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms) })

beforeEach(() => {
  jest.useFakeTimers()
  FakeEventSource.all = []
  ;(global as any).EventSource = FakeEventSource
})
afterEach(() => {
  jest.useRealTimers()
  delete (global as any).EventSource
})

test("is live once greeted, and asks for a fetch on each change", () => {
  const onChange = jest.fn()
  const { result } = renderHook(() => useChangeStream(onChange))
  expect(latest().url).toBe(CHANGE_STREAM_PATH)
  expect(result.current).toBe(false)

  latest().send("hello")
  wait(JITTER_MS)
  expect(result.current).toBe(true)
  expect(onChange).toHaveBeenCalledTimes(1)

  latest().send("change")
  latest().send("change")
  wait(JITTER_MS)
  expect(onChange).toHaveBeenCalledTimes(2)
})

test("a refused stream is not live and is retried less and less often", () => {
  const { result } = renderHook(() => useChangeStream(jest.fn()))
  act(() => latest().onerror?.())
  expect(result.current).toBe(false)
  wait(FIRST_RETRY_MS)
  expect(FakeEventSource.all).toHaveLength(2)

  act(() => latest().onerror?.())
  wait(FIRST_RETRY_MS)
  expect(FakeEventSource.all).toHaveLength(2)
  wait(FIRST_RETRY_MS)
  expect(FakeEventSource.all).toHaveLength(3)
})

test("a stream that ends normally is reopened without leaving live", () => {
  const { result } = renderHook(() => useChangeStream(jest.fn()))
  latest().send("hello")
  act(() => latest().onerror?.())
  expect(result.current).toBe(true)
  wait(1_000)
  expect(FakeEventSource.all).toHaveLength(2)
})

test("a silent stream is given up on", () => {
  const { result } = renderHook(() => useChangeStream(jest.fn()))
  latest().send("hello")
  wait(SILENCE_MS - 1)
  latest().send("ping")
  wait(SILENCE_MS - 1)
  expect(result.current).toBe(true)
  wait(1)
  expect(result.current).toBe(false)
  expect(FakeEventSource.all[0].closed).toBe(true)
})

test("closes the stream when the page goes away", () => {
  const { unmount } = renderHook(() => useChangeStream(jest.fn()))
  unmount()
  expect(latest().closed).toBe(true)
  wait(SILENCE_MS * 2)
  expect(FakeEventSource.all).toHaveLength(1)
})
