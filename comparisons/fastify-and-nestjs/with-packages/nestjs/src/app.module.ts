import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { TypeOrmModule } from "@nestjs/typeorm";
import { BookingsController } from "./bookings.controller.ts";
import { BookingsService } from "./bookings.service.ts";
import { Booking, HistoryRow, Member, MemberRole, Tent, Token } from "./entities.ts";
import { HelloController } from "./hello.controller.ts";
import { RolesGuard } from "./roles.guard.ts";
import { TentsController } from "./tents.controller.ts";
import { TentsService } from "./tents.service.ts";

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: "postgres",
      url: process.env["DATABASE_URL"] ?? "",
      autoLoadEntities: true,
      extra: { max: Number(process.env["DATABASE_CONNECTIONS"]) },
    }),
    TypeOrmModule.forFeature([Token, Member, MemberRole, Tent, Booking, HistoryRow]),
  ],
  controllers: [HelloController, TentsController, BookingsController],
  providers: [TentsService, BookingsService, { provide: APP_GUARD, useClass: RolesGuard }],
})
export class AppModule {}
