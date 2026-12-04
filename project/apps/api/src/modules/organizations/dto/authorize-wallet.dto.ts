import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsString, Matches, Min } from "class-validator";
import { IsOptionalNonNull } from "../../../common/validators/optional-non-null.validator";

export class AuthorizeWalletDto {
  @ApiProperty({ example: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" })
  @IsString()
  @Matches(/^0x[a-fA-F0-9]{40}$/, { message: "Địa chỉ ví EVM không hợp lệ" })
  address!: string;

  @ApiPropertyOptional({ example: 31337 })
  @IsOptionalNonNull()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  chainId?: number;
}
