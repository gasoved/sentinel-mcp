export const DEFAULT_TENANT_ID = "default";

export interface TenantContext {
  tenant_id: string;
  agent_id: string;
}

export interface TenantScopedInput {
  tenant_id?: string;
}

export interface TenantResolver {
  resolveTenantId(input: TenantScopedInput): string;
}

export class DefaultTenantResolver implements TenantResolver {
  constructor(private readonly defaultTenantId: string = DEFAULT_TENANT_ID) {}

  resolveTenantId(input: TenantScopedInput): string {
    return input.tenant_id?.trim() || this.defaultTenantId;
  }
}

export function toTenantContext(
  input: TenantScopedInput & { agent_id: string },
  resolver: TenantResolver
): TenantContext {
  return {
    tenant_id: resolver.resolveTenantId(input),
    agent_id: input.agent_id
  };
}
