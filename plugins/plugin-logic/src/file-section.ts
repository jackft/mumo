// How propositions and grounding acts are written in a document file: the
// mm:logic section, with an element of its own for each instead of the
// generic mm:annotation / mm:feature bag.
//
//   <mm:logic>
//     <mm:propositions>
//       <mm:proposition id name label status>
//         <mm:anchor …/> <mm:source><![CDATA[…]]></mm:source>
//         <mm:term><![CDATA[{json}]]></mm:term>
//       </mm:proposition>
//     </mm:propositions>
//     <mm:acts>
//       <mm:act id target participant type replaces said>   (type: introduce |
//         <mm:anchor …/> <mm:evidence ref="…"/>              acknowledge | trouble | reject)
//       </mm:act>
//     </mm:acts>
//   </mm:logic>
//
// This is only a description; the serializer does the writing and reading
// (see AnnotationSection in @mumo/core). It is its own entry
// ('@mumo/plugin-logic/file') so anything that reads documents without the
// app — the desktop collection index — can read the section too.

import { FEATURE_TERM } from '@mumo/core'
import type { AnnotationSection } from '@mumo/core'
import {
  INTERPRETATION_TYPE, GROUNDING_ACT_TYPE,
  FEATURE_SOURCE, FEATURE_NAME, FEATURE_LABEL, FEATURE_EPISTEMIC_STATUS,
  FEATURE_TARGET, FEATURE_PARTICIPANT, FEATURE_ACT, FEATURE_STANCE, FEATURE_EVIDENCE, FEATURE_REPLACES, FEATURE_SAID,
} from './vocabulary.js'

export const logicFileSection: AnnotationSection = {
  name: 'logic',
  elements: [
    {
      type: INTERPRETATION_TYPE, group: 'propositions', tag: 'proposition',
      attributes: { [FEATURE_NAME]: 'name', [FEATURE_LABEL]: 'label', [FEATURE_EPISTEMIC_STATUS]: 'status' },
      text: { [FEATURE_SOURCE]: 'source' },
      json: { [FEATURE_TERM]: 'term' },
    },
    {
      type: GROUNDING_ACT_TYPE, group: 'acts', tag: 'act',
      attributes: {
        [FEATURE_TARGET]: 'target', [FEATURE_PARTICIPANT]: 'participant', [FEATURE_ACT]: 'type',
        [FEATURE_STANCE]: 'stance', [FEATURE_REPLACES]: 'replaces', [FEATURE_SAID]: 'said',
      },
      refs: { [FEATURE_EVIDENCE]: 'evidence' },
    },
  ],
}
