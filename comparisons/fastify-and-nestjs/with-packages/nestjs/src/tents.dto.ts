import { Type } from "class-transformer";
import { IsInt, IsString, Length, Max, Min } from "class-validator";

export class TentDto {
  @IsString()
  @Length(1, 80)
  name: string;
}

export class ListTentsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit = 25;
}
