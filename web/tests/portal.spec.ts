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
          models.map((model_name, i) => ({
            model_name,
            enable_groups: ['Basic'],
            icon: ['OpenAI', 'Kimi', 'Minimax.Color'][i],
            supported_endpoint_types: i === 0 ? ['openai-response', 'openai'] : ['openai'],
            description:
              i === 0
                ? '接入：仅使用 Responses\n思考强度：low / medium / high / xhigh / max（默认 high）'
                : '思考强度：low / medium / high / xhigh / max（默认 max）',
          })),
          {
            supported_endpoint: {
              'openai-response': { path: '/v1/responses', method: 'POST' },
              openai: { path: '/v1/chat/completions', method: 'POST' },
            },
            model_order: { recommended: models },
          },
        )
      case '/bgd-api/model-health': {
        const start = Number(url.searchParams.get('start'))
        const end = Number(url.searchParams.get('end'))
        const model = url.searchParams.get('model')
        if (
          !models.includes(model ?? '') ||
          (start + 28800) % 86400 !== 0 ||
          (end + 28801) % 86400 !== 0
        )
          errors.push('invalid period or model')
        const historical = end < day
        const total = historical ? 2 : model === models[1] ? 0 : model === models[2] ? 7 : 50
        const samples = Array.from({ length: total }, (_, i) => ({
          time: Math.max(start, Math.min(end, now) - total + i),
          state: historical
            ? 'failure'
            : i === 43
              ? 'unknown'
              : i === 47
                ? 'interrupted'
                : i === 48
                  ? 'failure'
                  : 'success',
          firstMs: 27986,
          tps: 148.5,
          durationSec: 38,
        }))
        return ok({
          samples,
          complete: total < 50,
          limited: false,
          summary:
            total < 50
              ? { successRate: historical ? 0 : 100, firstMs: historical ? null : 27986, tps: null }
              : null,
        })
      }
      case '/api/perf-metrics/summary':
        return ok({ models: [] })
      case '/api/perf-metrics':
        return ok({
          window_start: day,
          window_end: now,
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

test('全部模型按五列自然换行，说明完整且隐藏仅供运维的兼容协议', async ({ page }) => {
  const errors = await scenario(page)
  await page.setViewportSize({ width: 2237, height: 1150 })
  await page.goto('/#models')
  const cards = page.locator('#mCatalog .mCard')
  await expect(cards).toHaveCount(12)
  await expect(page.locator('#pageModels')).toHaveCount(0)
  const rects = await cards.evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()))
  expect(rects[5].top).toBeGreaterThan(rects[4].top)
  expect(rects[5].left).toBe(rects[0].left)
  expect(rects[4].top).toBe(rects[0].top)
  await expect(cards.first().locator('.mProtocols')).toHaveText('Responses')
  await expect(cards.nth(2)).toContainText('xhigh / max（默认 max）')
  await page.getByRole('button', { name: 'Chat Completions', exact: true }).click()
  await expect(cards).toHaveCount(11)
  await expect(page.locator('[data-card="Model-01"]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('按请求展示最近记录，固定提示、缺样和时间筛选联动', async ({ page }) => {
  const errors = await scenario(page)
  await page.goto('/#models')
  const card = page.locator('.mHealth').first(),
    bar = card.getByRole('slider')
  await expect(card.locator('.success')).toHaveText('运行正常')
  const cells = bar.locator('i')
  await expect(cells).toHaveCount(50)
  await expect(cells.nth(20)).toHaveAttribute('data-status', 'success')
  await expect(cells.nth(43)).toHaveAttribute('data-status', 'unknown')
  await expect(cells.nth(47)).toHaveAttribute('data-status', 'interrupted')
  await expect(cells.nth(48)).toHaveAttribute('data-status', 'failure')
  await expect(page.locator('.mHealth').nth(1)).toContainText('此时段没有请求')
  await expect(page.locator('.mHistory').nth(2).locator('i')).toHaveCount(7)
  await cells.nth(20).hover()
  const tip = page.getByRole('tooltip')
  for (const value of ['请求成功', '27.99 s', '148.5 t/s']) await expect(tip).toContainText(value)
  await cells.nth(20).click()
  await page.mouse.move(0, 0)
  await expect(tip).toBeVisible()
  await bar.focus()
  await bar.press('End')
  await expect(tip).toContainText('最新一次')
  await bar.press('ArrowLeft')
  await expect(tip).toContainText('请求失败')
  await bar.press('Escape')
  await expect(tip).toHaveCount(0)
  await page.getByRole('button', { name: '昨天', exact: true }).click()
  await expect(cells).toHaveCount(2)
  await expect(card.locator('.success')).toHaveText('连续失败')
  expect(errors).toEqual([])
})
test.describe('触屏时段提示', () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } })
  test('点击单次请求显示数据且不超出屏幕', async ({ page }) => {
    await scenario(page)
    await page.goto('/#models')
    const cell = page.locator('.mHistory').first().locator('i').nth(20)
    await expect(cell).toHaveAttribute('data-status', 'success')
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
test('首页标题视觉左对齐、提示间距和登录文案', async ({ page }) => {
  const errors = await scenario(page, false)
  await page.goto('/')
  const hero = page.locator('.hero')
  await expect(hero.locator('p')).toHaveText('把希望的种子撒向世界，相信光！')
  await expect(hero.locator('.hero-notice')).toHaveText('内部系统，请勿外传和外借')
  await expect(hero.locator('.hero-notice .dot')).toHaveAttribute('aria-label', '服务运行正常')
  for (const width of [1595, 1024, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const { spacing, shift, overflow } = await hero.evaluate((root) => {
      const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect()
      const size = parseFloat(getComputedStyle(root.querySelector('h1')!).fontSize)
      return {
        spacing: box('.dot + span').left - box('.dot').right,
        shift: (box('.primary').left - box('h1').left) / size,
        overflow: document.documentElement.scrollWidth - innerWidth,
      }
    })
    expect(spacing).toBeGreaterThanOrEqual(7)
    expect(overflow).toBeLessThanOrEqual(1)
    if (width > 690) expect(shift).toBeCloseTo(0.07, 2)
  }
  await hero.locator('.primary').click()
  await expect(page.locator('.login p').first()).toHaveText('登录您的账号')
  await expect(page.locator('[data-testid=login-form]')).toBeVisible()
  await expect(page.getByText('账号由管理员统一分配。', { exact: true })).toHaveCount(1)
  expect(errors).toEqual([])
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

for (const width of [320, 375, 768, 1180, 1440, 2560])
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
    await expect(page.locator('.mHistory').first().locator('i')).toHaveCount(50)
    expect(
      await page
        .locator('.mHistory')
        .first()
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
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
