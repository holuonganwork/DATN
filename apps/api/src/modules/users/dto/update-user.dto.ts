import { ApiPropertyOptional } from "@nestjs/swagger";
import { Role, UserStatus } from "@prisma/client";
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { IsOptionalNonNull } from "../../../common/validators/optional-non-null.validator";

export class UpdateUserDto {
  @ApiPropertyOptional()
  @IsOptionalNonNull()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({ enum: Role })
  @IsOptionalNonNull()
  @IsEnum(Role)
  role?: Role;

  @ApiPropertyOptional({ enum: UserStatus })
  @IsOptionalNonNull()
  @IsEnum(UserStatus)
  status?: UserStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  organizationId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  learnerId?: string | null;

  @ApiPropertyOptional({ minLength: 6 })
  @IsOptionalNonNull()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password?: string;
}
