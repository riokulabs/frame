import { Type } from "class-transformer";
import { IsDefined, IsISO8601, IsUUID, ValidateNested } from "class-validator";

export class PeriodDto {
  @IsISO8601()
  start: string;

  @IsISO8601()
  end: string;
}

export class BookingDto {
  @IsUUID()
  tent: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => PeriodDto)
  period: PeriodDto;
}
