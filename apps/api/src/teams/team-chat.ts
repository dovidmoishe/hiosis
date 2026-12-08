import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Injectable,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { and, desc, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../lib/db/database.service';
import {
  teams,
  teamMembers,
  users,
  teamChatMessages as messages,
  teamChatReports as reports,
} from '../../lib/db/schema';
import { AccessService } from '../access/access.service';
import {
  PrincipalGuard,
  principal,
  type Principal,
  type PrincipalRequest,
} from '../common/principal';
type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];
class RoomDto {
  @IsUUID() teamId!: string;
}
class HistoryDto extends RoomDto {
  @IsOptional() @IsInt() @Min(1) @Max(2147483647) before?: number;
}
class SendDto extends RoomDto {
  @IsUUID() clientId!: string;
  @IsString() @MinLength(1) @MaxLength(2000) body!: string;
}
class ActionDto extends RoomDto {
  @IsInt() @Min(1) @Max(2147483647) messageId!: number;
  @IsIn(['read', 'report', 'hide']) action!: 'read' | 'report' | 'hide';
}
@Injectable()
export class TeamChatService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: AccessService,
  ) {}
  private async membership(
    tx: Tx,
    actor: Principal,
    teamId: string,
    sending = false,
  ) {
    await this.access.session(actor, false, tx);
    const [team] = await tx
      .select({ ownerId: teams.ownerId })
      .from(teams)
      .where(eq(teams.id, teamId))
      .for(sending ? 'update' : 'share');
    const [member] = await tx
      .select()
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.teamId, teamId),
          eq(teamMembers.userId, actor.userId),
          isNull(teamMembers.leftAt),
        ),
      );
    if (!team || !member)
      throw new ForbiddenException('Active team membership required');
    return {
      member,
      owner: team.ownerId === actor.userId,
      visible: and(
        eq(messages.teamId, teamId),
        sql`${member.id}::uuid = any(${messages.audience})`,
      ),
    };
  }
  history(actor: Principal, input: HistoryDto) {
    return this.database.db.transaction(async (tx) => {
      const { visible, owner } = await this.membership(tx, actor, input.teamId);
      const rows = await tx
        .select({
          id: messages.id,
          name: users.displayName,
          body: sql<
            string | null
          >`case when ${messages.hiddenBy} is null then ${messages.body} end`,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .innerJoin(users, eq(users.id, messages.authorId))
        .where(
          and(
            visible,
            input.before ? lt(messages.id, input.before) : undefined,
          ),
        )
        .orderBy(desc(messages.id))
        .limit(51);
      return {
        items: rows.slice(0, 50).reverse(),
        more: rows.length > 50,
        owner,
      };
    });
  }
  unread(actor: Principal, input: RoomDto) {
    return this.database.db.transaction(async (tx) => {
      const { visible, member } = await this.membership(
        tx,
        actor,
        input.teamId,
      );
      const rows = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            visible,
            gt(messages.id, member.chatReadThrough),
            ne(messages.authorId, actor.userId),
            isNull(messages.hiddenBy),
          ),
        )
        .limit(1);
      return { unread: rows.length > 0 };
    });
  }
  send(actor: Principal, input: SendDto) {
    const body = input.body.trim();
    if (!body || body.includes('\u0000'))
      throw new BadRequestException('Enter a message');
    return this.database.db.transaction(async (tx) => {
      const { member } = await this.membership(tx, actor, input.teamId, true);
      const roster = await tx
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .where(
          and(eq(teamMembers.teamId, input.teamId), isNull(teamMembers.leftAt)),
        );
      await tx
        .insert(messages)
        .values({
          teamId: input.teamId,
          authorId: actor.userId,
          membershipId: member.id,
          clientId: input.clientId,
          body,
          audience: roster.map((m) => m.id),
        })
        .onConflictDoNothing();
      return { sent: true };
    });
  }
  action(actor: Principal, input: ActionDto) {
    return this.database.db.transaction(async (tx) => {
      const { member, visible, owner } = await this.membership(
        tx,
        actor,
        input.teamId,
      );
      const [message] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(and(visible, eq(messages.id, input.messageId)));
      if (!message) throw new NotFoundException('Message unavailable');
      if (input.action === 'read')
        await tx
          .update(teamMembers)
          .set({
            chatReadThrough: sql`greatest(${teamMembers.chatReadThrough}, ${message.id})`,
          })
          .where(eq(teamMembers.id, member.id));
      if (input.action === 'report')
        await tx
          .insert(reports)
          .values({ messageId: message.id, reporterId: actor.userId })
          .onConflictDoNothing();
      if (input.action === 'hide') {
        if (!owner) throw new ForbiddenException('Team owner required');
        await tx
          .update(messages)
          .set({ hiddenBy: actor.userId })
          .where(and(eq(messages.id, message.id), isNull(messages.hiddenBy)));
      }
      return { ok: true };
    });
  }
}
@Controller('teams/chat')
@UseGuards(PrincipalGuard)
export class TeamChatController {
  constructor(private readonly chat: TeamChatService) {}
  @Post('history') @HttpCode(200) history(
    @Req() r: PrincipalRequest,
    @Body() b: HistoryDto,
  ) {
    return this.chat.history(principal(r), b);
  }
  @Post('unread') @HttpCode(200) unread(
    @Req() r: PrincipalRequest,
    @Body() b: RoomDto,
  ) {
    return this.chat.unread(principal(r), b);
  }
  @Post('send') @HttpCode(200) send(
    @Req() r: PrincipalRequest,
    @Body() b: SendDto,
  ) {
    return this.chat.send(principal(r), b);
  }
  @Post('action') @HttpCode(200) action(
    @Req() r: PrincipalRequest,
    @Body() b: ActionDto,
  ) {
    return this.chat.action(principal(r), b);
  }
}
