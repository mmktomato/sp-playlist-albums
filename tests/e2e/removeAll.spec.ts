import type { Page } from '@playwright/test'
import type { SpotifyPlaylistItem } from '../../src/spotify/types.ts'
import {
  ME,
  OTHER_ARTIST,
  PLAYLISTS,
  addPlaylist,
  album,
  episodeItemEntry,
  localEntry,
  trackEntry,
} from './support/data.ts'
import { FAILED_RESOURCE, expect, test } from './support/fixtures.ts'
import { spotifyError, type SpotifyMock } from './support/spotifyMock.ts'

const BULK = { id: 'pl-bulk', name: 'Bulk List', owner: ME }
const BULK_ALBUMS = 12
const TRACKS_PER_ALBUM = 10
const BULK_DUPLICATES = 10
const BULK_EPISODE = 'bulkepisode'
const BULK_REMOVABLE = BULK_ALBUMS * TRACKS_PER_ALBUM + BULK_DUPLICATES + 1
const EMPTY_TITLE = 'This playlist has no albums to show'

function itemsPath(playlistId: string) {
  return `/v1/playlists/${playlistId}/items`
}

function moreButton(page: Page) {
  return page.getByRole('button', { name: 'More', exact: true })
}

function menuDialog(page: Page, playlistName: string) {
  return page.getByRole('dialog', { name: playlistName, exact: true })
}

function confirmDialog(page: Page, playlistName: string) {
  return page.getByRole('dialog', {
    name: `Remove all items from “${playlistName}”?`,
  })
}

function banner(page: Page, role: 'status' | 'alert') {
  return page
    .getByRole(role)
    .filter({ has: page.getByRole('button', { name: 'Dismiss' }) })
}

async function openConfirm(page: Page, playlistName: string) {
  await moreButton(page).click()
  await menuDialog(page, playlistName)
    .getByRole('button', { name: 'Remove all items' })
    .click()
  return confirmDialog(page, playlistName)
}

function deletedUris(spotify: SpotifyMock, playlistId: string): string[][] {
  return spotify
    .records('DELETE', itemsPath(playlistId))
    .map((record) =>
      (record.body as { items: { uri: string }[] }).items.map(
        (item) => item.uri,
      ),
    )
}

function getsAfterLastDelete(spotify: SpotifyMock, playlistId: string) {
  const path = itemsPath(playlistId)
  const lastDelete = spotify.apiRequests.findLastIndex(
    (record) => record.method === 'DELETE' && record.url.pathname === path,
  )
  return spotify.apiRequests
    .slice(lastDelete + 1)
    .filter((record) => record.method === 'GET' && record.url.pathname === path)
}

function remainingUris(spotify: SpotifyMock, playlistId: string) {
  return (spotify.data.playlistItems.get(playlistId) ?? []).map(
    (entry) => (entry.item ?? entry.track)?.uri,
  )
}

function addBulkPlaylist(spotify: SpotifyMock): string[] {
  const albums = Array.from({ length: BULK_ALBUMS }, (_, i) =>
    album(
      `bulk-${i}`,
      `Bulk Album ${String(i + 1).padStart(2, '0')}`,
      [OTHER_ARTIST],
      { image: false },
    ),
  )
  const entries: SpotifyPlaylistItem[] = []
  const uris: string[] = []
  for (let i = 0; i < BULK_ALBUMS * TRACKS_PER_ALBUM; i++) {
    entries.push(
      trackEntry(`bulk${i}`, albums[Math.floor(i / TRACKS_PER_ALBUM)]),
    )
    uris.push(`spotify:track:bulk${i}`)
    if (i === 50) {
      entries.push(localEntry(), episodeItemEntry(BULK_EPISODE))
      uris.push(`spotify:episode:${BULK_EPISODE}`)
    }
  }
  for (let i = 0; i < BULK_DUPLICATES; i++) {
    entries.push(trackEntry(`bulk${i}`, albums[0]))
  }
  addPlaylist(spotify.data, BULK, entries)
  return uris
}

