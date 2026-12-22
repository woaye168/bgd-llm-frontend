import { expect, test, type Page } from '@playwright/test'

// Synthetic upstream is only loaded by the browser test harness, never by Vite.
async function scenario(page: Page, initial = true) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const now = Math.floor(Date.now() / 1000),
    day = Math.floor((now + 28800) / 86400) * 86400 - 28800
  let active = initial
  const user = {
    id: 24,
    display_name: '测试用户',
    username: 'sample',
    role: 1,
    status: 1,
    group: 'Basic',
  }
  const bundle = {
    user,
    session: { sid: 'example' },
    token_type: 'Bearer',
    access_token: 'test-session',
    access_expires_at: now + 300,
  }
  const models = Array.from({ length: 12 }, (_, i) => `Model-${String(i + 1).padStart(2, '0')}`)
  const keys = Array.from({ length: 128 }, (_, i) => ({
    id: i + 1,
    user_id: user.id,
    name: `工作区-${i + 1}`,
    status: 1,
    group: 'Basic',
    key: '****1111',
    created_time: day - 3600,
    accessed_time: now - i,
    expired_time: -1,
    remain_quota: 0,
    unlimited_quota: true,
    model_limits_enabled: false,
    model_limits: '',
    allow_ips: null,
    allow_user_quota_query: false,
    auto_groups: null,
    cross_group_retry: false,
  }))
  const rows = Array.from({ length: 101 }, (_, i) => ({
    id: i + 1,
    request_id: `example-${i}`,
    created_at: Math.max(day, now - 60 - i * 30),
    type: 2,
    token_id: 1,
    token_name: keys[0].name,
    model_name: models[0],
    prompt_tokens: 100,
    completion_tokens: 50,
    group: 'Basic',
    quota: 0,
    use_time: 2,
    is_stream: true,
    other: JSON.stringify({
      cache_tokens: 65,
      frt: 400,
      request_path: '/v1/responses',
      reasoning_effort: 'high',
    }),
  }))
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname
    if (url.hostname !== '127.0.0.1') return route.abort()
    const ok = (data: unknown, more = {}) => route.fulfill({ json: { success: true, data, ...more } })
    const paged = (data: unknown[]) => {
      const p = Number(url.searchParams.get('p') || '1')
      return ok({ total: data.length, items: data.slice((p - 1) * 100, p * 100) })
    }
    if (path === '/bgd-config.json')
      return route.fulfill({
        json: {
          name: 'BGD-LLM',
          gateway: 'https://gateway.example',
          legacy: 'https://legacy.example/console',
        },
      })
    if (!/^\/(bgd-)?api\//.test(path)) return route.continue()
    if (path === '/api/status')
      return ok({
        password_login_enabled: true,
        password_login_encryption_enabled: false,
        turnstile_check: false,
        quota_per_unit: 500000,
        quota_display_type: 'CNY',
        usd_exchange_rate: 1,
        enable_data_export: true,
        log_max_range_days: 365,
      })
    if (path === '/api/user/login') {
      active = true
      return ok(bundle)
    }
    if (!active) return route.fulfill({ status: 401, json: { success: false } })
    if (path === '/api/user/auth/refresh') return ok(bundle)
    if (route.request().headers().authorization !== 'Bearer test-session')
      errors.push('Missing user authorization: ' + path)
    switch (path) {
      case '/api/user/auth/logout':
        active = false
        return ok(null)
      case '/api/user/self':
        return ok(user)
      case '/api/user/self/groups':
        return ok({ Basic: { desc: 'Basic', ratio: 1 } })
      case '/api/user/models':
        return ok(models)
      case '/api/token/':
        return paged(keys)
      case '/api/token/auto-groups':
        return ok({ groups: ['Basic'], max_count: 2 })
      case '/api/pricing':
        return ok(
          models.map((model_name) => ({
            model_name,
            enable_groups: ['Basic'],
            supported_endpoint_types: ['openai-response'],
            description: '用途：编程\n特点：低延迟\n说明：内部测试',
          })),
          {
            supported_endpoint: { 'openai-response': { path: '/v1/responses', method: 'POST' } },
            model_order: models,
          },
        )
      case '/api/perf-metrics/summary':
        return ok({ models: [] })
      case '/api/perf-metrics':
        return ok({
          summary: { success_rate: 98, avg_tps: 55 },
          groups: [{ avg_ttft_ms: 500 }],
          series: [
            {
              ts: Math.floor(now / 3600) * 3600 - 3 * 3600,
              success_rate: 100,
              avg_ttft_ms: 27986,
              avg_tps: 148.5,
            },
            {
              ts: Math.floor(now / 3600) * 3600 - 2 * 3600,
              success_rate: 90,
              avg_ttft_ms: 1000,
              avg_tps: 30,
            },
            { ts: Math.floor(now / 3600) * 3600, success_rate: 70, avg_ttft_ms: 0, avg_tps: 0 },
          ],
        })
      case '/api/subscription/self':
        return ok({
          subscriptions: [
            {
              subscription: {
                id: 1,
                plan_id: 1,
                status: 'active',
                amount_total: 500000,
                amount_used: 250000,
                end_time: now + 86400,
                next_reset_time: now + 1000,
              },
            },
          ],
        })
      case '/api/subscription/plans':
        return ok([{ plan: { id: 1, title: '工作室套餐', quota_reset_period: 'daily' } }])
      case '/api/log/self':
        return paged(
          rows.filter(
            (r) =>
              r.created_at >= Number(url.searchParams.get('start_timestamp')) &&
              r.created_at <= Number(url.searchParams.get('end_timestamp')),
          ),
        )
      case '/api/data/self':
        return ok([{ model_name: models[0], created_at: day, count: 101, token_used: 15150, quota: 0 }])
      case '/api/data/flow/self':
        return ok([
          {
            token_id: 1,
            token_name: keys[0].name,
            model_name: models[0],
            use_group: 'Basic',
            count: 101,
            token_used: 15150,
            quota: 0,
          },
        ])
      case '/bgd-api/team':
        return ok({
          members: [
            {
              id: 8,
              name: '同事甲',
              account: 'a***x',
              models: [{ model: models[0], requests: 101, tokens: 15150 }],
            },
          ],
        })
      case '/bgd-api/calendar':
        return ok({ days: [{ time: day, requests: 101, tokens: 15150 }] })
      default:
        errors.push('Unexpected upstream: ' + path)
        return route.fulfill({ status: 404, json: { success: false } })
    }
  })
  return errors
}

