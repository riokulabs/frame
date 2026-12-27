import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

@Entity("member_role")
export class MemberRole {
  @PrimaryColumn({ name: "member_id", type: "uuid" })
  memberId: string;

  @PrimaryColumn({ type: "text" })
  role: string;

  @ManyToOne("Member", "roles")
  @JoinColumn({ name: "member_id" })
  member: unknown;
}

@Entity("member")
export class Member {
  @PrimaryColumn({ type: "uuid" })
  id: string;

  @Column({ name: "company_id", type: "uuid" })
  companyId: string;

  @Column({ type: "text" })
  name: string;

  @OneToMany(() => MemberRole, "member")
  roles: MemberRole[];
}

@Entity("token")
export class Token {
  /** Only this is kept, so a copy of the table lets nobody in. */
  @PrimaryColumn({ type: "text" })
  hash: string;

  @ManyToOne(() => Member)
  @JoinColumn({ name: "member_id" })
  member: Member;

  @Column({ name: "ended_at", type: "timestamptz", nullable: true })
  endedAt: Date | null;
}

/** What each record has. */
abstract class CompanyRecord {
  @PrimaryGeneratedColumn("uuid")
  id: string;

  @Column({ name: "company_id", type: "uuid" })
  companyId: string;

  @Column({ type: "integer", default: 1 })
  version: number;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt: Date;

  @Column({ name: "created_by", type: "uuid" })
  createdBy: string;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt: Date;

  @Column({ name: "updated_by", type: "uuid" })
  updatedBy: string;
}

@Entity("tent")
export class Tent extends CompanyRecord {
  @Column({ length: 80 })
  name: string;
}

@Entity("booking")
export class Booking extends CompanyRecord {
  @Column({ name: "tent_id", type: "uuid" })
  tentId: string;

  @Column({ name: "starts_at", type: "timestamptz" })
  startsAt: Date;

  @Column({ name: "ends_at", type: "timestamptz" })
  endsAt: Date;

  @Column({ type: "text", default: "booked" })
  status: string;
}

/** Who changed what. */
@Entity("history")
export class HistoryRow {
  @PrimaryGeneratedColumn("identity", { type: "bigint", generatedIdentity: "ALWAYS" })
  id: string;

  @Column({ name: "company_id", type: "uuid" })
  companyId: string;

  @Column({ name: "member_id", type: "uuid" })
  memberId: string;

  @Column({ type: "text" })
  action: string;

  @Column({ name: "record_id", type: "uuid" })
  recordId: string;

  @Column({ type: "integer" })
  version: number;

  @Column({ type: "jsonb" })
  change: object;
}
