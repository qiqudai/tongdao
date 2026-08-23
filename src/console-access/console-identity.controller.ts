import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from './console-auth.guard';
import { ConsoleIdentityService } from './console-identity.service';
import { PlatformUserStatus } from './console-identity.repository';
import { RequireConsoleAccess } from './console-permission.decorator';
import { ConsolePermissionGuard } from './console-permission.guard';

const identifierSchema = z.string().regex(/^[1-9]\d{0,9}$/);
const platformUserStatusSchema = z.enum(['active', 'locked', 'suspended']);
const roleCodesSchema = z.array(z.string().trim().min(3).max(96)).min(1).max(16)
  .refine((roleCodes) => new Set(roleCodes).size === roleCodes.length, 'Role codes must be unique.');
const loginNameSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,95}$/);
const passwordSchema = z.string().min(12).max(256);
const createPlatformUserSchema = z.object({
  displayName: z.string().trim().min(1).max(160),
  loginName: loginNameSchema,
  password: passwordSchema,
  roleCodes: roleCodesSchema,
}).strict();
const updatePlatformUserSchema = z.object({
  displayName: z.string().trim().min(1).max(160),
  roleCodes: roleCodesSchema,
  status: platformUserStatusSchema,
}).strict();
const changeOwnPasswordSchema = z.object({
  currentPassword: passwordSchema,
  newPassword: passwordSchema,
}).strict();
const resetPasswordSchema = z.object({
  newPassword: passwordSchema,
  reason: z.string().trim().min(5).max(500),
}).strict();
const listPlatformUsersSchema = z.object({
  afterLoginName: z.string().trim().min(1).max(96).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: platformUserStatusSchema.optional(),
}).strict();

const platformRoleRead = {
  permissionCodes: ['security:role:read'],
  subjectTypes: ['platform'] as const,
};
const platformUserRead = {
  permissionCodes: ['security:user:read'],
  subjectTypes: ['platform'] as const,
};
const platformUserWrite = {
  permissionCodes: ['security:user:write'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
  mfaPolicyKey: 'security' as const,
};
const platformPasswordChange = {
  permissionCodes: [],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
  mfaPolicyKey: 'security' as const,
};

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException({
      code,
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
  }
  return parsed.data;
}

@Controller('manage/security')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ConsoleIdentityController {
  constructor(private readonly consoleIdentityService: ConsoleIdentityService) {}

  @Get('roles')
  @RequireConsoleAccess(platformRoleRead)
  async roles() {
    return { items: await this.consoleIdentityService.listPlatformRoles() };
  }

  @Get('users')
  @RequireConsoleAccess(platformUserRead)
  async listUsers(@Query() query: unknown) {
    const input = parseOrThrow(listPlatformUsersSchema, query, 'INVALID_CONSOLE_PLATFORM_USER_LIST_REQUEST');
    const users = await this.consoleIdentityService.listPlatformUsers({
      afterLoginName: input.afterLoginName,
      limit: input.limit + 1,
      status: input.status as PlatformUserStatus | undefined,
    });
    const items = users.slice(0, input.limit);
    return {
      items,
      nextAfterLoginName: users.length > input.limit ? items.at(-1)?.loginName ?? null : null,
    };
  }

  @Post('users')
  @RequireConsoleAccess(platformUserWrite)
  async createUser(@Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.consoleIdentityService.createPlatformUser(
      request.consolePrincipal!,
      parseOrThrow(createPlatformUserSchema, body, 'INVALID_CONSOLE_PLATFORM_USER_CREATE_REQUEST'),
      { requestId: request.id, sourceIp: request.ip },
    );
  }

  @Patch('users/:userId')
  @RequireConsoleAccess(platformUserWrite)
  async updateUser(@Param('userId') userId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.consoleIdentityService.updatePlatformUser(
      request.consolePrincipal!,
      {
        ...parseOrThrow(updatePlatformUserSchema, body, 'INVALID_CONSOLE_PLATFORM_USER_UPDATE_REQUEST'),
        targetUserId: parseOrThrow(identifierSchema, userId, 'INVALID_CONSOLE_USER_ID'),
      },
      { requestId: request.id, sourceIp: request.ip },
    );
  }

  @Post('password/change')
  @RequireConsoleAccess(platformPasswordChange)
  async changeOwnPassword(@Body() body: unknown, @Req() request: ConsoleRequest) {
    await this.consoleIdentityService.changeOwnPassword(
      request.consolePrincipal!,
      parseOrThrow(changeOwnPasswordSchema, body, 'INVALID_CONSOLE_PASSWORD_CHANGE_REQUEST'),
      { requestId: request.id, sourceIp: request.ip },
    );
    return { status: 'ok' };
  }

  @Post('users/:userId/password/reset')
  @RequireConsoleAccess(platformUserWrite)
  async resetPassword(@Param('userId') userId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    await this.consoleIdentityService.resetPlatformUserPassword(
      request.consolePrincipal!,
      {
        ...parseOrThrow(resetPasswordSchema, body, 'INVALID_CONSOLE_PASSWORD_RESET_REQUEST'),
        targetUserId: parseOrThrow(identifierSchema, userId, 'INVALID_CONSOLE_USER_ID'),
      },
      { requestId: request.id, sourceIp: request.ip },
    );
    return { status: 'ok' };
  }
}
