import { describe, expect, it } from "vitest";
import { isMissingSrc, mediaProblem } from "./mediaProblem.js";

const none = new Set<string>();

describe("mediaProblem", () => {
  it("нет медиа или всё на месте — проблемы нет", () => {
    expect(mediaProblem(undefined, none, none)).toBeNull();
    expect(mediaProblem(["/uploads/s/a.png"], none, none)).toBeNull();
  });

  it("медиа ещё заливается", () => {
    expect(
      mediaProblem(["/uploads/s/a.png"], new Set(["/uploads/s/a.png"]), none),
    ).toBe("pending");
  });

  it("не залилось или не попало в игру — «missing», и это важнее «загружается»", () => {
    const pending = new Set(["/uploads/s/a.png"]);
    expect(
      mediaProblem(
        ["/uploads/s/a.png", "/uploads/s/b.png"],
        pending,
        new Set(["/uploads/s/b.png"]),
      ),
    ).toBe("missing");
    expect(mediaProblem(["/uploads/missing/x.png"], none, none)).toBe(
      "missing",
    );
  });

  it("isMissingSrc узнаёт только заглушки сервера", () => {
    expect(isMissingSrc("/uploads/missing/%D1%84.png")).toBe(true);
    expect(isMissingSrc("/uploads/s/a.png")).toBe(false);
    expect(isMissingSrc("https://x.io/a.png")).toBe(false);
  });
});
