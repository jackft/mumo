// Reading an image file as a picture for a vocabulary entry. Pictures
// travel inside the document as data URLs, so they are kept small.

/** Images above this size are refused. */
export const MAX_SYMBOL_BYTES = 300_000
/** Image kinds a browser draws without help. */
export const SYMBOL_EXTENSIONS = ['svg', 'png', 'jpg', 'jpeg', 'gif', 'webp']

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => { resolve(typeof reader.result === 'string' ? reader.result : '') }
    reader.onerror = () => { reject(reader.error ?? new Error('could not read file')) }
    reader.readAsDataURL(file)
  })
}

/** The picture in a file, with the file's name (less its extension) as the
 *  value it would stand for; or why it cannot be used. */
export async function readSymbolFile(file: File): Promise<{ name: string; dataUrl: string } | { refused: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!SYMBOL_EXTENSIONS.includes(ext)) return { refused: `${file.name}: not an image this can show` }
  if (file.size > MAX_SYMBOL_BYTES) return { refused: `${file.name}: larger than ${Math.round(MAX_SYMBOL_BYTES / 1000)} KB` }
  try {
    let dataUrl = await readAsDataUrl(file)
    // Browsers do not always know .svg by its type.
    if (ext === 'svg' && !dataUrl.startsWith('data:image/svg+xml')) dataUrl = dataUrl.replace(/^data:[^;,]*/, 'data:image/svg+xml')
    if (!dataUrl.startsWith('data:image/')) return { refused: `${file.name}: not an image` }
    return { name: file.name.replace(/\.[^.]+$/, ''), dataUrl }
  } catch {
    return { refused: `${file.name}: could not be read` }
  }
}
