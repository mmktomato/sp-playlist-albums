import { describe, expect, it } from 'vitest'
import type {
  SpotifyPlaylistItem,
  SpotifySimplifiedAlbum,
} from '../spotify/types'
import {
  aggregatePlaylist,
  uniqueUris,
  withoutAlbum,
  withoutRemovableItems,
} from './playlistContents'

function album(id: string): SpotifySimplifiedAlbum {
  return {
    id,
    name: `Album ${id}`,
    uri: `spotify:album:${id}`,
    images: [],
    artists: [],
  }
}

function track(
  id: string,
  trackAlbum: SpotifySimplifiedAlbum | null = album('A'),
): SpotifyPlaylistItem {
  return {
    is_local: false,
    item: { type: 'track', id, uri: `spotify:track:${id}`, album: trackAlbum },
  }
}

function episode(id: string): SpotifyPlaylistItem {
  return {
    is_local: false,
    item: { type: 'episode', id, uri: `spotify:episode:${id}` },
  }
}

describe('aggregatePlaylist', () => {
  it('collects track and episode URIs in playlist order', () => {
    const result = aggregatePlaylist([
      track('t1'),
      episode('e1'),
      track('t2', album('B')),
    ])
    expect(result.removableItemUris).toEqual([
      'spotify:track:t1',
      'spotify:episode:e1',
      'spotify:track:t2',
    ])
    expect(result.unremovableCount).toBe(0)
    expect(result.albums.map((a) => a.id)).toEqual(['A', 'B'])
  })

  it('classifies by URI when the type disagrees', () => {
    const result = aggregatePlaylist([
      {
        is_local: false,
        item: { type: 'track', id: 'e1', uri: 'spotify:episode:e1' },
      },
    ])
    expect(result.removableItemUris).toEqual(['spotify:episode:e1'])
    expect(result.unremovableCount).toBe(0)
  })

  it('counts local files as unremovable', () => {
    const result = aggregatePlaylist([
      {
        is_local: true,
        item: { type: 'track', uri: 'spotify:track:abc', album: album('L') },
      },
      {
        is_local: false,
        item: {
          type: 'track',
          is_local: true,
          uri: 'spotify:track:def',
          album: album('M'),
        },
      },
      track('t1'),
    ])
    expect(result.removableItemUris).toEqual(['spotify:track:t1'])
    expect(result.unremovableCount).toBe(2)
  })

  it('counts null content and invalid URIs as unremovable', () => {
    const result = aggregatePlaylist([
      { is_local: false, item: null },
      { is_local: false, item: null, track: null },
      { is_local: false, item: { type: 'track', uri: null } },
      { is_local: false, item: { type: 'track' } },
      { is_local: false, item: { type: 'track', uri: 'spotify:track:a/b' } },
      { is_local: false, item: { type: 'track', uri: 'spotify:local:x:y:z' } },
      track('t1'),
    ])
    expect(result.removableItemUris).toEqual(['spotify:track:t1'])
    expect(result.unremovableCount).toBe(6)
  })

  it('skips null and undefined entries without counting them', () => {
    const result = aggregatePlaylist([null, undefined, track('t1')])
    expect(result.removableItemUris).toEqual(['spotify:track:t1'])
    expect(result.unremovableCount).toBe(0)
  })

  it('falls back to the deprecated track key', () => {
    const result = aggregatePlaylist([
      {
        is_local: false,
        track: { type: 'track', uri: 'spotify:track:t1', album: album('A') },
      },
    ])
    expect(result.removableItemUris).toEqual(['spotify:track:t1'])
  })

  it('keeps every occurrence of a duplicate URI', () => {
    const result = aggregatePlaylist([track('t1'), track('t2'), track('t1')])
    expect(result.removableItemUris).toEqual([
      'spotify:track:t1',
      'spotify:track:t2',
      'spotify:track:t1',
    ])
    expect(uniqueUris(result.removableItemUris)).toEqual([
      'spotify:track:t1',
      'spotify:track:t2',
    ])
  })

  it('collects tracks without an album', () => {
    const result = aggregatePlaylist([track('t1', null), track('t2')])
    expect(result.removableItemUris).toEqual([
      'spotify:track:t1',
      'spotify:track:t2',
    ])
    expect(result.albums.map((a) => a.id)).toEqual(['A'])
  })
})

describe('withoutAlbum', () => {
  it('removes the album and its URIs, and is idempotent', () => {
    const contents = aggregatePlaylist([
      track('a1'),
      track('b1', album('B')),
      track('a2'),
      episode('e1'),
      track('a1'),
      { is_local: false, item: null },
    ])
    const target = contents.albums[0]
    const once = withoutAlbum(contents, target)
    expect(once).toEqual({
      albums: [contents.albums[1]],
      removableItemUris: ['spotify:track:b1', 'spotify:episode:e1'],
      unremovableCount: 1,
    })
    expect(withoutAlbum(once, target)).toEqual(once)
  })
})

describe('withoutRemovableItems', () => {
  it('clears albums and URIs but keeps the unremovable count', () => {
    const contents = aggregatePlaylist([
      track('t1'),
      episode('e1'),
      { is_local: true, item: { type: 'track', uri: 'spotify:local:x' } },
      { is_local: false, item: null },
    ])
    expect(withoutRemovableItems(contents)).toEqual({
      albums: [],
      removableItemUris: [],
      unremovableCount: 2,
    })
  })
})

describe('uniqueUris', () => {
  it('dedupes while keeping first-appearance order', () => {
    expect(uniqueUris(['c', 'a', 'c', 'b', 'a'])).toEqual(['c', 'a', 'b'])
  })
})
