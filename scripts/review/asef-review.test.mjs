// ASEF-T3 | 评审用例，按 e82b04a 的公开模块接口编写。
// 从已安装锁定依赖的仓库根目录运行 node --import tsx --test /path/to/asef-review.test.mjs
// C 是基线对照，R 是建议保留的业务断言。初次运行预期出现红灯。
// 仅用内存 SQLite、无写入的 Node 子进程、仓库样例和临时目录中的本机回环测试服务。无外部请求或真实部署。
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
const load = file => import(pathToFileURL(resolve('packages',file+'.ts')).href)
const {determineCandidate} = await load('checkrunner/src/candidate')
const {runChecks} = await load('checkrunner/src/checkrunner')
const {createIntake} = await load('intake/src/intake')
const {mergeSignals} = await load('intake/src/merge')
const {computeImpact} = await load('intake/src/revision')
const {compareDocVersions} = await load('docparse/src/docparse')
const {openLedger} = await load('ledger/src/ledger')
const {buildPackage,createHandoverLedger} = await load('handover/src/handover')
const {evaluateMerge} = await load('prpolicy/src/prpolicy')
const {createStagingRegistry} = await load('staging/src/staging')
const {createProductionGate} = await load('release/src/release')
const {createPromotion} = await load('promote/src/promote')
const {createMeter} = await load('meter/src/meter')
const {createT3Adapter} = await load('adapters/t3/src/t3adapter')
const at = '2026-12-22T00:00:00Z', later='2026-12-22T01:00:00Z'
const digest='sha256:'+'a'.repeat(64), sha='a'.repeat(40)
const decision = (...statuses) => determineCandidate({
  requiredChecks:['login'], results:statuses.map(status => ({
    checkId:'login', status, exitCode:status==='PASS'?0:status==='FAIL'?1:null,
    startedUtc:at, endedUtc:at, outputHash:digest, durationMs:0
  }))
})
test('C01 只有一个 PASS 时可以成为候选',()=>assert.equal(decision('PASS').candidate,true))
test('C02 UNKNOWN 阻断候选',()=>assert.equal(decision('UNKNOWN').candidate,false))
test('R01 AC-12 显式 NOT_RUN 也要阻断候选',()=>assert.equal(decision('NOT_RUN').candidate,false))
test('R02 同一检查相互矛盾且没有生效轮次时保持阻断',()=>{
  assert.deepEqual([decision('PASS','FAIL').candidate,decision('FAIL','PASS').candidate],[false,false])
})
test('R03 工作区缺失不能借用调用者目录返回 PASS',()=>{
  const [r]=runChecks([{checkId:'noop',command:process.execPath,args:['-e','void 0']}],
    {workspace:resolve('missing-'+randomUUID()),subjectSha:sha})
  assert.ok(['FAIL','UNKNOWN','NOT_RUN'].includes(r.status),'actual status = '+r.status)
})
const signal={
  schema_version:'asef.signal/v2',signal_id:'r04',project_id:'local-review',source:'REQUIREMENT_DOC',
  source_instance:'docs',source_object_id:'req',source_revision:'4',delivery_id:'r04-doc',
  operation:'UPSERT',occurred_at:at,received_at:at,actor_ref:'test',classification:'internal',
  content_hash:digest,links:['github:demo#217'],
  document:{title:'登录',status:'APPROVED',approval_ref:'ref-4',snapshot_ref:'snap-4',
    snapshot_sha256:digest,locator:'§1',clause_id:'REQ-217',excerpt:'单击只发一次请求'}
}
test('R04 AC-60/67 标准 v2 信封经 ingest → getCurrent → merge 后保留条款 ID',()=>{
  const intake=createIntake(()=>at)
  assert.equal(intake.ingest(signal).status,'ACCEPTED')
  const current=intake.getCurrent('local-review','docs','req')
  assert.ok(current)
  assert.equal(mergeSignals([current])[0]?.requirementClauses[0]?.clauseId,'REQ-217')
})
const clause={clauseId:'REQ-217',sectionPath:'§1',status:'APPROVED',excerpt:'单击登录',kind:'FUNCTIONAL'}
test('R05 AC-37/68 退回草稿时必须识别受影响提案',()=>{
  const impact=computeImpact([clause],[{...clause,status:'DRAFT'}],5,[{proposalId:'P',clauseRefs:['REQ-217']}])
  assert.deepEqual(impact.affectedProposalIds,['P'])
})
test('R06 AC-26 正文相同，仅验收时限变化时也应报告差异',()=>{
  const version = then => ({...clause,acceptanceGivenWhenThen:{given:'有效账号',when:'点击登录',then}})
  assert.equal(compareDocVersions([version('3 秒内成功')],[version('2 秒内成功')]).changed.length,1)
})
test('C03 同一任务不能同时有两个活动 Attempt',()=>{
  const db=openLedger(':memory:')
  db.acquireOwnership('t',1,'run',1,at)
  db.startAttempt('a','t',1,1,at)
  assert.throws(()=>db.startAttempt('b','t',1,1,at),e=>e.code==='ATTEMPT_ACTIVE_EXISTS')
})
test('R07 AC-07 当前 owner 的 epoch 已更新，旧 epoch 不能开始 Attempt',()=>{
  const db=openLedger(':memory:')
  db.acquireOwnership('t',1,'run',2,at)
  assert.throws(()=>db.startAttempt('a','t',1,1,at),e=>['EPOCH_MISMATCH','OWNERSHIP_CONFLICT'].includes(e.code))
})
test('R08 AC-40 两个独立任务的交接可以在同一时刻各消费一次',()=>{
  const db=openLedger(':memory:')
  for(const id of ['a','b']){
    db.acquireOwnership(id,1,'run-'+id,1,at)
    db.startAttempt('from-'+id,id,1,1,at)
    db.finishAttempt('from-'+id,'SUCCEEDED',at)
    db.prepareHandoff(id,'from-'+id,'to-'+id,at)
    db.consumeHandoff(id,later)
  }
  assert.throws(()=>db.consumeHandoff('a',later))
})
function received(){
  const h=createHandoverLedger()
  const granted={actions:['read','edit'],dataDomains:['fixture'],network:false}
  const p=buildPackage({packageId:'transfer',planHash:digest,fromHarness:'A',toHarness:'B',
    contextSummary:'已完成需求评审',remainingWork:['补回归测试'],artifacts:[{name:'plan',sha256:digest}],
    unknowns:[],requested:granted})
  assert.equal(h.receive(p,{receiverHarness:'B',receiverEpoch:1,currentEpoch:1,granted}).ok,true)
  return h
}
test('C04 正确接收者只能提交一次交接',()=>{
  const h=received()
  assert.equal(h.commit('transfer','B',2).ok,true)
  assert.equal(h.commit('transfer','B',2).ok,false)
})
test('R09 AC-40 提交交接时必须与只读接收者一致',()=>{
  const h=received()
  assert.equal(h.commit('transfer','C',2).ok,false)
  assert.equal(h.hasWriteAuthority('transfer'),false)
})
test('R10 AC-44 PR_ONLY 即使审批和测试通过也不产生合并许可',()=>{
  const mode='PR_ONLY', base='b'.repeat(40)
  const verdict=evaluateMerge(mode,{mode,allowedSourceBranches:['feat'],targetBranch:'main',requiredChecks:['ci']},
    {prId:'p',headBranch:'feat',headSha:sha,baseBranch:'main',baseSha:base,checks:[{name:'ci',status:'pass'}],
      review:{reviewer:'qa',reviewedHeadSha:sha,reviewedBaseSha:base}})
  assert.equal(verdict.decision,'BLOCKED')
})
test('R11 AC-41/42 人工明确拒绝时不能因规则通过而 releaseReady',()=>{
  const g=createStagingRegistry()
  assert.equal(g.registerCandidate({artifactId:'x',sha256:digest}).ok,true)
  assert.equal(g.stage('x',digest,at).ok,true)
  assert.equal(g.recordAcceptance('x',{mode:'RULE',signatory:'rule',decision:'ACCEPTED',at}).ok,true)
  const answer=g.recordAcceptance('x',{mode:'HUMAN',signatory:'owner',decision:'REJECTED',at:later})
  assert.equal(answer.ok,true)
  assert.equal(g.acceptanceState('x').releaseReady,false)
})
test('R12 AC-51 UNKNOWN 期间普通解锁必须被拒绝，等待读回对账',()=>{
  const g=createProductionGate()
  assert.equal(g.registerEnvironment('fixture','PROD').ok,true)
  assert.equal(g.bindArtifact('r',{digest,mergeSha:sha,builtAt:at}).ok,true)
  assert.equal(g.grantDecision({decisionId:'d',kind:'H3',envId:'fixture',digest,grantedTo:'qa',at,expiresAt:later}).ok,true)
  assert.equal(g.requestRelease('r','fixture',digest,at).ok,true)
  assert.equal(g.markUnknown('fixture').ok,true)
  assert.equal(g.releaseMutex('fixture','r',at).ok,false)
  assert.equal(g.envState('fixture').active?.state,'UNKNOWN')
})
function promotion(){
  const p=createPromotion({minSamples:500})
  assert.equal(p.start({promotionId:'p',releaseId:'r',digest,batches:[{batchId:'canary',target:5},{batchId:'full',target:100}]}).ok,true)
  return p
}
const observation=samples=>({samples,metricsOk:true,latencyOk:true})
test('C05 有读回且仅 499/500 样本时保持 HOLD',()=>{
  const p=promotion()
  assert.equal(p.readback('p',digest).ok,true)
  p.recordObservation('p',observation(499))
  assert.equal(p.state('p').state,'HOLD')
  assert.equal(p.advance('p').ok,false)
})
test('R13 AC-50 无本批摘要读回，即使采样达标也不能扩量',()=>{
  const p=promotion()
  p.recordObservation('p',observation(500))
  assert.equal(p.advance('p').ok,false)
  assert.equal(p.state('p').currentIndex,0)
})
function metered(n){
  const m=createMeter({minSamples:3}), taskId='one'
  assert.equal(m.registerTask({taskId,taskType:'test',complexity:'low',risk:'low',baselineMinutesPerAccepted:30,baselineMinutesPerDone:30}).ok,true)
  assert.equal(m.freeze(at).ok,true)
  assert.equal(m.recordManual({taskId,category:'ACCEPTANCE',person:'qa',minutes:2,at:later,evidence:'test'}).ok,true)
  for(let i=0;i<n;i++){
    assert.equal(m.recordAttempt({taskId,outcome:'ACCEPTED',noTouch:true,offGateManualMinutes:0,modelWaitMinutes:4,at:later}).ok,true)
  }
  return m.compute(taskId)
}
test('R14 AC-30/31 一个任务重复验收三次不满足三任务样本',()=>{
  assert.equal(metered(3).g2Value,'UNPROVEN')
})
test('R15 AC-29 按 M6 回放调用方式填入的模型等待分钟应单列且不计人工',()=>{
  const v=metered(1)
  assert.equal(v.totalEngineerMinutes,2)
  assert.equal(v.modelWaitMinutes,4)
})
test('R16 AC-22/69 审计元数据不应保留受限消息原文',()=>{
  const marker='SYNTHETIC_RESTRICTED_BODY'
  const a=createT3Adapter({launcherPath:'unused',runner:()=>({exitCode:0,stdout:'Delivered.',stderr:''})})
  assert.equal(a.workflowSignal('test','review',{classification:'restricted',message:marker}),'delivered')
  assert.equal(JSON.stringify(a.getAuditTrail()).includes(marker),false)
})

