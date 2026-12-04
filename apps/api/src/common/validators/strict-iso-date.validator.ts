import { registerDecorator, ValidationOptions } from "class-validator";

const STRICT_ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/i;

export const parseStrictIsoDate = (value: string): Date => {
  const match = STRICT_ISO_DATETIME_RE.exec(value.trim());
  if (!match) {
    throw new Error(
      "Ngày giờ phải đúng định dạng ISO-8601 kèm múi giờ (ví dụ: 2026-11-14T00:00:00Z)",
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error("Ngày tháng không hợp lệ trên lịch");
  }
  if (hour > 23 || minute > 59 || second > 59) {
    throw new Error("Giờ phút giây không hợp lệ");
  }

  if (match[8].toUpperCase() !== "Z") {
    const offsetHour = Number(match[10]);
    const offsetMinute = Number(match[11]);
    if (offsetHour > 23 || offsetMinute > 59) {
      throw new Error("Múi giờ ISO-8601 không hợp lệ");
    }
  }

  const utcCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    throw new Error(
      `Ngày ${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")} không tồn tại trên lịch`,
    );
  }

  const parsed = new Date(value.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Ngày giờ không hợp lệ");
  }
  return parsed;
};

export const isStrictIsoDateString = (value: unknown): value is string => {
  if (typeof value !== "string") {
    return false;
  }
  try {
    parseStrictIsoDate(value);
    return true;
  } catch {
    return false;
  }
};

export const IsStrictIsoDateString = (validationOptions?: ValidationOptions): PropertyDecorator => {
  return (target: object, propertyKey: string | symbol) => {
    registerDecorator({
      name: "isStrictIsoDateString",
      target: target.constructor,
      propertyName: String(propertyKey),
      options: {
        message: `${String(propertyKey)} phải là ngày giờ ISO-8601 hợp lệ trên lịch (ví dụ: 2026-11-14T00:00:00Z)`,
        ...validationOptions,
      },
      validator: {
        validate(value: unknown): boolean {
          return isStrictIsoDateString(value);
        },
      },
    });
  };
};
