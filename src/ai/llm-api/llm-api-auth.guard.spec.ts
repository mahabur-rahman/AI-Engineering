import { ConfigService } from '@nestjs/config';
import type { ExecutionContext } from '@nestjs/common';
import { LlmApiAuthGuard } from './llm-api-auth.guard';

describe('LlmApiAuthGuard', () => {
  const makeContext = (authorization?: string): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ headers: authorization ? { authorization } : {} }),
      }),
    }) as unknown as ExecutionContext;

  it('allows local development without a client key when no key is configured', () => {
    const guard = new LlmApiAuthGuard({
      get: (key: string) => ({ NODE_ENV: 'development' })[key],
    } as unknown as ConfigService);
    expect(guard.canActivate(makeContext())).toBe(true);
  });

  it('requires a configured auth key before exposing the API in production', () => {
    const guard = new LlmApiAuthGuard({
      get: (key: string) => ({ NODE_ENV: 'production' })[key],
    } as unknown as ConfigService);
    expect(() => guard.canActivate(makeContext())).toThrow(
      'LLM_API_AUTH_KEY must be configured',
    );
  });

  it('accepts only the matching bearer key when configured', () => {
    const guard = new LlmApiAuthGuard({
      get: (key: string) =>
        ({ NODE_ENV: 'production', LLM_API_AUTH_KEY: 'private-client-secret' })[
          key
        ],
    } as unknown as ConfigService);
    expect(guard.canActivate(makeContext('Bearer private-client-secret'))).toBe(
      true,
    );
    expect(() => guard.canActivate(makeContext('Bearer wrong'))).toThrow(
      'Valid bearer authentication is required.',
    );
  });
});