test('removes every item in chunks and reloads the playlist once', async ({
  page,
  spotify,
}) => {
  const expectedUris = addBulkPlaylist(spotify)
  let releaseSecond = () => {}
  const secondGate = new Promise<void>((resolve) => {
    releaseSecond = resolve
  })
  let deleteCalls = 0
  spotify.intercept(
    (url) => url.pathname === itemsPath(BULK.id),
    async (url, record) => {
      deleteCalls += 1
      if (deleteCalls === 2) await secondGate
      return spotify.defaultDeleteResponse(url, record.body)
    },
    'DELETE',
  )

  await page.goto(`./?playlist=${BULK.id}`)
  await expect(
    page.getByText(`${BULK_ALBUMS} / ${BULK_ALBUMS} albums`),
  ).toBeVisible()
  await expect(moreButton(page)).toHaveAttribute('aria-haspopup', 'dialog')

  const confirm = await openConfirm(page, BULK.name)
  await expect(confirm).toContainText(
    `${BULK_REMOVABLE} items will be removed from this playlist.`,
  )
  await expect(confirm).toContainText(
    "1 item can't be removed by this app and will stay.",
  )
  await expect(confirm).toContainText("This can't be undone.")
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
  expect(spotify.records('DELETE')).toHaveLength(0)

  await confirm.getByRole('button', { name: 'Remove all', exact: true }).click()

  await expect(confirm.getByRole('button', { name: /^Removing…/ })).toHaveText(
    'Removing… 82%',
  )
  await expect.poll(() => spotify.records('DELETE').length).toBe(2)
  releaseSecond()

  const status = banner(page, 'status')
  await expect(status).toHaveText(
    `Removed ${BULK_REMOVABLE} items from “${BULK.name}”`,
  )
  await expect(page.getByTestId('sheet-backdrop')).toHaveCount(0)
  await expect(page.getByText(EMPTY_TITLE)).toBeVisible()
  await expect(page.getByRole('main')).toBeFocused()

  const bodies = deletedUris(spotify, BULK.id)
  expect(bodies.map((uris) => uris.length)).toEqual([100, 21])
  const sent = bodies.flat()
  expect(new Set(sent).size).toBe(sent.length)
  expect(sent).toEqual(expectedUris)
  expect(sent.filter((uri) => uri.startsWith('spotify:local:'))).toEqual([])

  await expect.poll(() => getsAfterLastDelete(spotify, BULK.id).length).toBe(1)
  await expect(page.getByText(EMPTY_TITLE)).toBeVisible()
  await expect(
    page.getByText("1 item can't be shown or removed by this app"),
  ).toBeVisible()
  expect(remainingUris(spotify, BULK.id)).toEqual([
    'spotify:local:artist:album:track:180',
  ])
  expect(spotify.requestsTo('/v1/me/playlists')).toHaveLength(1)
  expect(getsAfterLastDelete(spotify, BULK.id)).toHaveLength(1)
})

