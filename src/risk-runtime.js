import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));

export class RiskRuntime {
  constructor(store) {
    this.ready = this.load(store);
  }
  async load(store) {
    const candidates = [
      process.env.OUSIF_RISK_MODULE,
      path.resolve(directory, '../../ousif-risk-reduction/src/index.js'),
      path.resolve(directory, '../vendor/risk-reduction/index.js'),
    ].filter(Boolean);
    const filename = candidates.find((candidate) => fs.existsSync(candidate));
    if (!filename) throw new Error('OUSIF risk-reduction module is missing; build with ousif-risk-reduction or its packaged vendor copy.');
    const { RiskReductionService } = await import(pathToFileURL(filename).href);
    this.instance = new RiskReductionService({
      clock: Date.now,
      deviceDirectory: { get: (tenant, id) => store.getDevice(tenant, id) },
      repository: {
        get: (tenant, collection, id) => store.getDomainRecord(tenant, collection, id),
        list: (tenant, collection) => store.listDomainRecords(tenant, collection),
        save: (tenant, collection, id, value) => store.saveDomainRecord(tenant, collection, id, value),
        audit: (...args) => store.audit(...args),
      },
    });
    return this.instance;
  }
  async call(method, ...args) {
    const instance = await this.ready;
    if (typeof instance[method] !== 'function') throw new Error(`Unknown risk-reduction method: ${method}`);
    return instance[method](...args);
  }
}
