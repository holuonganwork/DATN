import { IsString, validate } from "class-validator";
import { IsOptionalNonNull } from "./optional-non-null.validator";
import { IsStrictIsoDateString, parseStrictIsoDate } from "./strict-iso-date.validator";

class SampleDto {
  @IsOptionalNonNull()
  @IsString()
  name?: string;

  @IsStrictIsoDateString()
  issuedAt!: string;
}

describe("Custom DTO validators", () => {
  describe("parseStrictIsoDate / IsStrictIsoDateString", () => {
    it("accepts valid leap-day and timezone-offset ISO-8601 timestamps", () => {
      expect(parseStrictIsoDate("2024-02-29T00:00:00Z").toISOString()).toBe(
        "2024-02-29T00:00:00.000Z",
      );
      expect(parseStrictIsoDate("2026-11-14T07:00:00+07:00").toISOString()).toBe(
        "2026-11-14T00:00:00.000Z",
      );
    });

    it("rejects impossible calendar dates instead of rolling over", async () => {
      for (const badDate of [
        "2026-02-31T00:00:00Z",
        "2025-02-29T00:00:00Z",
        "2026-04-31T00:00:00Z",
        "2026-13-01T00:00:00Z",
        "2026-11-14",
      ]) {
        expect(() => parseStrictIsoDate(badDate)).toThrow();
        const dto = new SampleDto();
        dto.issuedAt = badDate;
        const errors = await validate(dto);
        expect(errors.some((err) => err.property === "issuedAt")).toBe(true);
      }
    });
  });

  describe("IsOptionalNonNull", () => {
    it("allows undefined but rejects explicit null", async () => {
      const omitted = new SampleDto();
      omitted.issuedAt = "2026-11-14T00:00:00Z";
      expect(await validate(omitted)).toHaveLength(0);

      const withNull = new SampleDto();
      withNull.issuedAt = "2026-11-14T00:00:00Z";
      (withNull as unknown as Record<string, unknown>).name = null;
      const errors = await validate(withNull);
      expect(errors.some((err) => err.property === "name")).toBe(true);
    });
  });
});
