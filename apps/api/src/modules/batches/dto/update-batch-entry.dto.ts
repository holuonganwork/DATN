import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { IsOptionalNonNull } from "../../../common/validators/optional-non-null.validator";
import { IsStrictIsoDateString } from "../../../common/validators/strict-iso-date.validator";

export class UpdateBatchEntryDto {
  @ApiPropertyOptional({ example: "9.0 / 10" })
  @IsOptionalNonNull()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  result?: string;

  @ApiPropertyOptional({ example: "2026-11-14T00:00:00Z" })
  @IsOptionalNonNull()
  @IsStrictIsoDateString()
  issuedAt?: string;

  @ApiPropertyOptional({ example: "2028-11-14T00:00:00Z", nullable: true })
  @IsOptional()
  @IsStrictIsoDateString()
  expiresAt?: string | null;
}
