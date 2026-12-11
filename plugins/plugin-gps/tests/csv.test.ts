import { describe, it, expect } from 'vitest'
import { parseGpsCsv } from '../src/csv.js'

describe('parseGpsCsv', () => {
  it('reads a GoPro Telemetry Extractor export: times from the recording start, clock kept', () => {
    const csv = parseGpsCsv([
      '"cts","date","GPS (Lat.) [deg]","GPS (Long.) [deg]","GPS (Alt.) [m]","GPS (2D speed) [m/s]","fix","precision"',
      '2000,2024-05-01T10:00:02.000Z,-1.2345,36.8001,1700,1.2,3,150',
      '3000,2024-05-01T10:00:03.000Z,-1.2346,36.8002,1701,1.2,3,150',
    ].join('\n'))
    expect(csv.timeBase).toBe('recording')
    expect(csv.fixes.map(f => [f.t, f.lat, f.lon])).toEqual([[2, -1.2345, 36.8001], [3, -1.2346, 36.8002]])
    expect(new Date(csv.startUtcMs!).toISOString()).toBe('2024-05-01T10:00:00.000Z')
  })

  it('reads a file with clock times only: timed from its first row', () => {
    const csv = parseGpsCsv([
      'timestamp;location-lat;location-long',
      '2024-05-01 10:00:05;-1.5;36.5',
      '2024-05-01 10:00:00;-1.4;36.4',
      '2024-05-01 10:00:10;-1.6;36.6',
    ].join('\r\n'))
    expect(csv.timeBase).toBe('first-row')
    expect(csv.fixes.map(f => [f.t, f.lat])).toEqual([[0, -1.4], [5, -1.5], [10, -1.6]])
    expect(new Date(csv.startUtcMs!).toISOString()).toBe('2024-05-01T10:00:00.000Z')
  })

  it('reads seconds from the start, epoch times, and tabs', () => {
    expect(parseGpsCsv('time\tlat\tlon\n0.5\t1\t2\n1.5\t1.1\t2.1').fixes.map(f => f.t)).toEqual([0.5, 1.5])
    const epoch = parseGpsCsv('Latitude,Longitude,time\n1,2,1714557600\n1.1,2.1,1714557602')
    expect(epoch.timeBase).toBe('first-row')
    expect(epoch.fixes.map(f => f.t)).toEqual([0, 2])
    expect(new Date(epoch.startUtcMs!).toISOString()).toBe('2024-05-01T10:00:00.000Z')
  })

  it('leaves out rows without a usable position or time, and counts them', () => {
    const csv = parseGpsCsv('cts,lat,lng\n0,1,2\n1000,,\n2000,0,0\n,1,2\n3000,91,2\n4000,1.5,2.5')
    expect(csv.fixes.map(f => f.t)).toEqual([0, 4])
    expect(csv.skipped).toBe(4)
  })

  it('says what is missing', () => {
    expect(() => parseGpsCsv('time,x,y\n0,1,2')).toThrow(/latitude and longitude/)
    expect(() => parseGpsCsv('lat,lon\n1,2')).toThrow(/time column/)
    expect(() => parseGpsCsv('cts,lat,lon\n')).toThrow(/no rows/)
  })
})
