import { Body, Controller, Inject, Post, ValidationPipe } from "@nestjs/common";
import { BookingDto } from "./bookings.dto.ts";
import { BookingsService } from "./bookings.service.ts";
import type { Member } from "./entities.ts";
import { CurrentMember, Roles } from "./roles.guard.ts";
import { strict } from "./strict.ts";

@Controller("api/v1/bookings")
export class BookingsController {
  constructor(@Inject(BookingsService) private readonly bookings: BookingsService) {}

  @Post()
  @Roles(["clerk"])
  book(
    @CurrentMember() member: Member,
    @Body(new ValidationPipe({ ...strict, expectedType: BookingDto })) asked: BookingDto,
  ) {
    return this.bookings.book(member, asked);
  }
}
