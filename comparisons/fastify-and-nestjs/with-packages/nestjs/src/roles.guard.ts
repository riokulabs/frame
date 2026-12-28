// Looks up the token of each request, and the member and their roles. Nothing is remembered: a token that has ended, and a role
// that was taken away, count from the next request on.
import { createHash } from "node:crypto";
import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { InjectRepository } from "@nestjs/typeorm";
import { IsNull, type Repository } from "typeorm";
import { type Member, Token } from "./entities.ts";

export const Roles = Reflector.createDecorator<string[]>();
export const CurrentMember = createParamDecorator(
  (_: unknown, context: ExecutionContext): Member => context.switchToHttp().getRequest().member,
);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @InjectRepository(Token) private readonly tokens: Repository<Token>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.get(Roles, context.getHandler());
    if (roles === undefined) {
      return true;
    }
    const request = context.switchToHttp().getRequest();
    const [, secret] = /^Bearer (\S+)$/u.exec(request.headers.authorization ?? "") ?? [];
    if (secret === undefined) {
      throw new UnauthorizedException("Send a token.");
    }
    const hash = createHash("sha256").update(secret).digest("hex");
    const token = await this.tokens.findOne({
      where: { hash, endedAt: IsNull() },
      relations: { member: { roles: true } },
    });
    if (token === null) {
      throw new UnauthorizedException("Send a token.");
    }
    if (!token.member.roles.some(({ role }) => roles.includes(role))) {
      throw new ForbiddenException("Your roles do not allow this.");
    }
    request.member = token.member;
    return true;
  }
}