test('模型色条按成功率判定，整体状态不受上一小时缺样影响', async ({ page }) => {
  const errors = await scenario(page)
  await page.goto('/#models')
  const card = page.locator('.mHealth').first(),
    bar = card.getByRole('slider')
  await expect(card.locator('.success')).toHaveText('运行正常')
  const cells = bar.locator('i')
  await expect(cells).toHaveCount(24)
  await expect(cells.nth(20)).toHaveAttribute('data-status', 'excellent')
  await expect(cells.nth(21)).toHaveAttribute('data-status', 'good')
  await expect(cells.nth(22)).toHaveAttribute('data-status', 'unknown')
  await expect(cells.nth(23)).toHaveAttribute('data-status', 'warning')
  await cells.nth(20).hover()
  const tip = page.getByRole('tooltip')
  for (const value of ['100.00%', '27.99 s', '148.5 t/s']) await expect(tip).toContainText(value)
  await bar.focus()
  await bar.press('End')
  await expect(tip).toContainText('部分异常')
  await bar.press('ArrowLeft')
  await expect(tip).toContainText('暂无请求数据')
  await expect(tip).not.toContainText('首字延迟')
  await bar.press('Escape')
  await expect(tip).toHaveCount(0)
  expect(errors).toEqual([])
})
test.describe('触屏时段提示', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } })
  test('点击小时显示数据且不超出屏幕', async ({ page }) => {
    await scenario(page)
    await page.goto('/#models')
    const cell = page.locator('.mHistory').first().locator('i').nth(20)
    await expect(cell).toHaveAttribute('data-status', 'excellent')
    await cell.tap()
    const tip = page.getByRole('tooltip')
    await expect(tip).toContainText('27.99 s')
    expect(
      await tip.evaluate((el) => {
        const b = el.getBoundingClientRect()
        return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight
      }),
    ).toBe(true)
  })
})
test('登录、主题、刷新、退出后历史不可见', async ({ page }) => {
  const errors = await scenario(page, false)
  await page.goto('/#usage')
  await expect(page.locator('header')).toHaveCount(0)
  await page.locator('[name=username]').fill('sample')
  await page.locator('[name=password]').fill('example')
  await page.locator('[data-testid=login-form] button[type=submit]').click()
  const theme = page.locator('#themeButton')
  await expect(theme).toHaveAttribute('data-mode', 'system')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('body')).toHaveClass(/dark/)
  await theme.click()
  await expect(page.locator('body')).not.toHaveClass(/dark/)
  await page.reload()
  await expect(theme).toHaveAttribute('data-mode', 'light')
  await page.locator('#accountButton').click()
  await page.getByText('退出', { exact: true }).click()
  await expect(page.locator('.hero')).toBeVisible()
  await page.goto('/#keys')
  await expect(page.locator('[name=username]')).toBeVisible()
  await expect(page.locator('.kRecord')).toHaveCount(0)
  expect(errors).toEqual([])
})

for (const width of [320, 375, 768, 1440, 2560])
  test(`三页、翻页、跨页与选区 ${width}`, async ({ page }) => {
    const errors = await scenario(page)
    await page.setViewportSize({ width, height: 920 })
    const fits = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1)
    await page.goto('/#usage')
    await expect(page.locator('#records tbody tr')).toHaveCount(100)
    await fits()
    await page.locator('main .pager').getByText('下一页').click()
    await expect(page.locator('#records tbody tr')).toHaveCount(1)
    await page.locator('nav a[href="#models"]').click()
    await expect(page.getByText('同事甲').first()).toBeVisible()
    await fits()
    await page.getByText('指定时间', { exact: false }).first().click()
    await expect(page.locator('dialog[open]')).toBeVisible()
    await fits()
    await page.keyboard.press('Escape')
    await page.locator('nav a[href="#keys"]').click()
    await expect(page.locator('.kRecord')).toHaveCount(100)
    await expect(page.locator('#addressBar .conn')).toHaveCount(4)
    await fits()
    await page.locator('.pager').getByText('下一页').click()
    await expect(page.locator('.kRecord')).toHaveCount(28)
    await page.locator('input[type=search]').fill('工作区-1')
    await page.locator('.kTokens').first().click()
    await expect(page.locator('main')).toHaveAttribute('aria-label', '概览')
    await expect(page.locator('main .chip').first()).toBeVisible()
    expect(errors).toEqual([])
  })
