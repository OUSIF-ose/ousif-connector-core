const SPECS = [
  { table: 'insurance_organizations', key: 'organization_id', fields: ['role', 'legal_name', 'status', 'registration_ref'], references: [] },
  { table: 'insurance_models', key: 'model_id', fields: ['oem_org_id', 'asset_class', 'model_name'], references: [['oem_org_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_assets', key: 'asset_id', fields: ['model_id', 'device_id', 'owner_org_id', 'serial_ref', 'lifecycle_state'], references: [['model_id', 'insurance_models', 'model_id'], ['owner_org_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_components', key: 'component_model_id', fields: ['component_type', 'manufacturer_org_id', 'origin_state', 'certification_state'], references: [['manufacturer_org_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_component_instances', key: 'instance_id', fields: ['component_model_id', 'serial_ref', 'lot_ref', 'status'], references: [['component_model_id', 'insurance_components', 'component_model_id']] },
  { table: 'insurance_operators', key: 'operator_id', fields: ['organization_id', 'display_alias', 'role', 'retention_until'], references: [['organization_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_maintenance', key: 'work_order_id', fields: ['asset_id', 'provider_org_id', 'work_type', 'state', 'calibration_state', 'residual_state'], references: [['asset_id', 'insurance_assets', 'asset_id'], ['provider_org_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_installations', key: 'installation_id', fields: ['asset_id', 'instance_id', 'work_order_id', 'action', 'calibration_state', 'occurred_at'], references: [['asset_id', 'insurance_assets', 'asset_id'], ['instance_id', 'insurance_component_instances', 'instance_id'], ['work_order_id', 'insurance_maintenance', 'work_order_id']] },
  { table: 'insurance_credentials', key: 'credential_id', fields: ['subject_type', 'subject_id', 'credential_type', 'issuer', 'verification_state', 'valid_until'], references: [] },
  { table: 'insurance_observations', key: 'observation_id', fields: ['asset_id', 'operator_id', 'control_mode', 'health_state', 'observed_at'], references: [['asset_id', 'insurance_assets', 'asset_id'], ['operator_id', 'insurance_operators', 'operator_id']] },
  { table: 'insurance_inspections', key: 'inspection_id', fields: ['asset_id', 'organization_id', 'report_type', 'result', 'verification_state', 'valid_until'], references: [['asset_id', 'insurance_assets', 'asset_id'], ['organization_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_service_plans', key: 'plan_id', fields: ['provider_org_id', 'plan_type', 'verification_state', 'valid_until'], references: [['provider_org_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_products', key: 'product_id', fields: ['insurer_org_id', 'broker_org_id', 'product_code', 'review_state', 'regulatory_filing_state', 'effective_to'], references: [['insurer_org_id', 'insurance_organizations', 'organization_id'], ['broker_org_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_partner_links', key: 'link_id', fields: ['from_org_id', 'to_org_id', 'relation_type', 'verification_state', 'publicity_state', 'valid_until'], references: [['from_org_id', 'insurance_organizations', 'organization_id'], ['to_org_id', 'insurance_organizations', 'organization_id']] },
  { table: 'insurance_import_batches', key: 'batch_id', fields: ['resource', 'dry_run', 'state', 'row_count', 'success_count', 'error_count'], references: [] },
  { table: 'insurance_interventions', key: 'intervention_id', fields: ['inspection_id', 'asset_id', 'event_id', 'assessment_id', 'action_id', 'operator_id'], references: [['inspection_id', 'insurance_inspections', 'inspection_id'], ['asset_id', 'insurance_assets', 'asset_id']] },
];
export const INSURANCE_TABLES = SPECS.map((spec) => spec.table);

export function migrateInsurance(db) {
  for (const spec of SPECS) {
    const references = spec.references.map(([field, table]) => `FOREIGN KEY (tenant_id, ${field}) REFERENCES ${table}(tenant_id, entity_id)`).join(', ');
    db.exec(`CREATE TABLE IF NOT EXISTS ${spec.table} (
      tenant_id TEXT NOT NULL, entity_id TEXT NOT NULL,
      ${spec.fields.map((field) => `${field} ${['row_count', 'success_count', 'error_count'].includes(field) ? 'INTEGER' : field === 'dry_run' ? 'INTEGER' : 'TEXT'}`).join(', ')},
      data TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (tenant_id, entity_id)${references ? `, ${references}` : ''}
    )`);
    for (const field of spec.fields.filter((field) => field.endsWith('_id') || ['result', 'state', 'status', 'verification_state', 'health_state'].includes(field))) {
      db.exec(`CREATE INDEX IF NOT EXISTS idx_${spec.table}_${field} ON ${spec.table}(tenant_id, ${field})`);
    }
  }
}

export function projectInsurance(db, tenant, collection, entityId, record, now) {
  const spec = SPECS.find((item) => item.table === collection);
  if (!spec) return;
  const columns = ['tenant_id', 'entity_id', ...spec.fields, 'data', 'updated_at'];
  const values = [tenant, entityId, ...spec.fields.map((field) => record[field] ?? null), JSON.stringify(record), now];
  db.prepare(`INSERT INTO ${spec.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})
    ON CONFLICT(tenant_id, entity_id) DO UPDATE SET ${columns.slice(2).map((column) => `${column}=excluded.${column}`).join(', ')}`).run(...values);
}

export function insuranceOverview(db, tenant) {
  const tables = Object.fromEntries(INSURANCE_TABLES.map((table) => [table, db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE tenant_id = ?`).get(tenant).count]));
  return { tables, total_rows: Object.values(tables).reduce((sum, value) => sum + value, 0), projection: 'SQLITE_NORMALIZED_FROM_DOMAIN_RECORDS' };
}
