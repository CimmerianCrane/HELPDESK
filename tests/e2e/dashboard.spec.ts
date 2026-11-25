import { expect, test } from './fixtures'
import { DEMO_PASSWORD as PASSWORD, signIn } from './helpers'

const DISPATCHER = 'dispatch@cimmeriancrane.example'

/**
 * The office day board: header, filter chips, site cards and the rail. The exception strip and the
 * next-30-days panel were removed, and `All` must be the chip selected on arrival.
 */

test('the day board opens on All, with the long date and no exception strip', async ({ page }) => {
  await signIn(page, DISPATCHER, PASSWORD)
  await expect(page).toHaveURL(/\/dashboard/)

  await expect(page.getByRole('heading', { level: 1, name: /Today’s jobs/ })).toBeVisible()
  await expect(
    page.getByText(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{1,2} [A-Z][a-z]+ \d{4}$/),
  ).toBeVisible()

  await expect(page.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /^Travelling/ })).toHaveAttribute(
    'aria-pressed',
    'false',
  )

  // Removed from the page entirely.
  await expect(page.getByText('Open P1s')).toHaveCount(0)
  await expect(page.getByText('The next 30 days')).toHaveCount(0)
})
