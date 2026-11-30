import { expect, test } from '@playwright/test'
import { message, user } from './omnimail-fixtures'

test('mailbox rows copy addresses without changing the current scope', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  let empty = false
  await page.addInitScript(() => {
    localStorage.setItem('omnimail.deployment-guide.v1', 'seen')
    localStorage.setItem('omnimail-locale', 'zh-CN')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          localStorage.setItem('omnimail-test-copied', value)
        },
      },
    })
  })
  await page.route('**://*/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    const responses: Record<string, unknown> = {
      '/api/config': {
        appName: 'OmniMail', setupComplete: true, replyEnabled: false,
        registrationEnabled: false, registrationAvailable: false,
        registrationMethod: 'password', linuxDoLoginEnabled: false,
        registrationDomainPolicy: { mode: 'blocklist', domains: [] },
        registrationProtectionReady: false, turnstileSiteKey: '',
        mailRefreshInterval: 30, remoteImagesEnabled: false,
        unassignedMailEnabled: false, superAdminEmail: user.email,
        setupRequirements: {
          databaseReady: true, storageReady: true, queueReady: true,
          superAdminReady: true, setupTokenReady: false,
        },
      },
      '/api/session': { user },
      '/api/mailboxes': {
        mailboxes: empty ? [] : [{
          address: 'inbox@example.com', domain: 'example.com',
          isPrimary: true, isActive: true,
        }, ...Array.from({ length: 9 }, (_, index) => ({
          address: `omni-${index + 1}@example.com`, domain: 'example.com',
          isPrimary: false, isActive: true,
        }))],
      },
      '/api/domains': {
        domains: [{
          name: 'example.com', isActive: true, mailboxCount: 10,
          createdAt: 1, updatedAt: 1,
        }],
      },
      '/api/mailbox-transfers': { userId: '00000000-0000-4000-8000-000000000001', transfers: [] },
      '/api/messages': {
        unchanged: false, version: 1, messages: [message],
        counts: { unread: 0, starred: 0, sent: 0, trash: 0 },
        page: { hasMore: false, nextCursor: null, limit: 30 },
      },
    }
    const body = responses[path]
    return route.fulfill({
      status: body ? 200 : 404,
      contentType: 'application/json',
      body: JSON.stringify(body || { error: 'Not found' }),
    })
  })
  await page.goto('/')
  const trigger = page.getByRole('button', { name: /^当前邮箱/ })
  await trigger.click()
  const panel = page.locator('.mailbox-switcher__panel')
  const backdrop = page.locator('.switcher-backdrop')
  const list = page.locator('.mailbox-scope-list')
  await expect(backdrop).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(backdrop).toHaveCSS('backdrop-filter', 'none')
  await expect(trigger).toHaveCSS('z-index', 'auto')
  await expect(panel).toHaveCSS('transform', 'none')
  for (const width of [360, 393, 430]) {
    await page.setViewportSize({ width, height: 800 })
    const panelGeometry = await panel.evaluate((element) => {
      const panel = element.getBoundingClientRect()
      const header = element.querySelector('.switcher-header')?.getBoundingClientRect()
      return {
        panelTop: panel.top,
        panelBottom: panel.bottom,
        headerTop: header?.top || 0,
        headerBottom: header?.bottom || 0,
        viewportHeight: window.innerHeight,
      }
    })
    expect(panelGeometry.panelTop).toBeGreaterThanOrEqual(8)
    expect(panelGeometry.panelBottom).toBeLessThan(panelGeometry.viewportHeight)
    expect(panelGeometry.headerTop).toBeGreaterThanOrEqual(panelGeometry.panelTop)
    expect(panelGeometry.headerBottom).toBeLessThan(panelGeometry.panelBottom)
  }
  const copy = page.getByRole('button', { name: '复制邮箱地址：inbox@example.com' })
  await expect(copy).toBeVisible()
  const listHeightBeforeCopy = await list.evaluate((element) => element.getBoundingClientRect().height)
  const geometry = await copy.evaluate((element) => ({
    copyRight: element.getBoundingClientRect().right,
    rowRight: element.parentElement?.getBoundingClientRect().right || 0,
  }))
  expect(geometry.copyRight).toBeLessThanOrEqual(geometry.rowRight)
  await copy.click()
  const feedback = page.getByRole('status')
  await expect(panel).toHaveAttribute('data-state', 'open')
  await expect(feedback).toHaveText('已复制：inbox@example.com')
  await expect(feedback).toHaveCSS('position', 'absolute')
  expect(await list.evaluate((element) => element.getBoundingClientRect().height)).toBeCloseTo(listHeightBeforeCopy, 1)
  const feedbackGeometry = await feedback.evaluate((element) => {
    const panel = element.parentElement?.getBoundingClientRect()
    const feedback = element.getBoundingClientRect()
    const footer = element.nextElementSibling?.getBoundingClientRect()
    return {
      panelWidth: panel?.width || 0,
      feedbackWidth: feedback.width,
      feedbackBottom: feedback.bottom,
      footerTop: footer?.top || 0,
    }
  })
  expect(feedbackGeometry.feedbackWidth).toBeLessThan(feedbackGeometry.panelWidth - 28)
  expect(feedbackGeometry.feedbackBottom).toBeLessThanOrEqual(feedbackGeometry.footerTop)
  await expect(feedback).toBeHidden({ timeout: 5_000 })
  await expect(trigger).toContainText('所有邮箱')
  expect(await page.evaluate(
    () => localStorage.getItem('omnimail-test-copied'),
  )).toBe('inbox@example.com')
  expect(await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )).toBe(true)

  empty = true
  await page.setViewportSize({ width: 320, height: 680 })
  await page.reload()
  // 管理员初次无邮箱时先进入新增视图；返回后才是截图中的空切换器。
  await page.getByRole('button', { name: '返回邮箱选择' }).click()
  await expect(page.getByText('暂无可切换的邮箱')).toBeVisible()
  await expect(page.getByRole('group', { name: '筛选邮箱分类' })).toHaveCount(0)
  await page.getByRole('button', { name: '邮箱转移', exact: true }).click()
  const code = page.getByRole('region', { name: '我的接收编号' }).locator('code')
  await expect(code).toHaveText('00000000-0000-4000-8000-000000000001')
  await expect(page.getByText('暂无邮箱转移请求。')).toBeVisible()
  expect(await code.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => { throw new Error('Clipboard unavailable') } },
    })
  })
  await page.getByRole('button', { name: '复制接收编号' }).click()
  await expect(page.getByText('无法自动复制，请选中编号后手动复制。')).toBeVisible()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(await code.textContent())
})

