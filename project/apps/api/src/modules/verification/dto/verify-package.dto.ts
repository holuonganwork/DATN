import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsObject, IsOptional, Matches } from "class-validator";

export class VerifyPackageDto {
  @ApiProperty({
    description: "Gói chứng chỉ JSON gồm payload, anchor và proof",
  })
  @IsObject()
  package!: Record<string, unknown>;

  @ApiPropertyOptional({
    description: "Mã băm SHA-256 dạng hex 0x... (64 ký tự hex) của tệp PDF cần đối chiếu",
    example: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  })
  @IsOptional()
  @Matches(/^0x[a-fA-F0-9]{64}$/, {
    message: "pdfSha256 phải có định dạng hex 0x kèm 64 ký tự",
  })
  pdfSha256?: string;
}
