import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Request } from 'express';
import type { DatabaseService } from '../../lib/db/database.service';
import type { AuthService } from '../auth/auth.service';
import { JoinDto, WaitlistController } from './waitlist.module';

describe('waitlist', () => {
  it('normalises the email and accepts known roles only', async () => {
    const good = plainToInstance(JoinDto, {
      email: '  Fan@Example.COM ',
      role: 'fan',
    });
    expect(good.email).toBe('fan@example.com');
    expect(await validate(good)).toHaveLength(0);
    const bad = plainToInstance(JoinDto, { email: 'nope', role: 'wizard' });
    expect((await validate(bad)).map((e) => e.property).sort()).toEqual([
      'email',
      'role',
    ]);
  });

  it('rate limits by address and ignores repeat emails', async () => {
    const onConflictDoNothing = jest.fn().mockResolvedValue(undefined);
    const values = jest.fn(() => ({ onConflictDoNothing }));
    const database = {
      db: { insert: jest.fn(() => ({ values })) },
    } as unknown as DatabaseService;
    const limit = jest.fn().mockResolvedValue(undefined);
    const controller = new WaitlistController(database, {
      limit,
    } as unknown as AuthService);
    const result = await controller.join(
      { email: 'fan@example.com', role: 'fan' },
      { ip: '203.0.113.9' } as Request,
    );
    expect(result).toEqual({ status: 'joined' });
    expect(limit).toHaveBeenCalledWith('waitlist-ip:203.0.113.9', 10, 600);
    expect(values).toHaveBeenCalledWith({
      email: 'fan@example.com',
      role: 'fan',
    });
    expect(onConflictDoNothing).toHaveBeenCalled();
  });
});
