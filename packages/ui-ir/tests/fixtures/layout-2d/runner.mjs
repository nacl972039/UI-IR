import { chromium } from "playwright"
import { createLayoutView } from "../../../src/layout-internal/layout-semantics.js"
import { verifyLayoutProjection } from "../../../src/layout-internal/layout-verification.js"
import { lowerLayoutArtifact } from "../../../src/layout-internal/layout-lowering.js"
import { auditLayoutArtifact } from "../../../src/layout-internal/layout-artifact-audit.js"
import { probeLayoutMeasurements } from "../../../src/layout-internal/web-measurement-adapter.js"
import { collectWebGeometry, calibrateWebGeometry } from "../../../src/layout-internal/web-geometry-adapter.js"
import { compareWebLayoutGeometry } from "../../../src/layout-internal/web-layout-oracle.js"
import { loadLayoutCases, loadNativeSupplement } from "./index.mjs"
import { capabilityInput, hash } from "./cases.mjs"
export { loadLayoutCases }
export const supplementalNativeCases = loadNativeSupplement().cases
const calibrations = new WeakMap()
const freeze = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze)
    Object.freeze(value)
  }
  return value
}
function faultBrowser(browser, execution) {
  return new Proxy(browser, {
    get(target,key) {
      if(key!=="newContext") return typeof target[key]==="function" ? target[key].bind(target) : target[key]
      return async options => {
        const context=await target.newContext(options)
        const newPage=context.newPage.bind(context)
        context.newPage=async()=>{
          const page=await newPage(), setContent=page.setContent.bind(page)
          page.setContent=async(...args)=>{
            await setContent(...args)
            await page.locator('[data-uiir-layout-node="a"]').evaluate(el=>{el.style.flex="0 0 57px"})
            execution.injectedFault={kind:"controlled-runtime-dom-drift",nodeId:"a",field:"size.inline",css:"flex:0 0 57px"}
          }
          return page
        }
        return context
      }
    },
  })
}
function terminalStage(result,target) {
  if(result.semantic.preflight?.status!=="static-pass")return "preflight"
  if(result.semantic.grounded?.status!=="resolved")return "grounded"
  if(result.declaration?.declarationVerdict!=="pass")return "declaration"
  if(result.artifact?.status!=="pass")return "artifact"
  return target==="web"?"runtime":"artifact"
}
async function run(fixture,options={}) {
  const input=structuredClone(fixture.input)
  if(hash(input)!==fixture.inputSha256)throw new Error("Fixture input digest mismatch: "+fixture.caseId)
  const view=createLayoutView(input.view), target=input.target
  let browser=options.browser,owned=false,lowering=null,artifact=null
  let measurementPacks=input.measurementPacks??[]
  const execution={pipelineInvocations:0,runtimeInvocations:0,loweringInvocations:0,auditInvocations:0,
    environmentInvocations:[],hostedCalls:0}
  const getBrowser=async()=>{
    if(!browser){browser=await chromium.launch({headless:true});owned=true}
    return browser
  }
  const first=view.environments[0]
  const adapters={
    probeMeasurements:async v=>{
      measurementPacks=await probeLayoutMeasurements(v,{
        browser:input.queries.length?await getBrowser():browser,
        requests:input.queries,maxAbsErrorLu:1/64,
      })
      return measurementPacks
    },
    capabilityInput:representative=>capabilityInput(representative,target,input.capability,input.lossBudget),
    lower:args=>{
      execution.loweringInvocations++
      lowering=lowerLayoutArtifact({...args,environment:first,lossBudget:input.lossBudget})
      if(lowering.status==="pass"&&input.fault==="gap"){
        const source=lowering.source.replace("gap:0px","gap:1px")
        if(source===lowering.source)throw new Error("Artifact gap fault did not mutate source")
        lowering={...lowering,source}
      }
      if(lowering.status==="pass"&&input.fault==="marker"){
        const source=lowering.source.replace(' data-uiir-layout-node="a"',"")
        if(source===lowering.source)throw new Error("Artifact marker fault did not mutate source")
        lowering={...lowering,source}
      }
      return lowering
    },
    audit:args=>{
      execution.auditInvocations++
      artifact=auditLayoutArtifact({...args,environment:first,lossBudget:input.lossBudget})
      return artifact
    },
  }
  if(target==="web"&&!input.omitRuntime)adapters.runtime=async args=>{
    execution.runtimeInvocations++
    const active=await getBrowser()
    const byEnvironment=[]
    for(const environment of view.environments){
      // Runtime observes the per-environment artifact selected from the same representative.
      const local={...args,target:"web",environment,lossBudget:input.lossBudget}
      if(environment.id!==first.id){
        local.lowering=lowerLayoutArtifact(local)
        const audited=auditLayoutArtifact(local)
        if(audited.status!=="pass")return {status:"inconclusive",reason:"environment-artifact-audit-failed",audit:audited}
      }
      let cache=calibrations.get(active)
      if(!cache){cache=new Map();calibrations.set(active,cache)}
      const key=hash({environment,caps:fixture.toleranceProfile.maxToleranceLuByRelation})
      if(!cache.has(key))cache.set(key,calibrateWebGeometry(environment,{
        browser:active,maxAbsErrorLu:1/64,maxToleranceLuByRelation:fixture.toleranceProfile.maxToleranceLuByRelation,
      }))
      const calibrationProfile=await cache.get(key)
      const observedBrowser=input.fault==="runtime-width"?faultBrowser(active,execution):active
      const observation=await collectWebGeometry(local,{browser:observedBrowser,maxAbsErrorLu:1/64})
      const result=compareWebLayoutGeometry({...local,observation,calibrationProfile})
      execution.environmentInvocations.push(environment.id)
      byEnvironment.push({...result,observation,calibrationProfile})
    }
    const worst=byEnvironment.find(r=>r.status==="violated")
      ??byEnvironment.find(r=>!["pass","degraded-verified"].includes(r.status))??byEnvironment[0]
    return {...worst,byEnvironment}
  }
  try{
    execution.pipelineInvocations++
    const result=await verifyLayoutProjection(view,adapters,{
      target,...(input.measurementPacks===null?{}:{measurementPacks:input.measurementPacks}),
    })
    return freeze({...result,caseId:fixture.caseId,stage:terminalStage(result,target),
      execution,lowering,measurementPacks,evidence:{...result.evidence,inputSha256:fixture.inputSha256,
        target,environmentIds:view.environments.map(e=>e.id),measurementOrigin:fixture.measurement?.origin,
        fault:input.fault,lossBudget:input.lossBudget}})
  }finally{if(owned)await browser.close()}
}
export async function runLayoutCase(fixture,options={}){return run(fixture,options)}
export async function runSupplementalNativeCase(fixture,options={}){
  if(!["compose","swiftui","flutter"].includes(fixture.target))throw new Error("Native supplemental target required")
  return run(fixture,options)
}
