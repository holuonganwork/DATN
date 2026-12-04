import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { IsOptionalNonNull } from "../../../common/validators/optional-non-null.validator";

export class UpdateLearnerDto {
  @ApiPropertyOptional()
  @IsOptionalNonNull()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  cohort?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactRef?: string | null;
}
