# LLM-UIIR Literature Evidence Table

状态：research scaffold（尚未纳入正式结论）

## 检索范围

优先检索以下主题：

```text
structured generation
constrained decoding
schema-guided generation
LLM self-repair
self-refinement
clarification dialogue
UI code generation
UI intermediate representation
semantic UI evaluation
program synthesis validation
```

优先来源：

```text
OpenAlex
Semantic Scholar
arXiv
ACL Anthology
ACM Digital Library
IEEE Xplore
GitHub open-source implementations
```

元数据只能用于发现候选文献。写入研究结论前，必须读取论文正文、正式出版版本或项目原始文档，并记录版本、访问日期和 provenance。

## Evidence schema

| Field | Required content |
| --- | --- |
| `citation` | authors, title, venue, year, DOI or stable identifier |
| `sourceType` | paper, preprint, official documentation, open-source repository |
| `researchQuestion` | original question studied |
| `model` | model family, size, decoding configuration |
| `dataset` | dataset, split, licensing/provenance |
| `constraintMechanism` | grammar, schema, decoder, tool call, prompt constraint |
| `validationMechanism` | syntax, static, semantic, runtime, human evaluation |
| `repairMechanism` | none, self-refinement, verifier loop, clarification, external repair |
| `evaluationMetrics` | exact metrics and denominators |
| `failureModes` | reported omissions, invalid outputs, false passes |
| `reproducibility` | code, data, environment, unavailable items |
| `uiirRelation` | relation to UI-IR Harness |
| `evidenceStatus` | candidate, verified, excluded |
| `accessedAt` | ISO date |

## Candidate records

| citation | sourceType | researchQuestion | constraintMechanism | validationMechanism | repairMechanism | uiirRelation | evidenceStatus |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  | candidate |

## Exclusion log

| citation | exclusionReason | checkedAt |
| --- | --- | --- |
|  |  |  |
