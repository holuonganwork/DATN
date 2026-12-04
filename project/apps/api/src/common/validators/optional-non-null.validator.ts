import { ValidateIf } from "class-validator";

/**
 * Skips validation only when a property is omitted (`undefined`), rejecting explicit `null`.
 */
export const IsOptionalNonNull = (): PropertyDecorator =>
  ValidateIf((_object: unknown, value: unknown) => value !== undefined);
