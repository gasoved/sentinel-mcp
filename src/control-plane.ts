import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { ProviderName } from "./types.js";

export interface TenantRecord {
  tenant_id: string;
  display_name: string;
  created_at: string;
}

export interface TenantProviderBinding {
  provider: ProviderName;
  config: Record<string, unknown>;
}

export interface TenantRecordDetails extends TenantRecord {
  policy: Record<string, unknown>;
  provider_binding: TenantProviderBinding | null;
}

export interface ControlPlaneStore {
  initialize(): Promise<void>;
  ensureTenant(record: { tenant_id: string; display_name: string }): Promise<void>;
  listTenants(): Promise<TenantRecord[]>;
  getTenant(tenantId: string): Promise<TenantRecordDetails | null>;
  getPolicy(tenantId: string): Promise<Record<string, unknown> | null>;
  setPolicy(tenantId: string, policy: Record<string, unknown>): Promise<void>;
  getProviderBinding(tenantId: string): Promise<TenantProviderBinding | null>;
  bindProvider(
    tenantId: string,
    binding: TenantProviderBinding
  ): Promise<void>;
}

function parseJson<T>(value: string | null): T | null {
  if (value === null) {
    return null;
  }

  return JSON.parse(value) as T;
}

export class SqliteControlPlaneStore implements ControlPlaneStore {
  private readonly database: DatabaseSync;

  constructor(private readonly databasePath: string = ":memory:") {
    if (databasePath !== ":memory:") {
      mkdirSync(dirname(databasePath), { recursive: true });
    }

    this.database = new DatabaseSync(databasePath);
  }

  async initialize(): Promise<void> {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS tenants (
        tenant_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tenant_policies (
        tenant_id TEXT PRIMARY KEY REFERENCES tenants(tenant_id) ON DELETE CASCADE,
        policy_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tenant_provider_bindings (
        tenant_id TEXT PRIMARY KEY REFERENCES tenants(tenant_id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        config_json TEXT NOT NULL
      );
    `);
  }

  async ensureTenant(record: {
    tenant_id: string;
    display_name: string;
  }): Promise<void> {
    const createdAt = new Date().toISOString();

    this.database
      .prepare(
        `
          INSERT INTO tenants (tenant_id, display_name, created_at)
          VALUES (?, ?, ?)
          ON CONFLICT(tenant_id) DO UPDATE SET display_name = excluded.display_name
        `
      )
      .run(record.tenant_id, record.display_name, createdAt);
  }

  async listTenants(): Promise<TenantRecord[]> {
    return this.database
      .prepare(
        "SELECT tenant_id, display_name, created_at FROM tenants ORDER BY tenant_id"
      )
      .all() as unknown as TenantRecord[];
  }

  async getTenant(tenantId: string): Promise<TenantRecordDetails | null> {
    const tenant = this.database
      .prepare(
        "SELECT tenant_id, display_name, created_at FROM tenants WHERE tenant_id = ?"
      )
      .get(tenantId) as TenantRecord | undefined;

    if (tenant === undefined) {
      return null;
    }

    return {
      ...tenant,
      policy: (await this.getPolicy(tenantId)) ?? {},
      provider_binding: await this.getProviderBinding(tenantId)
    };
  }

  async getPolicy(tenantId: string): Promise<Record<string, unknown> | null> {
    const row = this.database
      .prepare(
        "SELECT policy_json FROM tenant_policies WHERE tenant_id = ?"
      )
      .get(tenantId) as { policy_json: string } | undefined;

    return parseJson<Record<string, unknown>>(row?.policy_json ?? null);
  }

  async setPolicy(
    tenantId: string,
    policy: Record<string, unknown>
  ): Promise<void> {
    this.database
      .prepare(
        `
          INSERT INTO tenant_policies (tenant_id, policy_json)
          VALUES (?, ?)
          ON CONFLICT(tenant_id) DO UPDATE SET policy_json = excluded.policy_json
        `
      )
      .run(tenantId, JSON.stringify(policy));
  }

  async getProviderBinding(
    tenantId: string
  ): Promise<TenantProviderBinding | null> {
    const row = this.database
      .prepare(
        `
          SELECT provider, config_json
          FROM tenant_provider_bindings
          WHERE tenant_id = ?
        `
      )
      .get(tenantId) as
      | { provider: ProviderName; config_json: string }
      | undefined;

    if (row === undefined) {
      return null;
    }

    return {
      provider: row.provider,
      config: parseJson<Record<string, unknown>>(row.config_json) ?? {}
    };
  }

  async bindProvider(
    tenantId: string,
    binding: TenantProviderBinding
  ): Promise<void> {
    this.database
      .prepare(
        `
          INSERT INTO tenant_provider_bindings (tenant_id, provider, config_json)
          VALUES (?, ?, ?)
          ON CONFLICT(tenant_id) DO UPDATE SET
            provider = excluded.provider,
            config_json = excluded.config_json
        `
      )
      .run(tenantId, binding.provider, JSON.stringify(binding.config));
  }
}
