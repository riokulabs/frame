import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  ValidationPipe,
} from "@nestjs/common";
import type { Member } from "./entities.ts";
import { CurrentMember, Roles } from "./roles.guard.ts";
import { strict } from "./strict.ts";
import { ListTentsDto, TentDto } from "./tents.dto.ts";
import { TentsService } from "./tents.service.ts";

@Controller("api/v1/tents")
export class TentsController {
  constructor(@Inject(TentsService) private readonly tents: TentsService) {}

  @Get()
  @Roles(["clerk"])
  list(
    @CurrentMember() member: Member,
    @Query(new ValidationPipe({ ...strict, expectedType: ListTentsDto })) { limit }: ListTentsDto,
  ) {
    return this.tents.list(member, limit);
  }

  @Post()
  @Roles(["clerk"])
  create(
    @CurrentMember() member: Member,
    @Body(new ValidationPipe({ ...strict, expectedType: TentDto })) { name }: TentDto,
  ) {
    return this.tents.create(member, name);
  }

  @Patch(":id")
  @Roles(["clerk"])
  change(
    @CurrentMember() member: Member,
    @Param("id", ParseUUIDPipe) id: string,
    @Headers("if-match") seen: string | undefined,
    @Body(new ValidationPipe({ ...strict, expectedType: TentDto })) { name }: TentDto,
  ) {
    const [, version] = /^"(\d+)"$/u.exec(seen ?? "") ?? [];
    if (version === undefined) {
      throw new BadRequestException("Send the version that you have seen in If-Match.");
    }
    return this.tents.change(member, id, Number(version), name);
  }
}
