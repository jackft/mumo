// The app's feature controllers, for the components that render them.
//
// App.svelte creates every controller and puts them here; a component reads
// the ones it shows with getControllers(). Controllers themselves never use
// this — what a controller needs from another is passed to it explicitly,
// so that the dependencies between features stay visible in one place.

import { createContext } from 'svelte'
import type { createVideoTracks } from './media/videoTracks.svelte.js'
import type { createVideoBoxes } from './media/videoBoxes.svelte.js'
import type { createPluginSurfaces } from './plugins/pluginSurfaces.svelte.js'
import type { createTheme } from './shell/theme.svelte.js'
import type { createUnsavedWork } from './document/unsavedWork.svelte.js'
import type { createCollaboration } from './collab/collaboration.svelte.js'
import type { createPatternTools } from './annotation/patternTools.svelte.js'
import type { createAudioAnalysis } from './media/audioAnalysis.svelte.js'
import type { createEntityTools } from './annotation/entityTools.svelte.js'
import type { createArtifacts } from './artifacts/artifacts.svelte.js'
import type { createSuggestionSync } from './transcript/suggestionSync.svelte.js'
import type { createInterchange } from './document/interchange.svelte.js'
import type { createMediaSession } from './media/mediaSession.svelte.js'
import type { createTransport } from './media/transport.svelte.js'
import type { createTierEditing } from './timeline/tierEditing.svelte.js'
import type { createTimelineEditing } from './timeline/timelineEditing.svelte.js'
import type { createBarMenu } from './timeline/barMenu.svelte.js'
import type { createDocumentFile } from './document/documentFile.svelte.js'
import type { createUserPlugins } from './plugins/userPlugins.svelte.js'
import type { createImageTools } from './media/imageTools.svelte.js'
import type { createWarnings } from './shell/warnings.svelte.js'
import type { createTimelineData } from './timeline/timelineData.svelte.js'
import type { createDocumentSync } from './document/documentSync.svelte.js'
import type { createDerivedState } from './derivedState.svelte.js'
import type { createAnnotationActions } from './annotation/annotationActions.svelte.js'
import type { FileController } from './document/fileController.js'
import type { createTranscriptLinks } from './transcript/transcriptLinks.svelte.js'

export interface Controllers {
  readonly videoTracks: ReturnType<typeof createVideoTracks>
  readonly videoBoxes: ReturnType<typeof createVideoBoxes>
  readonly plugins: ReturnType<typeof createPluginSurfaces>
  readonly appTheme: ReturnType<typeof createTheme>
  readonly unsaved: ReturnType<typeof createUnsavedWork>
  readonly collaboration: ReturnType<typeof createCollaboration>
  readonly patternTools: ReturnType<typeof createPatternTools>
  readonly audio: ReturnType<typeof createAudioAnalysis>
  readonly entityTools: ReturnType<typeof createEntityTools>
  readonly artifactTools: ReturnType<typeof createArtifacts>
  readonly suggestionSync: ReturnType<typeof createSuggestionSync>
  readonly interchange: ReturnType<typeof createInterchange>
  readonly media: ReturnType<typeof createMediaSession>
  readonly transport: ReturnType<typeof createTransport>
  readonly tierEditing: ReturnType<typeof createTierEditing>
  readonly timelineEditing: ReturnType<typeof createTimelineEditing>
  readonly barMenu: ReturnType<typeof createBarMenu>
  readonly docFile: ReturnType<typeof createDocumentFile>
  readonly userPlugins: ReturnType<typeof createUserPlugins>
  readonly images: ReturnType<typeof createImageTools>
  readonly warnings: ReturnType<typeof createWarnings>
  readonly timelineData: ReturnType<typeof createTimelineData>
  readonly docSync: ReturnType<typeof createDocumentSync>
  readonly derivedState: ReturnType<typeof createDerivedState>
  readonly annotationActions: ReturnType<typeof createAnnotationActions>
  readonly transcriptLinks: ReturnType<typeof createTranscriptLinks>
  /** Opening, importing and exporting files; knows the open file's name. */
  readonly filecontroller: FileController
}

export const [getControllers, setControllers] = createContext<Controllers>()
