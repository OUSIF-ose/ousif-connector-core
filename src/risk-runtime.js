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
    const insuranceFilename = path.join(path.dirname(filename), 'insurance-platform.js');
    if (!fs.existsSync(insuranceFilename)) throw new Error('OUSIF insurance-platform module is missing from the risk-reduction package.');
    const { InsurancePlatformService } = await import(pathToFileURL(insuranceFilename).href);
    const repository = {
      get: (tenant, collection, id) => store.getDomainRecord(tenant, collection, id),
      list: (tenant, collection) => store.listDomainRecords(tenant, collection),
      save: (tenant, collection, id, value) => store.saveDomainRecord(tenant, collection, id, value),
      audit: (...args) => store.audit(...args),
      databaseOverview: (tenant) => store.insuranceDatabaseOverview(tenant),
    };
    this.instance = new RiskReductionService({ clock: Date.now, deviceDirectory: { get: (tenant, id) => store.getDevice(tenant, id) }, repository });
    this.insurance = new InsurancePlatformService({ clock: Date.now, deviceDirectory: { get: (tenant, id) => store.getDevice(tenant, id) }, repository, riskService: this.instance });
    this.services = [this.instance, this.insurance];
    return this.instance;
  }
  async call(method, ...args) {
    await this.ready;
    const service = this.services.find((candidate) => typeof candidate[method] === 'function');
    if (!service) throw new Error(`Unknown risk-reduction or insurance-platform method: ${method}`);
    return service[method](...args);
  }
}
