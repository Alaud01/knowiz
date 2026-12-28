import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chmod, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { loadModule, tempDir } from './test-support.mjs'

const { appServerChat } = loadModule('agents/codexChat.ts')

test('App Server streams only a matching ephemeral turn and rejects failed, unsafe and cancelled sessions', async t => {
  const cwd = tempDir(t)
  const executable = join(cwd, 'fake.mjs')
  await writeFile(executable, `#!${process.execPath}
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'
const send = m => console.log(JSON.stringify(m))
const mode = process.env.MODE
assert.equal(process.argv[2], 'app-server')
assert.ok(process.argv.includes('features.shell_tool=false'))
assert.ok(process.argv.includes('forced_login_method="chatgpt"'))
for await(const line of createInterface({input:process.stdin})){
  const {method,id,params}=JSON.parse(line)
  if(id===8){
    assert.equal(JSON.parse(line).result.action,'decline')
    send({method:'item/completed',params:{threadId:'t',turnId:'r',item:{type:'agentMessage',id:'m',text:'answer'}}})
    send({method:'turn/completed',params:{threadId:'t',turn:{id:'r',status:'completed'}}})
  }
  if(method==='initialize') send({id,result:{}})
  if(method==='thread/start'){
    assert.equal(params.ephemeral,true)
    assert.equal(params.sandbox,'read-only')
    assert.equal(params.approvalPolicy,'never')
    send({id,result:{thread:{id:'t',ephemeral:mode!=='unsafe'},sandbox:{type:'readOnly',networkAccess:false},approvalPolicy:'never'}})
  }
  if(method==='turn/start'){
    assert.equal(params.input[0].text,'question')
    if(mode==='early') send({method:'turn/started',params:{threadId:'t',turn:{id:'r'}}})
    else send({id,result:{turn:{id:'r'}}})
    const event=(method,params)=>send({method,params:{threadId:'t',turnId:'r',...params}})
    event('item/agentMessage/delta',{turnId:'other',delta:'ignored'})
    event('item/agentMessage/delta',{itemId:'m',delta:'answer'})
    if(mode==='cancel') continue
    if(mode==='approval') send({id:4,method:'item/commandExecution/requestApproval',params:{}})
    if(mode==='ask'){
      send({id:8,method:'mcpServer/elicitation/request',params:{}})
      continue
    }
    event('item/completed',{item:{type:'agentMessage',id:'m',phase:mode==='partial'?'commentary':'final_answer',text:'answer'}})
    event('turn/completed',{turn:{id:'r',status:mode==='failed'?'failed':'completed'}})
  }
}`)
  await chmod(executable, 0o700)
  const run = mode => {
    const controller = new AbortController()
    const received = []
    return appServerChat({ executable, cwd, env: { MODE: mode }, browserLogin: true, extraArgs: [],
      instructions: 'system', model: '', prompt: 'question', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      onText(delta) { received.push(delta); if (mode === 'cancel') controller.abort() },
    }).then(result => { if (!result) return null; assert.deepEqual(received, ['answer']); return result.text })
  }
  assert.equal(await run('ok'), 'answer')
  assert.equal(await run('early'), 'answer')
  assert.equal(await run('ask'), 'answer')
  assert.equal(await run('unsafe'), null)
  for (const mode of ['failed', 'partial', 'approval']) await assert.rejects(run(mode), /could not complete/)
  await assert.rejects(run('cancel'), { name: 'AbortError' })
})
