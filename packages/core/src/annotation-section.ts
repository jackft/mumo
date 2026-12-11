// Annotation sections — how a plugin gives its annotations elements of
// their own in a document file.
//
// Any annotation can be saved without one: it is written as a generic
// mm:annotation with its features in a bag of mm:feature elements. A plugin
// whose annotations are worth reading in the file (by a person, or by a
// program that does not know the feature names) describes a section
// instead, and passes it to the serializer:
//
//   <mm:NAME>
//     <mm:GROUP>
//       <mm:TAG id ATTRIBUTE="…">
//         <mm:anchor …/>
//         <mm:TEXT><![CDATA[…]]></mm:TEXT>
//         <mm:JSON><![CDATA[{…}]]></mm:JSON>
//         <mm:REFS ref="…"/> …
//         <mm:feature …/>          whatever the description does not cover
//       </mm:TAG>
//     </mm:GROUP>
//   </mm:NAME>
//
// A section is a description, not code: the serializer writes and reads it,
// and a feature whose value does not have the described type stays an
// mm:feature, so every annotation round-trips, well-formed or not. Names
// are given without the `mm:` prefix.

/** One annotation type's element. Each map is feature name → the name it
 *  is written under. */
export interface AnnotationElement {
  /** The annotation type written this way. */
  type: string
  /** The element that holds all of them, e.g. 'propositions'. */
  group: string
  /** The element for one, e.g. 'proposition'. */
  tag: string
  /** String features written as attributes. */
  attributes?: Readonly<Record<string, string>>
  /** String features written as a child element's text. */
  text?: Readonly<Record<string, string>>
  /** Object features written as JSON in a child element. */
  json?: Readonly<Record<string, string>>
  /** Features listing ids, written as one child element per id. */
  refs?: Readonly<Record<string, string>>
}

export interface AnnotationSection {
  /** The section's element, e.g. 'logic'. */
  name: string
  elements: readonly AnnotationElement[]
}
