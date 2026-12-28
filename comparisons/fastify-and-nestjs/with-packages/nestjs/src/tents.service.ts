import { Injectable, NotFoundException, PreconditionFailedException } from "@nestjs/common";
import { InjectDataSource, InjectRepository } from "@nestjs/typeorm";
import type { DataSource, Repository } from "typeorm";
import { HistoryRow, type Member, Tent } from "./entities.ts";

@Injectable()
export class TentsService {
  constructor(
    @InjectRepository(Tent) private readonly tents: Repository<Tent>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async list({ companyId }: Member, limit: number) {
    // One more than wanted, to know whether there are more.
    const found = await this.tents.find({ where: { companyId }, order: { id: "ASC" }, take: limit + 1 });
    return { records: found.slice(0, limit), more: found.length > limit };
  }

  create({ id: memberId, companyId }: Member, name: string) {
    return this.dataSource.transaction(async (manager) => {
      const tent = await manager.save(Tent, { companyId, name, version: 1, createdBy: memberId, updatedBy: memberId });
      await manager.insert(HistoryRow, {
        companyId,
        memberId,
        action: "tent.create",
        recordId: tent.id,
        version: 1,
        change: { name: [null, name] },
      });
      const { companyId: _, ...shown } = tent;
      return shown;
    });
  }

  change({ id: memberId, companyId }: Member, id: string, version: number, name: string) {
    return this.dataSource.transaction(async (manager) => {
      const tent = await manager.findOne(Tent, { where: { id, companyId }, lock: { mode: "pessimistic_write" } });
      if (tent === null) {
        throw new NotFoundException("There is no such tent.");
      }
      if (tent.version !== version) {
        throw new PreconditionFailedException("Somebody else has changed this tent.");
      }
      const before = tent.name;
      Object.assign(tent, { name, version: version + 1, updatedBy: memberId });
      await manager.save(tent);
      await manager.insert(HistoryRow, {
        companyId,
        memberId,
        action: "tent.update",
        recordId: id,
        version: tent.version,
        change: { name: [before, name] },
      });
      return tent;
    });
  }
}