import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {createHash, randomInt} from 'node:crypto'
const sha256 = bytes=>'sha256:'+createHash('sha256').update(bytes).digest('hex')
test('C06 M4 归档的清单字节、摘要与 stage3 引用应一致', async()=>{
  const folder='reports/M4/M4-05/'
  const s2=JSON.parse(await readFile(folder+'evidence/stage2-delivery.json','utf8'))
  const s3=JSON.parse(await readFile(folder+'evidence/stage3-acceptance.json','utf8'))
  assert.match(s2.staging.artifactId,/^[a-zA-Z0-9_-]+$/)
  const bytes=await readFile(folder+'staging-data/artifacts/'+s2.staging.artifactId)
  assert.equal(sha256(bytes),s2.build.digestD)
  assert.deepEqual(JSON.parse(bytes.toString('utf8')),s2.build.manifest)
  assert.equal(s2.build.digestD,s3.digestD)
  assert.equal(s2.merge.mergeSha,s3.mergeSha)
})
test('R17 拒绝不匹配的新制品后，原制品的磁盘读回必须不变',async()=>{
  const {startStagingService}=await import(pathToFileURL(resolve('scripts/staging-service.mts')).href)
  const dataDir=await mkdtemp(resolve(tmpdir(),'asef-review-'))
  let service
  try {
    for(let i=0;i<5&&!service;i++){
      try{service=await startStagingService({port:randomInt(49152,65536),dataDir})}
      catch(e){if(e.code!=='EADDRINUSE')throw e}
    }
    assert.ok(service,'无法在本地绑定测试服务')
    const base='http://127.0.0.1:'+service.port
    const request=async(path,body,type='application/octet-stream')=>{
      const options=body===undefined?{}:{method:'POST',headers:{'content-type':type},body}
      const res=await fetch(base+path,{...options,redirect:'error',signal:AbortSignal.timeout(5000)})
      return res.json()
    }
    const expected=sha256('fixture-v1')
    assert.equal((await request('/candidates',JSON.stringify({artifactId:'sample',sha256:expected}),'application/json')).ok,true)
    assert.equal((await request('/deploy/sample','fixture-v1')).ok,true)
    assert.equal((await request('/artifacts/sample/readback')).sha256,expected)
    assert.equal((await request('/deploy/sample','fixture-v2')).ok,false)
    assert.equal((await request('/artifacts/sample/readback')).sha256,expected)
  } finally {
    if(service)await service.forceClose()
    await rm(dataDir,{recursive:true,force:true})
  }
})
