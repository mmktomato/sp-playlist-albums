import type { Album } from './types'

export function uniqueAlbumArtistIds(albums: readonly Album[]): string[] {
  return [
    ...new Set(
      albums.flatMap((album) => album.artists.map((artist) => artist.id)),
    ),
  ]
}

export function filterByFollowedAlbumArtists(
  albums: readonly Album[],
  followedIds: ReadonlySet<string>,
): Album[] {
  return albums.filter((album) =>
    album.artists.some((artist) => followedIds.has(artist.id)),
  )
}
