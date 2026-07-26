import { describe, expect, it } from "vitest";
import { createBrowserId } from "./browser-id.js";

describe("createBrowserId", () => {
  it("uses randomUUID when the browser provides it", () => {
    const id = createBrowserId({
      randomUUID: () => "12345678-1234-4123-8123-123456789abc",
      getRandomValues: (array) => array,
    });

    expect(id).toBe("12345678-1234-4123-8123-123456789abc");
  });

  it("creates a UUID when randomUUID is unavailable on an HTTP LAN origin", () => {
    const id = createBrowserId({
      getRandomValues: <T extends ArrayBufferView | null>(array: T): T => {
        if (array) {
          const view = array as ArrayBufferView;
          new Uint8Array(view.buffer, view.byteOffset, view.byteLength).fill(0xab);
        }
        return array;
      },
    });

    expect(id).toBe("abababab-abab-4bab-abab-abababababab");
  });
});
