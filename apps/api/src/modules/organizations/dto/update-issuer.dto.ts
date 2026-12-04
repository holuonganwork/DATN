import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { IsOptionalNonNull } from "../../../common/validators/optional-non-null.validator";

export class UpdateIssuerDto {
  @ApiPropertyOptional()
  @IsOptionalNonNull()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  legalName?: string;

  @ApiPropertyOptional()
  @IsOptionalNonNull()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  verificationRef?: string | null;
}
