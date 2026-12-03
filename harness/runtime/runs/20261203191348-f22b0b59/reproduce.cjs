const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createRequire } = Module;
const apiRoot = 'F:/DATN/project/apps/api';
const webRoot = 'F:/DATN/project/apps/web';
const out = 'F:/DATN/harness/runtime/runs/20261203191348-f22b0b59';
const apiRequire = createRequire(apiRoot + '/package.json');
const webRequire = createRequire(webRoot + '/package.json');
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://certuser:certdb@localhost:5433/certchain_audit_t038_test?schema=public';
const { NestFactory } = apiRequire('@nestjs/core');
const { JwtService } = apiRequire('@nestjs/jwt');
const request = apiRequire('supertest');
const { AppModule } = require(apiRoot + '/dist/src/app.module.js');
const { configureApp } = require(apiRoot + '/dist/src/app.setup.js');
const { PrismaService } = require(apiRoot + '/dist/src/prisma/prisma.service.js');
const { OrganizationsService } = require(apiRoot + '/dist/src/modules/organizations/organizations.service.js');
const { BatchesService } = require(apiRoot + '/dist/src/modules/batches/batches.service.js');
const { CredentialsService } = require(apiRoot + '/dist/src/modules/credentials/credentials.service.js');
const ts = apiRequire('typescript');
const results = {};
function sourceFunction(file, name, bindings) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let target;
  function visit(node) { if (ts.isFunctionDeclaration(node) && node.name?.text === name) target = node; ts.forEachChild(node, visit); }
  visit(source);
  if (!target) throw new Error('Missing function: ' + name);
  const code = ts.transpileModule(target.getText(source), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  return new Function(...Object.keys(bindings), code + '\nreturn ' + name)(...Object.values(bindings));
}
async function main() {
  const app = await NestFactory.create(AppModule, {logger:false});
  configureApp(app, 'http://localhost:5173');
  await app.init();
  const prisma = app.get(PrismaService);
  try {
    await prisma.organization.create({data:{id:'org_audit_t038',code:'AUDIT_T038',legalName:'Synthetic audit issuer',displayName:'Synthetic audit issuer',status:'ACTIVE'}});
    await prisma.user.createMany({data:[
      {id:'usr_audit_t038_operator',organizationId:'org_audit_t038',email:'operator@audit-t038.local',passwordHash:'SYNTHETIC_NOT_A_PASSWORD_HASH',displayName:'Synthetic operator',role:'ISSUER_OPERATOR'},
      {id:'usr_audit_t038_admin',email:'admin@audit-t038.local',passwordHash:'SYNTHETIC_NOT_A_PASSWORD_HASH',displayName:'Synthetic admin',role:'SYSTEM_ADMIN'},
    ]});
    const actor={userId:'usr_audit_t038_operator',organizationId:'org_audit_t038',email:'operator@audit-t038.local',displayName:'Synthetic operator',role:'ISSUER_OPERATOR'};
    const admin={...actor,userId:'usr_audit_t038_admin',email:'admin@audit-t038.local',role:'SYSTEM_ADMIN',organizationId:null};
    const course=await prisma.course.create({data:{id:'crs_audit_t038',organizationId:'org_audit_t038',code:'AUDIT',name:'Synthetic audit course',version:'1',durationHours:1,gradingRule:'Pass'}});
    await prisma.learner.createMany({data:Array.from({length:101},(_,i)=>({id:'lrn_audit_t038_'+i,organizationId:actor.organizationId,subjectRef:'AUDIT-'+i,displayName:'Synthetic learner '+i}))});
    const jwt=app.get(JwtService).sign({sub:actor.userId});
    const http=app.getHttpServer();
    const nullPatch=await request(http).patch('/v1/courses/'+course.id).set('Authorization','Bearer '+jwt).send({name:null});
    assert.equal(nullPatch.status,500);
    results.null_optional_patch={status:nullPatch.status,errorCode:nullPatch.body.error.code};
    const batches=app.get(BatchesService);
    const batch=await batches.create(actor,{courseId:course.id,title:'Synthetic audit batch'},'audit-t038');
    const badDate=await request(http).post('/v1/batches/'+batch.id+'/entries').set('Authorization','Bearer '+jwt).send({learnerId:'lrn_audit_t038_0',result:'Pass',issuedAt:'2026-02-31T00:00:00Z'});
    assert.equal(badDate.status,201);
    assert.equal(badDate.body.data.entries[0].issuedAt,'2026-03-03T00:00:00Z');
    results.invalid_calendar_date={submitted:'2026-02-31T00:00:00Z',status:badDate.status,stored:badDate.body.data.entries[0].issuedAt};
    await batches.validate(actor,batch.id,'audit-t038');
    await batches.approve({...actor,role:'ISSUER_APPROVER'},batch.id,'audit-t038');
    const frozen=await batches.freeze({...actor,role:'ISSUER_APPROVER'},batch.id,'audit-t038');
    await batches.publish(actor,batch.id,'audit-publish-t038','audit-t038');
    const credentialId=frozen.entries[0].credentialId;
    const credentials=app.get(CredentialsService);
    const revokes=await Promise.allSettled([0,1].map(()=>credentials.revoke(actor,credentialId,{reason:'Synthetic duplicate request'},'audit-same-key-t038','audit-t038')));
    const statuses=revokes.map(x=>x.status==='fulfilled'?200:x.reason.getStatus?.()??500).sort();
    assert.deepEqual(statuses,[200,409]);
    const replay=await credentials.revoke(actor,credentialId,{reason:'Synthetic duplicate request'},'audit-same-key-t038','audit-t038');
    results.concurrent_same_key={statuses,laterReplay:replay.status,records:await prisma.idempotencyRecord.count({where:{key:'audit-same-key-t038'}})};
    const learners=await request(http).get('/v1/learners?page=1&pageSize=100').set('Authorization','Bearer '+jwt);
    assert.equal(learners.body.data.length,100);
    assert.equal(learners.body.meta.total,101);
    results.list_cap={visible:learners.body.data.length,total:learners.body.meta.total};
    await prisma.organization.update({where:{id:actor.organizationId},data:{status:'SUSPENDED'}});
    const organizations=app.get(OrganizationsService);
    const originalFind=prisma.organization.findUnique.bind(prisma.organization);
    let release, seen;
    const wait=new Promise(resolve=>release=resolve);
    const observed=new Promise(resolve=>seen=resolve);
    let first=true;
    prisma.organization.findUnique=async (...args)=>{
      const value=await originalFind(...args);
      if(first && args[0]?.where?.id===actor.organizationId){first=false;seen();await wait;}
      return value;
    };
    const activating=organizations.updateStatus(admin,actor.organizationId,{status:'ACTIVE'},'audit-t038-activate');
    await observed;
    const revoked=await organizations.updateStatus(admin,actor.organizationId,{status:'REVOKED'},'audit-t038-revoke');
    release();
    const activated=await activating;
    prisma.organization.findUnique=originalFind;
    assert.equal(revoked.status,'REVOKED');
    assert.equal(activated.status,'ACTIVE');
    results.issuer_status_race={firstCommitted:revoked.status,finalStatus:activated.status};
  } finally { await app.close(); }

  const appFile=webRoot+'/src/App.tsx';
  const webState={report:{result:'VALID'},activePackage:{payload:{holder:'Original'}},lookupCode:'OLD'};
  const setters={setLookupCode:x=>webState.lookupCode=x,setJsonParseError:()=>{},setUploadedFileName:()=>{},setUploadedFileHash:()=>{},setActivePackage:x=>webState.activePackage=x,setInspectorJsonText:()=>{},setVerificationReport:x=>webState.report=x,showNotice:()=>{}};
  class ApiError extends Error {}
  const search=sourceFunction(appFile,'handleCodeSearch',{...setters,ApiError,verifyByCode:async()=>{throw new Error('Synthetic network failure')}});
  await search('CERT-NEW-FAIL');
  assert.equal(webState.report.result,'VALID');
  assert.equal(webState.activePackage.payload.holder,'Original');
  results.stale_verification={lookupCode:webState.lookupCode,report:webState.report.result,shownHolder:webState.activePackage.payload.holder};
  const inspector=sourceFunction(appFile,'handleInspectorTextChange',{...setters,inspectorTimerRef:{current:null},window:{clearTimeout:()=>{},setTimeout:()=>1},verifyPackageNow:()=>{}});
  inspector(JSON.stringify({payload:{holder:'Changed without verification'},anchor:{},proof:{}}));
  assert.equal(webState.report.result,'VALID');
  assert.equal(webState.activePackage.payload.holder,'Changed without verification');
  results.changed_payload_old_verdict={shownHolder:webState.activePackage.payload.holder,report:webState.report.result};
  let refreshed=0;
  const revokeHandler=sourceFunction(appFile,'handleConfirmRevoke',{
    revokeTarget:{id:'cred_audit_t038',batchEntryId:'ent_audit_t038',code:'CERT-AUDIT'},revokeReasonText:'Synthetic reason',
    runAction:async fn=>fn(),revokeCredential:async()=>({status:'REVOKED'}),
    activePackage:{payload:{credentialId:'cred_audit_t038'}},handleCodeSearch:async()=>refreshed++,setRevokeTarget:()=>{},setRevokeReasonText:()=>{},
  });
  await revokeHandler({preventDefault:()=>{}});
  assert.equal(refreshed,0);
  results.revoke_report_refresh={expectedCredentialId:'cred_audit_t038',comparedEntryId:'ent_audit_t038',verificationRefreshes:refreshed};
  const logoutState={session:'signed-in',serverLogout:false,notice:null};
  const logoutHandler=sourceFunction(appFile,'handleLogout',{
    setIsLoggingOut:()=>{},logout:async()=>{throw new Error('Synthetic network failure')},setSession:x=>logoutState.session=x,
    setSelectedOrgId:()=>{},setSelectedBatchId:()=>{},setAuthError:()=>{},refreshWorkspace:async()=>{},
    showNotice:(tone,message)=>logoutState.notice={tone,message},navigate:()=>{},LOGIN_ROUTE:'/login',
  });
  await logoutHandler();
  assert.equal(logoutState.notice.tone,'success');
  results.failed_logout={...logoutState};
  const React=webRequire('react');
  const {renderToStaticMarkup}=webRequire('react-dom/server');
  const viewFile=webRoot+'/src/pages/public/PublicVerifierPage.tsx';
  const viewModule=new Module(viewFile,module);
  viewModule.paths=Module._nodeModulePaths(webRoot);
  viewModule.require=name=>{
    if(name==='../../domain')return {verifyMeta:{INVALID:{badge:'INVALID',title:'Invalid',summary:'Invalid input',tone:'danger'}}};
    if(name==='../../services')return {downloadCredentialPackageJson:()=>{},formatDateTime:x=>x,shortHash:()=>''};
    return webRequire(name);
  };
  viewModule._compile(ts.transpileModule(fs.readFileSync(viewFile,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,viewFile);
  const {PublicVerifierView}=viewModule.exports;
  const badPackage={payload:{holder:{unexpected:'object'}},anchor:{},proof:{}};
  let renderError;
  try {renderToStaticMarkup(React.createElement(PublicVerifierView,{state:{organizations:[],credentials:[]},verifierMode:'inspector',activePackage:badPackage,verificationReport:{result:'INVALID',checks:[]},inspectorJsonText:JSON.stringify(badPackage)}));}catch(e){renderError=e.message;}
  assert.match(renderError,/Objects are not valid as a React child/);
  results.malformed_json_render={error:renderError};
  fs.writeFileSync(out+'/reproductions.json',JSON.stringify(results,null,2)+'\n');
  process.stdout.write(JSON.stringify(results,null,2)+'\n');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
