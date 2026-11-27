import { createHash } from "node:crypto"
import { deriveLayoutObligations } from "../../../src/layout-internal/layout-semantics.js"
export const IDS = ["P1","P2","P3a","P3b","P4","P5","P6","P7","P8","P9","N1","N2","N3","N4","N5a","N5b","N6","N7a","N7b","N7c","N8","N9a","N9b","N9c","N10a","N10b"]
export const hash = value => "sha256:" + createHash("sha256").update(JSON.stringify(value)).digest("hex")
export const f = value => ({state:"explicit",value})
export const fixed = valueLu => ({kind:"fixed",valueLu})
export const fraction = (bounds={}) => ({kind:"fraction",weight:1,...bounds})
export function environment(target="web",inline=320,id=target+"-"+inline) {
  return {id,target,adapterVersion:"layout-phase1-v1",targetUnit:target==="web"?"css-px":"logical",
    viewportLu:{inline,block:200},pixelsPerLu:1,dpr:1,scaleSource:"logical-identity",
    typographyProfile:{id:"mono",digest:"sha256:mono-system",locale:"en-US",textScaleDigest:"sha256:identity"}}
}
export function leaf(nodeId,inline=fixed(20),block=fixed(20),text) {
  return {nodeId,parentId:"root",primitive:f({kind:"Leaf"}),children:[],size:{inline:f(inline),block:f(block)},
    ...(text===undefined?{}:{content:f({kind:"text",text,typography:{id:"mono",fontFamily:"monospace",
      fontSizeLu:16,lineHeightLu:20,fontWeight:400,letterSpacingLu:0,whiteSpace:"normal",overflowWrap:"anywhere"}})})}
}
export function candidate(kids=[leaf("a"),leaf("b")],o={}) {
  const kind=o.kind??"Linear"
  const primitive=kind==="Linear"?{kind,axis:o.axis??"inline",alignment:"start"}
    :kind==="UniformGrid"?{kind,columns:2,rowSizing:o.rows??"hug-rows"}
      :kind==="Overlay"?{kind,layerOrder:kids.map(n=>n.nodeId)}:{kind}
  const root={nodeId:"root",primitive:f(primitive),children:kids.map(n=>n.nodeId),
    size:{inline:f(o.inline??fixed(100)),block:f(o.block??fixed(40))},
    overflow:{inline:f(o.overflowInline??"visible"),block:f(o.overflowBlock??"visible")}}
  if(kind!=="Overlay")root.padding=f({inline:0,block:0})
  if(["Linear","UniformGrid"].includes(kind))root.gap=f(o.gap??0)
  return {candidateId:o.id??"candidate-a",nodes:[root,...kids],constraints:o.constraints??[],
    ...(o.responsive?{responsive:o.responsive}:{})}
}
export const FAMILIES=["size-policy","size-bounds","ordered","gap","alignment","anchor","layer-order","track-equality","cell-assignment","grid-row-sizing","containment","overflow","scroll-viewport","content-extent","responsive-selection","aspect-ratio","overlap"]
export const CAPS=Object.fromEntries(FAMILIES.map(k=>[k,["containment","overflow","scroll-viewport","content-extent"].includes(k)?3:0.5]))
export function capabilityInput(representative,target,mode="supported",budget={}) {
  const all=deriveLayoutObligations({candidates:[representative]},representative.candidateId)
  const kindById=new Map(representative.nodes.map(n=>[n.nodeId,n.primitive.value.kind]))
  const rootKind=representative.nodes[0].primitive.value.kind
  const kinds=[...new Set(kindById.values())]
  const entries=kinds.map(kind=>{
    const obligations=[...new Set(all.filter(o=>(kindById.get(o.nodeId)??rootKind)===kind).map(o=>o.kind))]
    const base={target,adapterVersion:"restricted-layout-v1",primitive:kind,parameterSet:["certified-phase1"],
      environmentCondition:"bounded-synthetic",status:mode==="unsupported"?"unsupported":"supported",
      loweringRule:"restricted-layout-v1",obligations}
    if(["degraded","incomplete-degraded"].includes(mode)&&kind==="Linear"){
      base.status="degraded";base.loweringRule="restricted-layout-no-gap-v1"
      if(mode==="degraded"){base.degradedObligations=obligations.filter(k=>k!=="gap");base.losses=[{id:"gap",field:"gap",amount:representative.nodes.find(n=>n.primitive.value.kind==="Linear").gap.value}]}
    }
    return base
  })
  return {target,contract:{version:"uiir.layout-capability.v1",entries},lossBudget:budget,
    evaluations:entries.map(e=>({adapterVersion:e.adapterVersion,primitive:e.primitive,parameterSet:e.parameterSet,environmentCondition:e.environmentCondition}))}
}
function pack(e,id){return {version:"uiir.layout.measurements.v1",kind:"leaf-measurements",environment:e,
  source:{kind:"fixture",id,inputDigest:hash({e,id})},samples:[]}}
