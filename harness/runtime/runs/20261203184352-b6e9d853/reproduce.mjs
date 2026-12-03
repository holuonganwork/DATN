import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const root = process.cwd();
const requireApi = createRequire(path.resolve('project/apps/api/package.json'));
const requireWeb = createRequire(path.resolve('project/apps/web/package.json'));
const ts = requireApi('typescript');
const { Role } = requireApi('@prisma/client');
const results = [];
const record = (name, detail) => { results.push({ name, confirmed: true, detail }); console.log(`${name}: ${detail}`); };
function loadTs(file, overrides = {}) {
  const localRequire = createRequire(path.resolve(file));
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, experimentalDecorators: true, esModuleInterop: true } }).outputText;
  const exports = {};
  vm.runInNewContext(output, { exports, require: name => name in overrides ? overrides[name] : localRequire(name), Buffer, console, Date });
  return exports;
}
const actor = { userId: 'usr_audit', role: Role.SYSTEM_ADMIN, displayName: 'Audit', organizationId: null };
const org = { id: 'org_audit', code: 'AUDIT', legalName: 'Audit', displayName: 'Audit', verificationRef: null, status: 'SUSPENDED', createdAt: new Date(), updatedAt: new Date() };
{
  const { OrganizationsService } = requireApi('./dist/src/modules/organizations/organizations.service.js');
  const prisma = { organization: { findUnique: async () => ({ ...org }), update: async ({ data }) => Object.assign(org, data) }, $transaction: async fn => fn(prisma) };
  const service = new OrganizationsService(prisma, { record: async () => {} });
  await Promise.all([service.updateStatus(actor, org.id, { status: 'REVOKED' }, 'audit'), service.updateStatus(actor, org.id, { status: 'ACTIVE' }, 'audit')]);
  assert.equal(org.status, 'ACTIVE');
  record('issuer_reactivation_race', 'Concurrent SUSPENDED -> REVOKED and SUSPENDED -> ACTIVE requests both succeed; final status ACTIVE.');
}
{
  const { parseExpiresInMs } = requireApi('./dist/src/modules/auth/auth-cookie.js');
  const jwt = requireApi('jsonwebtoken');
  const token = jwt.sign({ sub: 'audit' }, 'synthetic-audit-signing-value', { expiresIn: '120' });
  const decoded = jwt.decode(token);
  assert.equal(decoded.exp - decoded.iat, 0);
  assert.equal(parseExpiresInMs('120'), 120000);
  record('jwt_numeric_duration', 'JWT_EXPIRES_IN=120 gives a JWT lifetime of 0 whole seconds and a cookie lifetime of 120 seconds.');
}
const appFile = 'project/apps/web/src/App.tsx';
const appSource = ts.createSourceFile(appFile, fs.readFileSync(appFile, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function appFunction(name, sandbox) {
  let found;
  function walk(node) { if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node; ts.forEachChild(node, walk); }
  walk(appSource);
  assert.ok(found, name);
  const output = ts.transpileModule(found.getText(appSource), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return vm.runInNewContext(`${output}\n${name}`, sandbox);
}
{
  let report = { result: 'VALID' };
  let activePackage = { payload: { holder: 'Old holder' }, anchor: {}, proof: {} };
  const setters = { setLookupCode() {}, setJsonParseError() {}, setUploadedFileName() {}, setUploadedFileHash() {}, setInspectorJsonText() {}, setVerificationReport(value) { report = value; }, setActivePackage(value) { activePackage = value; }, showNotice() {} };
  class ApiError extends Error {}
  const search = appFunction('handleCodeSearch', { ...setters, ApiError, verifyByCode: async () => { throw new Error('Network disconnected'); }, Date });
  await search('CERT-NEW1-0001');
  assert.equal(report.result, 'VALID');
  const edit = appFunction('handleInspectorTextChange', { ...setters, inspectorTimerRef: { current: null }, window: { clearTimeout() {}, setTimeout() { return 1; } }, JSON });
  edit(JSON.stringify({ payload: { holder: 'Changed holder' }, anchor: {}, proof: {} }));
  assert.equal(report.result, 'VALID');
  assert.equal(activePackage.payload.holder, 'Changed holder');
  record('stale_verification', 'A network error keeps VALID; editing holder updates the displayed package while the old VALID report remains. Real App handler bodies were executed.');
}
{
  const constants = loadTs('project/apps/web/src/domain/constants.ts');
  const { PublicVerifierView } = loadTs('project/apps/web/src/pages/public/PublicVerifierPage.tsx', { '../../domain': constants, '../../services': { formatDateTime: () => '', shortHash: () => '', downloadCredentialPackageJson() {} }, 'react/jsx-runtime': requireWeb('react/jsx-runtime') });
  const { renderToString } = requireWeb('react-dom/server');
  const React = requireWeb('react');
  assert.throws(() => renderToString(React.createElement(PublicVerifierView, { state: { organizations: [], credentials: [] }, verifierMode: 'inspector', activePackage: { payload: { holder: { forged: 'name' } }, anchor: {}, proof: {} }, verificationReport: { result: 'INVALID', checks: [] }, lookupCode: '', inspectorJsonText: '{}', jsonParseError: null })), /Objects are not valid as a React child/);
  record('malformed_package_render', 'A package with payload.holder={forged:"name"} passes the App presence check and crashes PublicVerifierView rendering, even with an INVALID report.');
}
{
  const { matchRoutes } = requireWeb('react-router-dom');
  const matched = matchRoutes([{ path: '/verify/:code' }], '/verify/%25');
  const code = matched[0].params.code;
  assert.equal(code, '%');
  assert.throws(() => decodeURIComponent(code), URIError);
  record('route_double_decode', 'React Router already decodes /verify/%25 to code=%; the extra App decodeURIComponent throws URIError.');
}
{
  const { validate } = requireApi('class-validator');
  const { plainToInstance } = requireApi('class-transformer');
  const { CreateCourseDto } = requireApi('./dist/src/modules/courses/dto/create-course.dto.js');
  const dto = plainToInstance(CreateCourseDto, { code: 'AUDIT', name: '  ', version: '1', gradingRule: 'Pass', durationHours: 1 });
  assert.equal((await validate(dto)).length, 0);
  const core = requireApi('@certchain/credential-core');
  const { validateBatchEntries } = requireApi('./dist/src/modules/batches/batch.policy.js');
  assert.equal(core.normalizeText(dto.name), '');
  assert.equal(validateBatchEntries([{ id: 'e', learnerId: 'l', subjectRef: 'L', holderName: 'Audit holder', result: 'Pass', issuedAt: new Date('2026-01-01Z'), expiresAt: null }]).allValid, true);
  const { VerificationService } = requireApi('./dist/src/modules/verification/verification.service.js');
  const payload = { credentialId: 'cred_audit', issuerId: 'org_audit', holder: 'Audit holder', courseId: 'course_audit', courseName: core.normalizeText(dto.name), result: 'Pass', issuedAt: '2026-01-01T00:00:00Z', expiresAt: null, nonce: 'audit', pdfSha256: null };
  const anchor = { chainId: 31337, registryAddress: `0x${'0'.repeat(40)}`, issuerId: payload.issuerId, batchId: 'bat_audit' };
  const digest = core.computePayloadDigest(payload);
  const tree = core.buildMerkleTree([{ key: payload.credentialId, anchor, payloadDigest: digest }]);
  const service = new VerificationService({}, { get: key => key === 'ANCHOR_CHAIN_ID' ? 31337 : anchor.registryAddress }, { now: () => new Date('2026-12-04Z') });
  const report = await service.verifyPackage({ payload, anchor, proof: { leaf: tree.leaves[payload.credentialId], root: tree.root, path: [] } });
  assert.equal(report.result, 'INVALID');
  assert.equal(report.checks[0].key, 'schema');
  record('whitespace_course', 'CreateCourseDto accepts a two-space course name; normalization stores empty text, batch policy passes, and the resulting package fails verifier schema.');
}
{
  const routes = [];
  const api = loadTs('project/apps/web/src/services/api.ts', { '../domain': {}, './apiClient': { apiRequest: async url => { routes.push(url); return Array.from({ length: 100 }, (_, i) => ({ id: i })); } } });
  const credentials = await api.listCredentials();
  assert.equal(credentials.length, 100);
  assert.deepEqual(routes, ['/credentials?page=1&pageSize=100']);
  record('list_truncation', 'The credentials list makes exactly one pageSize=100 request; records 101..1000 cannot reach filtering or actions.');
}
{
  const baseline = JSON.parse(fs.readFileSync('harness/runtime/runs/20261203184352-b6e9d853/product-baseline.json', 'utf8'));
  const changed = Object.entries(baseline).filter(([file, hash]) => createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== hash).map(([file]) => file);
  fs.writeFileSync('harness/runtime/runs/20261203184352-b6e9d853/external-source-changes.json', JSON.stringify({ changed, observation: 'Audit commands do not write source files. A pre-existing T-037 E2E test changed externally during the audit.' }, null, 2) + '\n');
}
fs.writeFileSync('harness/runtime/runs/20261203184352-b6e9d853/reproductions.json', JSON.stringify(results, null, 2) + '\n');