test('tells which items stay and explains them after the removal', async ({
  page,
  spotify,
}) => {
  await page.goto(`./?playlist=${PLAYLISTS.mine.id}`)
  await expect(page.getByText('3 / 3 albums')).toBeVisible()

  const confirm = await openConfirm(page, PLAYLISTS.mine.name)
  await expect(confirm).toContainText(
    '4 items will be removed from this playlist.',
  )
  await expect(confirm).toContainText(
    "2 items can't be removed by this app and will stay.",
  )
  await expect(confirm).not.toContainText('Following only')
  await expect(confirm).not.toContainText('other people')

  await confirm.getByRole('button', { name: 'Remove all', exact: true }).click()

  await expect(banner(page, 'status')).toHaveText(
    `Removed 4 items from “${PLAYLISTS.mine.name}”`,
  )
  await expect(page.getByText(EMPTY_TITLE)).toBeVisible()
  await expect(
    page.getByText("2 items can't be shown or removed by this app"),
  ).toBeVisible()

  expect(deletedUris(spotify, PLAYLISTS.mine.id)).toEqual([
    [
      'spotify:track:t1',
      'spotify:track:t2',
      'spotify:track:t3',
      'spotify:track:t4',
    ],
  ])
  expect(remainingUris(spotify, PLAYLISTS.mine.id)).toEqual([
    'spotify:local:artist:album:track:180',
    'spotify:episode:episode-1',
  ])
  await expect
    .poll(() => getsAfterLastDelete(spotify, PLAYLISTS.mine.id).length)
    .toBe(1)

  const more = moreButton(page)
  await expect(more).toBeEnabled()
  await more.click()
  const removeAll = menuDialog(page, PLAYLISTS.mine.name).getByRole('button', {
    name: 'Remove all items',
  })
  await expect(removeAll).toBeDisabled()
  await expect(removeAll).toHaveAccessibleDescription(
    'Nothing this app can remove',
  )
  expect(spotify.records('DELETE')).toHaveLength(1)
})

test.describe('removal errors', () => {
  test.beforeEach(({ consoleErrors }) => {
    consoleErrors.allow(FAILED_RESOURCE)
  })

  test('a failed second chunk reloads, and running again sends only the rest', async ({
    page,
    spotify,
  }) => {
    addBulkPlaylist(spotify)
    let deleteCalls = 0
    spotify.intercept(
      (url) => url.pathname === itemsPath(BULK.id),
      (url, record) => {
        deleteCalls += 1
        return deleteCalls === 2
          ? spotifyError(500, 'Server error')
          : spotify.defaultDeleteResponse(url, record.body)
      },
      'DELETE',
    )

    await page.goto(`./?playlist=${BULK.id}`)
    await expect(
      page.getByText(`${BULK_ALBUMS} / ${BULK_ALBUMS} albums`),
    ).toBeVisible()

    const confirm = await openConfirm(page, BULK.name)
    await confirm
      .getByRole('button', { name: 'Remove all', exact: true })
      .click()

    await expect(banner(page, 'alert')).toHaveText(
      "Only some items were removed (Couldn't load data from Spotify)",
    )
    await expect
      .poll(() => getsAfterLastDelete(spotify, BULK.id).length)
      .toBe(1)
    await expect(page.getByText('3 / 3 albums')).toBeVisible()

    const [first, failed] = deletedUris(spotify, BULK.id)
    expect(first).toHaveLength(100)
    expect(failed).toHaveLength(21)

    await expect(moreButton(page)).toBeEnabled()
    const retry = await openConfirm(page, BULK.name)
    await expect(retry).toContainText(
      '21 items will be removed from this playlist.',
    )
    await expect(retry).toContainText(
      "1 item can't be removed by this app and will stay.",
    )
    await retry.getByRole('button', { name: 'Remove all', exact: true }).click()

    await expect(banner(page, 'status')).toHaveText(
      `Removed 21 items from “${BULK.name}”`,
    )
    await expect(page.getByText(EMPTY_TITLE)).toBeVisible()

    const bodies = deletedUris(spotify, BULK.id)
    expect(bodies).toHaveLength(3)
    expect(bodies[2]).toEqual(failed)
    expect(bodies[2].filter((uri) => first.includes(uri))).toEqual([])
    await expect
      .poll(() => getsAfterLastDelete(spotify, BULK.id).length)
      .toBe(1)
    expect(remainingUris(spotify, BULK.id)).toEqual([
      'spotify:local:artist:album:track:180',
    ])
  })

  test('403 on the first chunk stops without reloading', async ({
    page,
    spotify,
  }) => {
    addBulkPlaylist(spotify)
    spotify.respond(
      itemsPath(BULK.id),
      spotifyError(403, 'Forbidden'),
      'DELETE',
    )

    await page.goto(`./?playlist=${BULK.id}`)
    await expect(
      page.getByText(`${BULK_ALBUMS} / ${BULK_ALBUMS} albums`),
    ).toBeVisible()
    const getsBefore = spotify.playlistItemsRequests(BULK.id).length
    const before = remainingUris(spotify, BULK.id)

    const confirm = await openConfirm(page, BULK.name)
    await confirm
      .getByRole('button', { name: 'Remove all', exact: true })
      .click()

    await expect(banner(page, 'alert')).toHaveText(
      "You can't edit this playlist",
    )
    await expect(page.getByTestId('sheet-backdrop')).toHaveCount(0)
    await expect(
      page.getByText(`${BULK_ALBUMS} / ${BULK_ALBUMS} albums`),
    ).toBeVisible()
    expect(spotify.records('DELETE')).toHaveLength(1)
    expect(spotify.playlistItemsRequests(BULK.id)).toHaveLength(getsBefore)
    expect(remainingUris(spotify, BULK.id)).toEqual(before)
  })
})