test('mailbox management supports classification, expiry, sorting and transfers', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('omnimail.deployment-guide.v1', 'seen')
    localStorage.setItem('omnimail-locale', 'zh-CN')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (value: string) => { localStorage.setItem('omnimail-test-transfer-id', value) } },
    })
  })
  const filterBy = (name: string) => page.getByRole('group', { name: '筛选邮箱分类' })
    .getByRole('button', { name, exact: true })
  const createCategory = (name: string) => page.getByRole('group', { name: '新邮箱分类' })
    .getByRole('button', { name, exact: true })
  let mailboxes: Array<{ address: string; domain: string; isPrimary: boolean; isActive: boolean; category: string; expiresAt?: number | null }> = [
    { address: 'inbox@example.com', domain: 'example.com', isPrimary: true, isActive: true, category: 'daily' },
    { address: 'alias@example.com', domain: 'example.com', isPrimary: false, isActive: true, category: 'daily' },
  ]
  const transferRequest = {
    id: '00000000-0000-4000-8000-000000000004',
    address: 'received@example.com', direction: 'incoming', includeHistory: true,
    status: 'pending', createdAt: 1, expiresAt: 2147483647,
  }
  const transferUserId = '00000000-0000-4000-8000-000000000001'
  let sentTransfer: unknown
  await page.route('**://*/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const fulfill = (body: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
    })
    if (path === '/api/config') return fulfill({
      appName: 'OmniMail', setupComplete: true, replyEnabled: false,
      registrationEnabled: false, registrationAvailable: false,
      registrationMethod: 'password', linuxDoLoginEnabled: false,
      registrationDomainPolicy: { mode: 'blocklist', domains: [] },
      registrationProtectionReady: false, turnstileSiteKey: '',
      mailRefreshInterval: 0, remoteImagesEnabled: false,
      unassignedMailEnabled: false, officialExtensionEnabled: false,
      randomMailboxPrefix: 'temp-', superAdminEmail: user.email,
      setupRequirements: {
        databaseReady: true, storageReady: true, queueReady: true,
        superAdminReady: true, setupTokenReady: false,
      },
    })
    if (path === '/api/session') return fulfill({ user })
    if (path === '/api/mailbox-transfers' && request.method() === 'GET') {
      return fulfill({ userId: transferUserId, transfers: [transferRequest] })
    }
    if (path === '/api/mailbox-transfers' && request.method() === 'POST') {
      sentTransfer = request.postDataJSON()
      return fulfill({ id: transferRequest.id }, 201)
    }
    if (path === `/api/mailbox-transfers/${transferRequest.id}` && request.method() === 'PATCH') {
      if (request.postDataJSON().action === 'accept') transferRequest.status = 'accepted'
      return fulfill({ ok: true })
    }
    if (path === '/api/domains') return fulfill({
      domains: [{
        name: 'example.com', isActive: true, mailboxCount: mailboxes.length,
        createdAt: 1, updatedAt: 1,
      }],
    })
    if (path === '/api/mailboxes' && request.method() === 'GET') {
      return fulfill({ mailboxes })
    }
    if (path === '/api/mailboxes' && request.method() === 'POST') {
      const { address, category = 'daily', expiresInDays } = request.postDataJSON() as {
        address: string; category?: string; expiresInDays?: number
      }
      const mailbox = {
        address, domain: address.split('@')[1], isPrimary: false, isActive: true, category,
        expiresAt: expiresInDays ? Math.floor(Date.now() / 1000) + expiresInDays * 86400 : null,
      }
      mailboxes = [...mailboxes, mailbox]
      return fulfill({ mailbox }, 201)
    }
    if (path.startsWith('/api/mailboxes/') && request.method() === 'PATCH') {
      const address = decodeURIComponent(path.slice('/api/mailboxes/'.length))
      const input = request.postDataJSON() as {
        isPrimary?: boolean; isActive?: boolean; category?: string; expiresInDays?: number | null
      }
      if (input.isPrimary) {
        mailboxes = mailboxes.map((mailbox) => ({
          ...mailbox, isPrimary: mailbox.address === address,
        }))
      } else if (typeof input.isActive === 'boolean') {
        mailboxes = mailboxes.map((mailbox) => mailbox.address === address
          ? { ...mailbox, isActive: input.isActive as boolean }
          : mailbox)
      } else if (input.category) {
        const { category } = input
        mailboxes = mailboxes.map((mailbox) => mailbox.address === address ? { ...mailbox, category } : mailbox)
      } else if (input.expiresInDays !== undefined) {
        const expiresAt = input.expiresInDays === null ? null : Math.floor(Date.now() / 1000) + input.expiresInDays * 86400
        mailboxes = mailboxes.map((mailbox) => mailbox.address === address ? { ...mailbox, expiresAt } : mailbox)
      }
      return fulfill({ mailbox: mailboxes.find((mailbox) => mailbox.address === address) })
    }
    if (path.startsWith('/api/mailboxes/') && request.method() === 'DELETE') {
      const address = decodeURIComponent(path.slice('/api/mailboxes/'.length))
      mailboxes = mailboxes.filter((mailbox) => mailbox.address !== address)
      return fulfill({ ok: true }, 202)
    }
    if (path === '/api/messages') return fulfill({
      unchanged: false, version: 1, messages: [],
      counts: { unread: 0, starred: 0, sent: 0, trash: 0 },
      page: { hasMore: false, nextCursor: null, limit: 30 },
    })
    if (path === '/api/mailboxes/organize' && request.method() === 'POST') {
      const { action, category, addresses } = request.postDataJSON() as { action: string; category: string; addresses: string[] }
      if (action === 'categorize') {
        mailboxes = mailboxes.map((item) => addresses.includes(item.address) ? { ...item, category } : item)
      } else {
        const rank = new Map(addresses.map((address, index) => [address, index]))
        mailboxes = [...mailboxes].sort((a, b) => (rank.get(a.address) ?? 500) - (rank.get(b.address) ?? 500))
      }
      return fulfill({ ok: true })
    }
    return fulfill({ error: 'Not found' }, 404)
  })

  await page.goto('/')
  await page.getByRole('button', { name: '快速生成邮箱' }).click()
  await expect(page.locator('.quick-mailbox__preview')).toContainText(
    'temp-随机字符@example.com',
  )
  await page.getByLabel('邮箱前缀 可选').fill('custom-box')
  await page.getByRole('button', { name: '创建自定义邮箱' }).click()
  expect(mailboxes.some(({ address }) => address === 'custom-box@example.com')).toBe(true)

  await page.getByRole('button', { name: /^当前邮箱/ }).click()
  await page.getByRole('button', { name: '管理邮箱地址' }).click()
  const aliasRow = page.locator('.managed-mailbox').filter({ hasText: 'alias@example.com' })
  await page.getByRole('combobox', { name: '修改邮箱分类：alias@example.com' }).selectOption('temporary')
  await expect(aliasRow).toContainText('临时使用')
  await expect(aliasRow.getByRole('button', { name: '设为主邮箱' })).toHaveCount(0)
  await expect(aliasRow.getByRole('spinbutton')).toHaveValue('3')
  await aliasRow.getByRole('button', { name: '设置有效期' }).click()
  await expect(aliasRow.getByRole('button', { name: '取消到期' })).toBeVisible()
  await aliasRow.getByRole('button', { name: '取消到期' }).click()
  await expect(aliasRow.getByText('未设置自动删除')).toBeVisible()
  await filterBy('临时使用').press('Enter')
  await expect(filterBy('临时使用')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.managed-mailbox')).toHaveCount(1)
  await page.getByRole('searchbox', { name: '查找邮箱地址' }).fill('not-found')
  await expect(page.getByText('没有匹配的邮箱地址。')).toBeVisible()
  await page.getByRole('searchbox', { name: '查找邮箱地址' }).fill(' ALIAS@ ')
  await expect(aliasRow).toBeVisible()
  await page.getByRole('button', { name: '返回邮箱选择' }).click()
  await expect(page.getByRole('button', { name: /alias@example.com/ }).first()).toBeVisible()
  await page.getByRole('button', { name: '清除搜索' }).click()
  await expect(page.getByRole('searchbox', { name: '查找邮箱地址' })).toBeFocused()
  await filterBy('全部分类').click()
  await page.getByRole('button', { name: '管理邮箱地址' }).click()
  await createCategory('自动化使用').click()
  await page.getByLabel('新增邮箱地址').fill('automated')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  const activeTrigger = page.getByRole('button', { name: /^当前邮箱.*automated@example.com/ })
  await activeTrigger.click()
  await expect(filterBy('日常使用')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: /alias@example.com/ })).toHaveCount(0)
  await filterBy('自动化使用').click()
  await expect(page.getByRole('button', { name: '复制邮箱地址：automated@example.com' })).toBeVisible()
  await filterBy('全部分类').click()
  await page.getByRole('button', { name: '管理邮箱地址' }).click()
  await expect(page.locator('.managed-mailbox').filter({ hasText: 'automated@example.com' })).toContainText('自动化使用')

  await page.getByRole('button', { name: '批量整理与排序' }).click()
  await page.getByRole('checkbox', { name: '选择邮箱：alias@example.com' }).check()
  await page.getByRole('combobox', { name: '批量移动到分类' }).selectOption('automation')
  await page.getByRole('button', { name: '移动所选：1' }).click()
  await expect(aliasRow).toContainText('自动化使用')
  await filterBy('自动化使用').click()
  await page.getByRole('button', { name: '上移邮箱：automated@example.com' }).click()
  await expect(page.locator('.managed-mailbox').first()).toContainText('automated@example.com')
  await aliasRow.locator('.mailbox-drag-handle').dragTo(page.locator('.managed-mailbox').first())
  await expect(page.locator('.managed-mailbox').first()).toContainText('alias@example.com')
  await filterBy('全部分类').click()

  const customRow = page.locator('.managed-mailbox').filter({ hasText: 'custom-box@example.com' })
  await customRow.getByRole('button', { name: '设为主邮箱' }).click()
  await expect(customRow).toContainText('当前主邮箱')

  const oldPrimary = page.locator('.managed-mailbox').filter({ hasText: 'inbox@example.com' })
  await oldPrimary.getByRole('button', { name: '删除邮箱：inbox@example.com' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('主存储数据无法恢复')
  await dialog.getByRole('button', { name: '删除邮箱' }).click()
  await expect(oldPrimary).toHaveCount(0)
  await page.getByRole('button', { name: '返回邮箱选择' }).click()
  await page.getByRole('button', { name: '邮箱转移', exact: true }).click()
  await expect(page.getByRole('region', { name: '我的接收编号' }).locator('code')).toHaveText(transferUserId)
  await page.getByRole('button', { name: '复制接收编号' }).click()
  await expect(page.getByRole('region', { name: '我的接收编号' }).getByRole('status')).toHaveText('接收编号已复制')
  expect(await page.evaluate(() => localStorage.getItem('omnimail-test-transfer-id'))).toBe(transferUserId)
  await expect(page.getByLabel('选择要转移的邮箱')).toHaveCount(0)
  await page.getByRole('button', { name: '新建转移请求' }).click()
  await page.getByLabel('选择要转移的邮箱').selectOption('alias@example.com')
  await page.getByLabel('接收方编号').fill('00000000-0000-4000-8000-000000000002')
  await expect(page.getByRole('radio', { name: '仅转移地址' })).toBeChecked()
  await page.getByRole('button', { name: '发起转移请求' }).click()
  await expect.poll(() => sentTransfer).toMatchObject({ address: 'alias@example.com', includeHistory: false })
  await page.getByRole('button', { name: '接收邮箱' }).click()
  await page.getByRole('button', { name: '确认接收' }).click()
  await expect(page.getByText('已接收', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '返回邮箱选择' }).click()
  await filterBy('自动化使用').click()
  const categoryScope = page.waitForRequest((request) => new URL(request.url()).searchParams.get('category') === 'automation')
  await page.getByRole('button', { name: '查看分类邮件：自动化使用' }).click()
  await categoryScope
  await expect(page.getByRole('button', { name: /^当前邮箱.*自动化使用/ })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 680 })
  await page.getByRole('button', { name: /^当前邮箱.*自动化使用/ }).click()
  await page.getByRole('button', { name: '管理邮箱地址' }).click()
  await createCategory('临时使用').press('Enter')
  await expect(createCategory('临时使用')).toHaveAttribute('aria-pressed', 'true')
  const expirySwitch = page.getByRole('switch', { name: '到期后自动删除' })
  const duration = page.getByRole('spinbutton', { name: '新邮箱有效期（天）' })
  await expect(expirySwitch).not.toBeChecked()
  await expect(duration).toHaveCount(0)
  await expirySwitch.press('Space')
  await expect(expirySwitch).toBeChecked()
  await expect(duration).toHaveValue('3')
  const manager = page.getByRole('dialog', { name: '管理邮箱地址' })
  expect(await manager.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.getByLabel('新增邮箱地址').fill('expires')
  await duration.fill('31')
  await expect(duration).toHaveAttribute('aria-invalid', 'true')
  const addMailbox = manager.getByRole('button', { name: '添加', exact: true })
  await expect(addMailbox).toBeDisabled()
  await duration.fill('7')
  const createRequest = page.waitForRequest((request) => request.method() === 'POST'
    && new URL(request.url()).pathname === '/api/mailboxes')
  await addMailbox.click()
  expect((await createRequest).postDataJSON()).toEqual({
    address: 'expires@example.com', category: 'temporary', expiresInDays: 7,
  })
})
