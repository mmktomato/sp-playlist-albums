import type {
  SpotifyPlaylistItem,
  SpotifyPlaylistItemContent,
} from '../spotify/types'
import { aggregateAlbums } from './albums'
import type { Album, PlaylistContents } from './types'

const REMOVABLE_URI_PATTERN = /^spotify:(track|episode):[A-Za-z0-9]+$/

function isLocalContent(content: SpotifyPlaylistItemContent): boolean {
  return 'is_local' in content && content.is_local === true
}

export function aggregatePlaylist(
  entries: readonly (SpotifyPlaylistItem | null | undefined)[],
): PlaylistContents {
  const removableItemUris: string[] = []
  let unremovableCount = 0
  for (const entry of entries) {
    if (!entry) continue
    const content = entry.item ?? entry.track
    const uri = content?.uri
    if (
      !entry.is_local &&
      content &&
      !isLocalContent(content) &&
      typeof uri === 'string' &&
      REMOVABLE_URI_PATTERN.test(uri)
    ) {
      removableItemUris.push(uri)
    } else {
      unremovableCount += 1
    }
  }
  return {
    albums: aggregateAlbums(entries),
    removableItemUris,
    unremovableCount,
  }
}

export function withoutAlbum(
  contents: PlaylistContents,
  album: Album,
): PlaylistContents {
  const removed = new Set(album.trackUris)
  return {
    albums: contents.albums.filter((a) => a.id !== album.id),
    removableItemUris: contents.removableItemUris.filter(
      (uri) => !removed.has(uri),
    ),
    unremovableCount: contents.unremovableCount,
  }
}

export function withoutRemovableItems(
  contents: PlaylistContents,
): PlaylistContents {
  return {
    albums: [],
    removableItemUris: [],
    unremovableCount: contents.unremovableCount,
  }
}

export function uniqueUris(uris: readonly string[]): string[] {
  return [...new Set(uris)]
}
