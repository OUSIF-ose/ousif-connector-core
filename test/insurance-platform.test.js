import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { ConnectorService } from '../src/service.js';

async function baseInput(service) {
  await service.insuranceCall('registerOrganization', 'demo', { organization_id: 'org-oem-test', role: 'OEM', legal_name: '模拟主机厂', display_name: 'OEM', operator_id: 'admin' });
  await service.insuranceCall('registerOrganization', 'demo', { organization_id: 'org-operator-test', role: 'OPERATOR', legal_name: '模拟运营商', display_name: 'Operator', operator_id: 'admin' });
  await service.insuranceCall('registerModel', 'demo', { model_id: 'model-test', oem_org_id: 'org-oem-test', model_name: '模拟机器狗型号', asset_class: 'ROBOT_DOG', specifications: {}, operator_id: 'admin' });
}

test('insurance records are written to normalized SQLite projections in the same tenant', async () => {
  const store = new Store(':memory:');
  try {
    const service = new ConnectorService(store, {});
    await baseInput(service);
    const asset = await service.insuranceCall('registerAsset', 'demo', { asset_id: 'asset-test', model_id: 'model-test', device_id: 'sim-agibot-d1-ultra-01', owner_org_id: 'org-operator-test', serial_ref: 'SIM-SERIAL-TEST', operator_id: 'admin' });
    assert.equal(asset.model_id, 'model-test');
    const row = store.db.prepare('SELECT model_id, device_id, serial_ref FROM insurance_assets WHERE tenant_id = ? AND entity_id = ?').get('demo', 'asset-test');
    assert.deepEqual({ ...row }, { model_id: 'model-test', device_id: 'sim-agibot-d1-ultra-01', serial_ref: 'SIM-SERIAL-TEST' });
    const overview = await service.insuranceCall('platformOverview', 'demo');
    assert.equal(overview.database.tables.insurance_organizations, 2);
    assert.equal(overview.database.tables.insurance_assets, 1);
    assert.equal(store.insuranceDatabaseOverview('other').total_rows, 0);
  } finally { store.close(); }
});

test('JSON snapshot persistence includes normalized insurance tables and can restore them', async () => {
  const filename = path.resolve('test/.insurance-snapshot-test.db');
  for (const suffix of ['', '.snapshot.json', '-wal', '-shm']) fs.rmSync(filename + suffix, { force: true });
  const previous = process.env.OUSIF_STORAGE_MODE;
  process.env.OUSIF_STORAGE_MODE = 'json-snapshot';
  try {
    const store = new Store(filename);
    const service = new ConnectorService(store, {});
    await baseInput(service);
    await service.insuranceCall('registerAsset', 'demo', { asset_id: 'asset-snapshot', model_id: 'model-test', device_id: 'sim-agibot-d1-ultra-01', owner_org_id: 'org-operator-test', serial_ref: 'SIM-SNAPSHOT', operator_id: 'admin' });
    const imported = await service.insuranceCall('importRecords', 'demo', { resource: 'assets', records: [{ asset_id: 'asset-import-snapshot', model_id: 'model-test', device_id: 'sim-agibot-d1-ultra-01', owner_org_id: 'org-operator-test', serial_ref: 'SIM-IMPORT-SNAPSHOT' }], operator_id: 'admin', dry_run: false });
    assert.equal(imported.rows[0].record_id, 'asset-import-snapshot', 'batch must not substitute the parent model ID');
    store.close();
    const restored = new Store(filename);
    const asset = restored.getDomainRecord('demo', 'insurance_assets', 'asset-snapshot');
    assert.equal(asset.serial_ref, 'SIM-SNAPSHOT');
    const restoredBatch = restored.getDomainRecord('demo', 'insurance_import_batches', imported.batch_id);
    assert.equal(restoredBatch.rows[0].record_id, 'asset-import-snapshot', 'entity correlation must survive restart');
    assert.equal(restored.db.prepare('SELECT COUNT(*) AS count FROM insurance_assets').get().count, 2);
    assert.equal(restored.insuranceDatabaseOverview('demo').tables.insurance_models, 1);
    restored.close();
  } finally {
    if (previous === undefined) delete process.env.OUSIF_STORAGE_MODE;
    else process.env.OUSIF_STORAGE_MODE = previous;
    for (const suffix of ['', '.snapshot.json', '-wal', '-shm']) fs.rmSync(filename + suffix, { force: true });
  }
});