test.describe('token without the modify scopes', () => {
  test.use({ auth: 'valid-legacy' })

  test('asks to log in again instead of confirming', async ({
    page,
    spotify,
  }) => {
    await page.goto(`./?playlist=${PLAYLISTS.mine.id}`)
    await expect(page.getByText('3 / 3 albums')).toBeVisible()

    await moreButton(page).click()
    await menuDialog(page, PLAYLISTS.mine.name)
      .getByRole('button', { name: 'Remove all items' })
      .click()

    const permission = page.getByRole('dialog', {
      name: 'Editing playlists needs extra permission',
    })
    await expect(
      permission.getByRole('button', { name: 'Log in again' }),
    ).toBeFocused()
    await expect(confirmDialog(page, PLAYLISTS.mine.name)).toHaveCount(0)

    await permission.getByRole('button', { name: 'Cancel' }).click()
    await expect(permission).toBeHidden()
    expect(spotify.records('DELETE')).toHaveLength(0)
  })
})

test('playlists the user cannot edit have no More button', async ({ page }) => {
  await page.goto(`./?playlist=${PLAYLISTS.friend.id}`)
  await expect(
    page.getByText('Unavailable due to Spotify restrictions'),
  ).toBeVisible()
  await expect(moreButton(page)).toHaveCount(0)
})

test('collaborative playlists owned by others warn about their items', async ({
  page,
  spotify,
}) => {
  await page.goto(`./?playlist=${PLAYLISTS.shared.id}`)
  await expect(page.getByText('1 / 1 albums')).toBeVisible()

  const confirm = await openConfirm(page, PLAYLISTS.shared.name)
  await expect(confirm).toContainText(
    'Items added by other people will be removed too.',
  )
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toBeHidden()
  expect(spotify.records('DELETE')).toHaveLength(0)
})

test.describe('narrow screen', () => {
  test.use({ viewport: { width: 320, height: 640 } })

  test('the header fits at 320px with Following only on', async ({ page }) => {
    await page.goto(`./?playlist=${PLAYLISTS.mine.id}`)
    await expect(page.getByText('3 / 3 albums')).toBeVisible()

    const toggle = page.getByRole('button', { name: 'Following only' })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(toggle).toHaveAttribute('aria-busy', 'false')
    await expect(page.getByText('1 / 3 albums')).toBeVisible()
    expect(
      await toggle.evaluate((el) => (el as HTMLElement).innerText.trim()),
    ).toBe('Following')

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    )
    expect(scrollWidth).toBeLessThanOrEqual(320)

    const more = moreButton(page)
    await expect(more).toBeVisible()
    const box = await more.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x + box!.width).toBeLessThanOrEqual(320)

    const count = page.getByRole('banner').getByText('1 / 3 albums')
    const { scroll, client } = await count.evaluate((el) => ({
      scroll: el.scrollWidth,
      client: el.clientWidth,
    }))
    expect(scroll).toBeLessThanOrEqual(client)

    const confirm = await openConfirm(page, PLAYLISTS.mine.name)
    await expect(confirm).toContainText(
      'This includes albums hidden by Following only.',
    )
  })
})
