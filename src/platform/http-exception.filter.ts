import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

type ErrorPayload = {
  code?: string;
  message?: string | string[];
  issues?: unknown;
};

type StatusCodeError = {
  code?: unknown;
  statusCode?: unknown;
};

const chineseCodeMessages = {
  CONSOLE_ACCESS_TOKEN_INVALID: '登录会话已失效，请重新登录。',
  CONSOLE_ACCESS_TOKEN_REQUIRED: '请先登录后再继续操作。',
  CONSOLE_ACTIVE_SESSION_NOT_FOUND: '未找到指定的有效登录会话。',
  CONSOLE_CREDENTIALS_INVALID: '用户名或密码错误。',
  CONSOLE_CURRENT_SESSION_REQUIRES_LOGOUT: '当前登录会话无法执行此操作，请重新登录后再试。',
  CONSOLE_LOGIN_NAME_ALREADY_EXISTS: '该登录用户名已存在。',
  CONSOLE_MFA_ALREADY_ENABLED: 'MFA 已启用，无需重复绑定。',
  CONSOLE_MFA_CREDENTIAL_UNAVAILABLE: 'MFA 凭据不可用，请联系超管或运维重置后重新绑定。',
  CONSOLE_MFA_ENROLLMENT_REQUIRED: '完成 MFA 绑定后才能访问业务功能。',
  CONSOLE_MFA_ENROLLMENT_NOT_PENDING: '当前没有待确认的 MFA 绑定。',
  CONSOLE_MFA_INVALID: 'MFA 验证码无效。',
  CONSOLE_MFA_KEY_UNAVAILABLE: 'MFA 绑定暂不可用，请先配置加密密钥。',
  CONSOLE_MFA_NOT_ENABLED: 'MFA 尚未启用。',
  CONSOLE_MFA_RECENT_ASSERTION_EXPIRED: '本次 MFA 验证已过期，请重新验证。',
  CONSOLE_MFA_RECENT_ASSERTION_REQUIRED: '此操作需要先完成 MFA 验证。',
  CONSOLE_MFA_REQUIRED: '该账号需要完成 MFA 验证后才能登录。',
  CONSOLE_PASSWORD_MUST_CHANGE: '当前密码已过期，请先修改密码。',
  CONSOLE_PASSWORD_POLICY_VIOLATION: '密码不符合安全策略。',
  CONSOLE_PERMISSION_DENIED: '当前账号没有执行此操作的权限。',
  CONSOLE_PERSISTENCE_NOT_CONFIGURED: '控制台持久化存储尚未配置。',
  CONSOLE_PLATFORM_ROLE_INVALID: '平台角色配置无效。',
  CONSOLE_PLATFORM_USER_NOT_FOUND: '未找到指定的平台用户。',
  CONSOLE_PRINCIPAL_REQUIRED: '无法确认当前登录主体。',
  CONSOLE_SELF_PASSWORD_RESET_FORBIDDEN: '不能重置自己的密码，请使用修改密码功能。',
  CONSOLE_SELF_ROLE_OR_STATUS_CHANGE_FORBIDDEN: '不能修改自己的角色或账号状态。',
  CONSOLE_SHAREHOLDER_ROLE_MUST_BE_READ_ONLY: '股东角色必须保持只读权限。',
  CONSOLE_SUBJECT_FORBIDDEN: '当前登录主体无权访问此功能。',
  CONSOLE_UNFAMILIAR_SOURCE_IP: '检测到新的登录来源 IP，请确认本次登录安全。',
  CONSOLE_USER_NOT_FOUND: '未找到指定用户。',
  RATE_LIMIT_EXCEEDED: '请求频率过高，请稍后再试。',
} as const;

function hasChineseText(message: string | string[] | undefined): boolean {
  const messages = Array.isArray(message) ? message : [message];
  return messages.length > 0 && messages.every((item) => typeof item === 'string' && /[\u3400-\u9fff]/.test(item));
}

function fallbackChineseMessage(status: number): string {
  if (status >= 500) return '服务暂时不可用，请稍后再试。';
  if (status === HttpStatus.TOO_MANY_REQUESTS) return '请求频率过高，请稍后再试。';
  return '请求未被接受，请检查输入后重试。';
}

function chineseMessage(code: string | undefined, message: string | string[] | undefined, status: number): string | string[] {
  const mapped = code ? chineseCodeMessages[code as keyof typeof chineseCodeMessages] : undefined;
  return mapped ?? (hasChineseText(message) ? message! : fallbackChineseMessage(status));
}

function statusFromException(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) {
    return undefined;
  }

  const statusCode = (exception as StatusCodeError).statusCode;
  return typeof statusCode === 'number' && Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
    ? statusCode
    : undefined;
}

function codeFromException(exception: unknown, status: number): string | undefined {
  if (typeof exception !== 'object' || exception === null) {
    return undefined;
  }

  const code = (exception as StatusCodeError).code;
  return status === HttpStatus.TOO_MANY_REQUESTS && code === 'RATE_LIMIT_EXCEEDED'
    ? code
    : undefined;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<FastifyRequest>();
    const reply = context.getResponse<FastifyReply>();
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : statusFromException(exception) ?? HttpStatus.INTERNAL_SERVER_ERROR;
    const response = exception instanceof HttpException ? exception.getResponse() : undefined;
    const payload = typeof response === 'object' && response !== null ? (response as ErrorPayload) : {};
    const sourceMessage = payload.message ?? (typeof response === 'string'
      ? response
      : status >= 500
        ? 'Internal server error'
        : status === HttpStatus.TOO_MANY_REQUESTS
          ? 'Rate limit exceeded'
          : 'Request rejected');
    const code = payload.code ?? codeFromException(exception, status) ?? (status === 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_REJECTED');

    reply.status(status).send({
      error: {
        code,
        message: chineseMessage(code, sourceMessage, status),
        ...(payload.issues ? { issues: payload.issues } : {}),
        requestId: request.id,
      },
    });
  }
}
