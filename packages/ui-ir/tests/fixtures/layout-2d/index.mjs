import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import { IDS } from "./cases.mjs"
const root=dirname(fileURLToPath(import.meta.url))
export const PRIMARY_CASE_IDS=Object.freeze([...IDS])
export function loadLayoutCases(){return PRIMARY_CASE_IDS.map(id=>JSON.parse(readFileSync(join(root,id+".json"),"utf8")))}
export function loadNativeSupplement(){return JSON.parse(readFileSync(join(root,"native-supplement.json"),"utf8"))}