function wrap(id,c,o={}) {
  const e=environment(o.target??"web",o.viewport??320)
  const environments=o.environments??[e]
  const input={view:{environments,candidates:o.candidates??[c]},target:o.target??"web",capability:o.capability??"supported",
    lossBudget:o.budget??{},fault:o.fault??null,omitRuntime:o.omitRuntime??false,
    queries:(o.queries??[]).map(q=>({environmentId:e.id,...q})),
    measurementPacks:o.fixturePacks||!(o.queries?.length)?environments.map(e=>pack(e,id)):null}
  return {schema:"uiir.layout.phase1.case.v1",caseId:id,id,
    expected:{status:o.status??"pass",aggregate:o.status??"pass",stage:o.stage??"runtime"},
    input,inputSha256:hash(input),environment:{...e,scope:"E:"+id},
    measurement:{origin:o.queries?.length?"probe":"fixture"},adapter:{version:"restricted-layout-v1"},
    toleranceProfile:{id:"independent-phase1-calibration-v1",maxToleranceLuByRelation:CAPS},
    traceMapping:c.nodes.map(n=>({nodeId:n.nodeId,parentId:n.parentId??null,
      obligations:deriveLayoutObligations({candidates:[c]},c.candidateId,e).filter(o=>o.nodeId===n.nodeId).map(o=>o.kind)}))}
}
export function buildCases(){
  const result=[],add=(id,c,o={})=>result.push(wrap(id,c,o))
  add("P1",candidate([leaf("text",{kind:"hug"},fixed(20),"Hello"),leaf("b",fraction())]),{queries:[{nodeId:"text",availableInline:{kind:"finite",valueLu:100}}]})
  add("P2",candidate([leaf("a",fraction({minLu:60})),leaf("b",fraction({maxLu:20}))]))
  add("P3a",candidate([leaf("a",fixed(120)),leaf("b",fraction())],{overflowInline:"clip",overflowBlock:"clip"}))
  add("P3b",candidate([leaf("text",{kind:"hug",minLu:120},fixed(20),"Hello"),leaf("b",fraction())],{overflowInline:"clip",overflowBlock:"clip"}),{queries:[{nodeId:"text",availableInline:{kind:"finite",valueLu:100}}]})
  const over=[leaf("a",fixed(70),fixed(30)),leaf("b",fixed(20),fixed(20))]
  over.forEach((n,i)=>{n.anchor={targetId:"root",edge:"inline-start",insets:{inline:i*10,block:0}}})
  add("P4",candidate(over,{kind:"Overlay"}))
  const grid=[leaf("a",{kind:"hug"},{kind:"hug"},"Hello world"),leaf("b",{kind:"hug"},{kind:"hug"},"Short"),leaf("c",{kind:"hug"},{kind:"hug"},"End")]
  add("P5",candidate(grid,{kind:"UniformGrid",inline:fixed(120),block:{kind:"hug"},gap:4}),{queries:grid.map(n=>({nodeId:n.nodeId,availableInline:{kind:"finite",valueLu:58}}))})
  add("P6",candidate([leaf("a"),leaf("b"),leaf("c")],{kind:"UniformGrid",inline:fixed(120),block:fixed(80),gap:4,rows:"equal-rows"}))
  add("P7",candidate([leaf("a")],{responsive:{variants:[{id:"narrow",minInlineLu:0,maxInlineLu:400},{id:"wide",minInlineLu:400,maxInlineLu:800,inclusiveMax:true}]}}),{viewport:400,environments:[environment("web",320),environment("web",400),environment("web",800)]})
  add("P8",candidate([leaf("a",fixed(100),fixed(120))],{kind:"Box",overflowBlock:"scroll",constraints:[{id:"scroll",kind:"scroll-extent",nodeId:"root",axis:"block"}]}))
  const p9=candidate([leaf("a")]);p9.nodes[0].gap={state:"inferred",value:0,evidence:["fixture:gap"]}
  const p9b=structuredClone(p9);p9b.candidateId="candidate-b"
  add("P9",p9,{candidates:[p9,p9b],fixturePacks:true,environments:[environment("web",320),environment("web",480)]})
  add("N1",candidate([leaf("a",{kind:"fill"})],{inline:{kind:"hug"}}),{status:"unsatisfiable",stage:"preflight"})
  add("N2",candidate([leaf("a",fixed(20),{kind:"fill"})],{axis:"block",overflowBlock:"scroll"}),{status:"unsatisfiable",stage:"preflight"})
  const n3=candidate();n3.nodes[0].gap={state:"unknown"}
  add("N3",n3,{status:"underdetermined",stage:"preflight"})
  const n4=candidate();const n4b=structuredClone(n4);n4b.candidateId="candidate-b";n4b.nodes[0].gap=f(10)
  add("N4",n4,{status:"underdetermined",stage:"grounded",candidates:[n4,n4b],fixturePacks:true})
  add("N5a",candidate([leaf("a")],{responsive:{variants:[{id:"a",minInlineLu:0,maxInlineLu:500},{id:"b",minInlineLu:400,maxInlineLu:800}]}}),{status:"unsatisfiable",stage:"preflight",viewport:400})
  add("N5b",candidate([leaf("a")],{responsive:{variants:[{id:"a",minInlineLu:0,maxInlineLu:300},{id:"b",minInlineLu:500,maxInlineLu:800}]}}),{status:"underdetermined",stage:"preflight",viewport:400})
  add("N6",candidate([leaf("a",fraction())]),{status:"fail-closed",stage:"declaration",target:"swiftui",capability:"unsupported"})
  add("N7a",candidate([leaf("a")],{gap:8}),{status:"fail-closed",stage:"declaration",capability:"incomplete-degraded"})
  add("N7b",candidate([leaf("a"),leaf("b")],{gap:8}),{status:"violated",stage:"artifact",capability:"degraded",budget:{gap:8},fault:"gap"})
  add("N7c",candidate([leaf("a")],{gap:8}),{status:"fail-closed",stage:"declaration",capability:"degraded",budget:{gap:7}})
  add("N8",candidate(),{status:"violated",stage:"artifact",fault:"marker"})
  add("N9a",candidate([leaf("a",fraction()),leaf("b",fraction())],{gap:10}),{status:"degraded-verified",capability:"degraded",budget:{gap:10}})
  add("N9b",candidate([leaf("a",fraction()),leaf("b",fraction())]),{status:"violated",fault:"runtime-width"})
  add("N9c",candidate([leaf("a",fraction()),leaf("b",fraction())],{gap:10}),{status:"violated",capability:"degraded",budget:{gap:10},fault:"runtime-width"})
  add("N10a",candidate([leaf("a",{kind:"hug"},fixed(20),"Hello")]),{status:"inconclusive",stage:"grounded",fixturePacks:true})
  add("N10b",candidate(),{status:"inconclusive",omitRuntime:true})
  return result
}
export function buildNative(){
  const result=[]
  for(const target of ["compose","swiftui","flutter"]) for(const kind of ["Linear","Overlay","UniformGrid","Box","degraded"]){
    let c
    if(kind==="Overlay"){const kids=[leaf("a"),leaf("b")];kids.forEach(n=>n.anchor={targetId:"root",edge:"inline-start",insets:{inline:0,block:0}});c=candidate(kids,{kind})}
    else c=candidate(kind==="Box"?[leaf("a")]:[leaf("a"),leaf("b")],{kind:kind==="degraded"?"Linear":kind,rows:"equal-rows",block:fixed(60),gap:kind==="degraded"?8:0})
    const item=wrap(target+"-"+kind.toLowerCase(),c,{target,capability:kind==="degraded"?"degraded":"supported",budget:kind==="degraded"?{gap:8}:{}})
    item.target=target;item.expected={status:kind==="degraded"?"degraded-static-pass; runtime=unavailable":"static-pass; runtime=unavailable",runtime:"unavailable"}
    result.push(item)
  }
  return result
}
