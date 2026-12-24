import { describe, expect, it } from 'vitest'

import { buildRemoteMediaImageUrl, parseRemoteMediaImageUrl } from './remoteMediaUrl'

const previewUrl = 'https://pbs.twimg.com/media/GABCDEF12345?format=jpg&name=small'

describe('remoteMediaUrl', () => {
  it('round-trips an https preview url through a base64url app-image url', () => {
    const imageUrl = buildRemoteMediaImageUrl(previewUrl)

    expect(imageUrl).toMatch(/^app-image:\/\/remote-media\/[A-Za-z0-9_-]+$/)
    expect(parseRemoteMediaImageUrl(imageUrl!)).toBe(previewUrl)
  })

  it('uses base64url without padding', () => {
    const imageUrl = buildRemoteMediaImageUrl('https://pbs.twimg.com/media/abc.png')!

    expect(imageUrl.slice('app-image://remote-media/'.length)).not.toMatch(/[+/=]/)
  })

  it('rejects non-https, credentialed, non-standard-port and over-long targets', () => {
    for (const url of [
      'http://pbs.twimg.com/media/abc.jpg',
      'https://user:pass@pbs.twimg.com/media/abc.jpg',
      'https://pbs.twimg.com:8443/media/abc.jpg',
      `https://pbs.twimg.com/media/${'a'.repeat(2100)}.jpg`,
      '',
      'not a url'
    ]) {
      expect(buildRemoteMediaImageUrl(url)).toBeNull()
    }
  })

  it('parses only the exact remote-media host and rejects other app-image hosts', () => {
    const encoded = buildRemoteMediaImageUrl(previewUrl)!.split('/').pop()!

    for (const url of [
      `app-image://generated-images/${encoded}`,
      `app-image://remote-media/${encoded}/extra`,
      `app-image://remote-media/${encoded}?x=1`,
      'app-image://remote-media/not*base64',
      'app-image://remote-media/',
      'https://remote-media/abc'
    ]) {
      expect(parseRemoteMediaImageUrl(url)).toBeNull()
    }
  })

  it('rejects a payload that decodes to a non-https url', () => {
    const encoded = Buffer.from('http://pbs.twimg.com/media/abc.jpg').toString('base64url')

    expect(parseRemoteMediaImageUrl(`app-image://remote-media/${encoded}`)).toBeNull()
  })

  it('rejects a payload that is not valid base64url text', () => {
    const encoded = Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url')

    expect(parseRemoteMediaImageUrl(`app-image://remote-media/${encoded}`)).toBeNull()
  })
})
