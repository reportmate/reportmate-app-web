/**
 * @jest-environment node
 */
import { viewerMayRead } from "../kiosk/tokens"

test("a kiosk session may open the change stream", () => {
  expect(viewerMayRead("/api/v1/events/stream")).toBe(true)
})
