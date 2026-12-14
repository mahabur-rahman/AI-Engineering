import {
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ToolClientAuthGuard } from './tool-client-auth.guard';

describe('ToolClientAuthGuard', () => {
  const key = 'a'.repeat(64);
  const client = {
    clientId: 'client-a',
    key,
    userId: 'user-a',
    tenantId: 'tenant-a',
    permissions: ['customer:read'],
  };
  const context = (authorization = `Bearer ${key}`) => {
    const request: {
      headers: { authorization: string };
      toolPrincipal?: unknown;
    } = {
      headers: { authorization },
    };
    return {
      request,
      execution: {
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext,
    };
  };

  it('resolves user, tenant, and permissions only from the server-side key map', () => {
    const config = {
      get: () => JSON.stringify([client]),
    } as unknown as ConfigService;
    const guard = new ToolClientAuthGuard(config);
    const req = context();
    expect(guard.canActivate(req.execution)).toBe(true);
    expect(req.request.toolPrincipal).toEqual({
      clientId: 'client-a',
      userId: 'user-a',
      tenantId: 'tenant-a',
      permissions: ['customer:read'],
    });
  });

  it('rejects unknown credentials and does not accept user headers as identity', () => {
    const config = {
      get: () => JSON.stringify([client]),
    } as unknown as ConfigService;
    const guard = new ToolClientAuthGuard(config);
    const req = context('Bearer wrong');
    expect(() => guard.canActivate(req.execution)).toThrow(
      UnauthorizedException,
    );
    expect(req.request.toolPrincipal).toBeUndefined();
  });

  it('fails closed when no valid server-side identity mapping is configured', () => {
    for (const value of [
      undefined,
      'not-json',
      '[]',
      JSON.stringify([{ ...client, key: 'short' }]),
    ]) {
      const config = { get: () => value } as unknown as ConfigService;
      expect(() =>
        new ToolClientAuthGuard(config).canActivate(context().execution),
      ).toThrow(ServiceUnavailableException);
    }
  });
});
