import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from "class-validator";
import { IsOptionalNonNull } from "../../../common/validators/optional-non-null.validator";

export class SubmitChainTxDto {
  @ApiPropertyOptional({ example: "btx_01..." })
  @IsOptionalNonNull()
  @IsString()
  transactionId?: string;

  @ApiPropertyOptional({ example: "bat_01..." })
  @IsOptionalNonNull()
  @IsString()
  batchId?: string;

  @ApiPropertyOptional({ example: "cred_01..." })
  @IsOptionalNonNull()
  @IsString()
  credentialId?: string;

  @ApiPropertyOptional({ example: "0x..." })
  @IsOptionalNonNull()
  @IsString()
  @Matches(/^0x[a-fA-F0-9]{64}$/, { message: "txHash phải là mã hex 32 byte hợp lệ" })
  txHash?: string;

  @ApiProperty({ example: 31337 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  chainId!: number;

  @ApiProperty({ example: "0x5fbdb2315678afecb367f032d93f642f64180aa3" })
  @IsString()
  @Matches(/^0x[a-fA-F0-9]{40}$/, { message: "registryAddress không hợp lệ" })
  registryAddress!: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  rejected?: boolean;

  @ApiPropertyOptional({ example: "Người dùng từ chối ký trên ví" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  failureReason?: string;
}
