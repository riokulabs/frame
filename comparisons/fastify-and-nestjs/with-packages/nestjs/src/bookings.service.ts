import { ConflictException, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { type DataSource, LessThan, MoreThan } from "typeorm";
import type { BookingDto } from "./bookings.dto.ts";
import { Booking, HistoryRow, type Member, Tent } from "./entities.ts";

/** After each booking, the tent has to dry. */
const dryingMs = 2 * 3_600_000;

@Injectable()
export class BookingsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  book({ id: memberId, companyId }: Member, { tent: tentId, period }: BookingDto) {
    const [startsAt, endsAt] = [new Date(period.start), new Date(period.end)];
    if (endsAt <= startsAt) {
      throw new UnprocessableEntityException("The end has to be after the start.");
    }
    return this.dataSource.transaction(async (manager) => {
      // Whoever books the same tent at the same moment waits here.
      const tent = await manager.findOne(Tent, {
        where: { id: tentId, companyId },
        lock: { mode: "pessimistic_write" },
      });
      if (tent === null) {
        throw new UnprocessableEntityException("There is no such tent.");
      }
      const isTaken = await manager.exists(Booking, {
        where: {
          tentId,
          status: "booked",
          startsAt: LessThan(new Date(endsAt.getTime() + dryingMs)),
          endsAt: MoreThan(new Date(startsAt.getTime() - dryingMs)),
        },
      });
      if (isTaken) {
        throw new ConflictException("The tent is taken at this time.");
      }
      const { id, version, status, createdAt, createdBy, updatedAt, updatedBy } = await manager.save(Booking, {
        companyId,
        tentId,
        startsAt,
        endsAt,
        status: "booked",
        version: 1,
        createdBy: memberId,
        updatedBy: memberId,
      });
      await manager.insert(HistoryRow, {
        companyId,
        memberId,
        action: "booking.create",
        recordId: id,
        version: 1,
        change: { tent: [null, tentId], period: [null, { start: period.start, end: period.end }] },
      });
      return { id, version, tent: tentId, status, period, createdAt, createdBy, updatedAt, updatedBy };
    });
  }
}
