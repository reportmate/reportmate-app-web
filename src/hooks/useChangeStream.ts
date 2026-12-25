"use client"

import { useEffect, useRef, useState } from "react"

export const CHANGE_STREAM_PATH = "/api/v1/events/stream"

/** Three missed heartbeats: the connection is dead, or something is buffering it. */
export const SILENCE_MS = 45_000
export const FIRST_RETRY_MS = 5_000
export const MAX_RETRY_MS = 5 * 60_000
/** Spreads the refetches of many screens told of the same change. */
export const JITTER_MS = 2_000

/**
 * Calls `onChange` when the API says new data has been stored. Returns whether
 * the stream is live.
 *
 * The stream only hurries a refresh along: callers keep polling, so a stream
 * that is off, refused or buffered by a proxy costs nothing but freshness. The
 * messages carry no data; `onChange` fetches through the normal routes.
 */
export function useChangeStream(onChange: () => void): boolean {
  const [live, setLive] = useState(false)
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    if (typeof EventSource === "undefined") return

    let source: EventSource | null = null
    let silence: ReturnType<typeof setTimeout> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let pending: ReturnType<typeof setTimeout> | undefined
    let delay = FIRST_RETRY_MS
    let missedWhileHidden = false

    const changed = () => {
      if (pending) return
      pending = setTimeout(() => {
        pending = undefined
        if (document.visibilityState === "hidden") missedWhileHidden = true
        else onChangeRef.current()
      }, Math.random() * JITTER_MS)
    }

    const drop = () => {
      clearTimeout(silence)
      source?.close()
      source = null
    }

    const connect = () => {
      const stream = new EventSource(CHANGE_STREAM_PATH)
      source = stream
      let opened = false

      // A stream that was working usually ended on purpose (the API ends each
      // one after a while), so reconnect at once and stay "live" meanwhile.
      const lost = () => {
        drop()
        if (opened) {
          retry = setTimeout(connect, 1_000)
          return
        }
        setLive(false)
        retry = setTimeout(connect, delay)
        delay = Math.min(delay * 2, MAX_RETRY_MS)
      }
      const heard = () => {
        clearTimeout(silence)
        silence = setTimeout(() => {
          opened = false
          lost()
        }, SILENCE_MS)
      }

      heard()
      stream.addEventListener("hello", () => {
        opened = true
        delay = FIRST_RETRY_MS
        heard()
        setLive(true)
        // Anything stored while there was no stream.
        changed()
      })
      stream.addEventListener("ping", heard)
      stream.addEventListener("change", () => {
        heard()
        changed()
      })
      stream.onerror = lost
    }

    const onVisible = () => {
      if (document.visibilityState === "visible" && missedWhileHidden) {
        missedWhileHidden = false
        onChangeRef.current()
      }
    }

    document.addEventListener("visibilitychange", onVisible)
    connect()

    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      clearTimeout(retry)
      clearTimeout(pending)
      drop()
    }
  }, [])

  return live
}
