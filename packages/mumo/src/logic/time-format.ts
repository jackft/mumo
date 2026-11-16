/** Fixed-width media timecode used by the notebook and computation graph. */
export function formatLogicTime(seconds: number): string {
  const milliseconds = Math.round(Math.abs(seconds) * 1000)
  const hours = Math.floor(milliseconds / 3_600_000)
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000)
  const wholeSeconds = Math.floor((milliseconds % 60_000) / 1000)
  const fraction = milliseconds % 1000
  const pad = (value: number, width: number): string => value.toString().padStart(width, '0')
  const sign = seconds < 0 ? '-' : ''
  return `${sign}${pad(hours, 2)}:${pad(minutes, 2)}:${pad(wholeSeconds, 2)}.${pad(fraction, 3)}`
}
