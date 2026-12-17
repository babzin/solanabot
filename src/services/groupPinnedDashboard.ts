import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { env } from '../config/env.js';
import { bot, safeSendTelegramMessage } from './telegram.js';
import { getPaperPortfolioSummary } from './paperTrading.js';
import { getTokensForDate } from './earlyTokenStore.js';
import { prisma } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../../data');
const DASHBOARD_STATE_FILE = path.join(DATA_DIR, 'pinned_dashboard.json');

// Ensure data directory exists
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch {}

interface PinnedDashboardState {
  chatId: string;
  guideMessageId?: number;
  performanceMessageId?: number;
  pastPerformanceMessageIds?: number[];
  lastCycleTimeMs?: number;
  lastUpdatedTimeMs?: number;
}

const REDIS_KEY_PINNED_STATE = 'solana_bot:pinned_dashboard_state';

let cachedState: PinnedDashboardState = {
  chatId: env.TELEGRAM_GROUP_CHAT_ID || '',
  pastPerformanceMessageIds: [],
};

// Load persisted state from disk
try {
  if (fs.existsSync(DASHBOARD_STATE_FILE)) {
    const raw = fs.readFileSync(DASHBOARD_STATE_FILE, 'utf-8');
    cachedState = { ...cachedState, ...JSON.parse(raw) };
  }
} catch (err: any) {
  console.warn('⚠️ Could not load pinned_dashboard.json:', err.message);
}

export async function loadPersistedDashboardState(): Promise<void> {
  // 1. Try disk
  try {
    if (fs.existsSync(DASHBOARD_STATE_FILE)) {
      const raw = fs.readFileSync(DASHBOARD_STATE_FILE, 'utf-8');
      cachedState = { ...cachedState, ...JSON.parse(raw) };
    }
  } catch {}

  // 2. Try Redis (survives ephemeral disk restarts on Render)
  try {
    const { redis } = await import('./redis.js');
    if (redis && redis.status === 'ready') {
      const redisRaw = await redis.get(REDIS_KEY_PINNED_STATE);
      if (redisRaw) {
        cachedState = { ...cachedState, ...JSON.parse(redisRaw) };
      }
    }
  } catch {}
}

export async function persistDashboardState(): Promise<void> {
  try {
    fs.writeFileSync(DASHBOARD_STATE_FILE, JSON.stringify(cachedState, null, 2), 'utf-8');
  } catch (err: any) {
    console.warn('⚠️ Could not persist pinned_dashboard.json:', err.message);
  }
  try {
    const { redis } = await import('./redis.js');
    if (redis && redis.status === 'ready') {
      await redis.set(REDIS_KEY_PINNED_STATE, JSON.stringify(cachedState));
    }
  } catch {}
}

function persistState(): void {
  persistDashboardState().catch(() => {});
}

/**
 * Builds the constant Bot Operating Guide.
 * This message is pinned once and stays permanently pinned in the public group.
 * It informs new users of the $1,000 minimum deposit for optimal operation,
 * details the core operating principles, the discrete trade volume options ($10-$50),
 * and clearly explains the fee structure (1% trade fee, 15% profit fee, 0% on loss).
 */
export function buildConstantBotGuideText(): string {
  const botUsername = env.TELEGRAM_BOT_USERNAME || 'MySolanaSBot';
  return [
    '📖 <b>SOLANA TOKEN MONITORING &amp; ALERT GUIDE</b>',
    '⚡ <i>Token discovery, metadata checks, risk signals and Telegram alerts</i>',
    '',
    '<b>What the bot provides:</b>',
    '• Multi-source Solana token discovery and deduplication.',
    '• Token metadata and market-data monitoring.',
    '• Risk-oriented checks and AI-assisted signal summaries.',
    '• Telegram alerts, price milestones and monitoring reports.',
    '• User-configured notification preferences.',
    '',
    '<b>Important operating status:</b>',
    '• Paper trading and simulated portfolio tracking have been removed.',
    '• Live transaction execution is disabled in this build.',
    '• Alerts and analytics are informational, not guarantees of safety or performance.',
    '• Do not deposit funds or share wallet secrets with the bot.',
    '',
    '👇 <i>Tap <b>[💬 Open Private DM ➔]</b> below to configure monitoring and alerts.</i>'
  ].join('\\n');
}

/**
 * Keyboard for the constant Bot Operating Guide
 */
export function buildConstantBotGuideKeyboard(): any {
  const botUsername = env.TELEGRAM_BOT_USERNAME || 'MySolanaSBot';
  return {
    inline_keyboard: [
      [
        { text: '💬 Open Private DM ➔', url: `https://t.me/${botUsername}?start=dashboard` },
      ],
      [
        { text: '⚙️ Set Trade Volume ($10-$50)', url: `https://t.me/${botUsername}?start=tradesize` },
        { text: '🔐 Connect Sniper Wallet', url: `https://t.me/${botUsername}?start=connect` },
      ],
    ],
  };
}

/**
 * Builds the 6-Hour Community Performance & PnL Report text.
 * Displays:
 * 1. Wins, losses, win rate, realized PnL
 * 2. Hypothetical $1,000 baseline starting capital simulation
 * 3. Personalized live status (if viewed in private DM)
 */
export async function buildPerformanceReportText(userId?: string): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  let todayCount = 0;
  let activeCount = 0;
  try {
    todayCount = await prisma.earlyTrendingToken.count({ where: { alertDate: today } });
    activeCount = await prisma.earlyTrendingToken.count({ where: { status: 'ACTIVE' } });
  } catch {
    try {
      todayCount = (await getTokensForDate(today)).length;
    } catch {}
  }

  let userStatus = '';
  if (userId) {
    try {
      const { getUserPreferences } = await import('./sniper.js');
      const pref = await getUserPreferences(userId);
      const wallet = pref.solanaWallet;
      userStatus = wallet
        ? '👤 <b>YOUR MONITORING ACCOUNT:</b>\\n• <b>Wallet configured:</b> <code>' + wallet.slice(0, 4) + '...' + wallet.slice(-4) + '</code>\\n• <b>Auto-Snipe:</b> ' + (pref.autoSnipeEnabled ? 'Enabled in settings (execution remains disabled)' : 'Disabled') + '\\n\\n'
        : '👤 <b>YOUR MONITORING ACCOUNT:</b>\\n• <b>Wallet:</b> Not configured\\n• <b>Trading:</b> Disabled\\n\\n';
    } catch {}
  }

  return [
    '📊 <b>COMMUNITY MONITORING REPORT</b>',
    '⚡ <i>Solana token discovery and risk-alert service</i>',
    '',
    userStatus + '📡 <b>DISCOVERY ACTIVITY:</b>',
    '• <b>Tokens discovered today:</b> <code>' + todayCount + '</code>',
    '• <b>Currently active trackers:</b> <code>' + activeCount + '</code>',
    '',
    '🛡️ <b>OPERATING MODE:</b>',
    '• Paper trading and simulated portfolios have been removed.',
    '• Live buy, sell and withdrawal execution is disabled.',
    '• Alerts and price milestones are informational only.',
    '• External market and risk data may be incomplete or delayed.',
    '',
    '🕒 <b>Report time:</b> ' + new Date().toISOString()
  ].join('\\n');
}

// Backwards-compatible export
export const buildGroupDashboardText = buildPerformanceReportText;

/**
 * Builds the inline interactive keyboard for the performance report
 */
export function buildPerformanceReportKeyboard(): any {
  const botUsername = env.TELEGRAM_BOT_USERNAME || 'MySolanaSBot';
  return {
    inline_keyboard: [
      [
        { text: '💬 Open Private DM ➔', url: `https://t.me/${botUsername}?start=dashboard` },
      ],
      [
        { text: '📬 Send Copy to My DM', callback_data: 'send_pinned_to_dm' },
        { text: '🔄 Refresh Stats', callback_data: 'refresh_pinned_dashboard' },
      ],
    ],
  };
}

export const buildGroupDashboardKeyboard = buildPerformanceReportKeyboard;

/**
 * Builds keyboard specifically for private direct messages
 */
export function buildPrivateDashboardKeyboard(): any {
  return {
    inline_keyboard: [
      [
        { text: '💼 My Positions', callback_data: 'cmd_positions' },
        { text: '🚨 Exit All Trades', callback_data: 'cmd_exit_all' },
      ],
      [
        { text: '🏆 Top Gainers', callback_data: 'cmd_top' },
        { text: '📉 Daily Flops', callback_data: 'cmd_flops' },
      ],
      [
        { text: '📈 Price Milestones', callback_data: 'cmd_milestones' },
        { text: '🗓️ Weekly Report', callback_data: 'cmd_weekly' },
      ],
      [
        { text: '💵 Set Trade Volume ($10-$50)', callback_data: 'cmd_tradesize' },
        { text: '💰 Sniper Wallet', callback_data: 'cmd_wallet' },
      ],
      [
        { text: '🤖 AI Co-Pilot', callback_data: 'cmd_copilot' },
        { text: '⚙️ Auto-Snipe Config', callback_data: 'cmd_autosnipe' },
      ],
      [
        { text: '🚀 Full Dashboard Menu', callback_data: 'cmd_start' },
      ],
    ],
  };
}

/**
 * Ensures the constant Bot Guide message is posted and permanently pinned in the public group.
 * Strictly pinned ONCE upon creation. Does NOT get re-pinned repeatedly.
 * If chat was cleared or message was deleted, detects this and creates + pins a new guide once.
 */
export async function ensureConstantBotGuidePinned(forceFresh: boolean = false): Promise<void> {
  const targetChatId = env.TELEGRAM_GROUP_CHAT_ID;
  if (!targetChatId || targetChatId === '0' || !env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN.includes('dummy')) {
    return;
  }

  const guideText = buildConstantBotGuideText();
  const guideKeyboard = buildConstantBotGuideKeyboard();

  let needsFreshPost = forceFresh || !cachedState.guideMessageId || cachedState.chatId !== targetChatId;

  if (!needsFreshPost && cachedState.guideMessageId) {
    try {
      // 1. Verify message still exists in Telegram (if chat was cleared, edit will throw message not found)
      // Do NOT call pinChatMessage here! It is already pinned once and stays permanently pinned.
      await bot.editMessageText(guideText, {
        chat_id: targetChatId,
        message_id: cachedState.guideMessageId,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: guideKeyboard,
      }).catch((editErr: any) => {
        const errMsg = editErr?.message || '';
        if (errMsg.includes('message is not modified')) {
          return;
        }
        throw editErr;
      });

      return;
    } catch (err: any) {
      console.warn(`⚠️ [Constant Bot Guide] Existing guide #${cachedState.guideMessageId} missing or deleted (${err.message}). Auto-restoring fresh guide...`);
      needsFreshPost = true;
      cachedState.guideMessageId = undefined;
    }
  }

  if (needsFreshPost) {
    try {
      const sentMsg = await bot.sendMessage(targetChatId, guideText, {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: guideKeyboard,
      });

      cachedState.chatId = targetChatId;
      cachedState.guideMessageId = sentMsg.message_id;
      await persistDashboardState();

      // Pin strictly ONCE upon initial send
      await bot.pinChatMessage(targetChatId, sentMsg.message_id, { disable_notification: true });
      console.log(`📌 [Constant Bot Guide] Posted and pinned ONCE successfully: #${sentMsg.message_id} in ${targetChatId}`);
    } catch (err: any) {
      console.error('❌ [Constant Bot Guide] Failed to send & pin guide to group:', err.message);
    }
  }
}

/**
 * Posts or updates the Community Performance Report in the public group.
 * - In-place updates (forceNew = false) for live trades (updates currently pinned message)
 * - 6-hour cycles (forceNew = true) unpin ALL old performance reports and pin the newest one.
 */
export async function postOrUpdatePerformanceReport(forceNew: boolean = false): Promise<void> {
  const targetChatId = env.TELEGRAM_GROUP_CHAT_ID;
  if (!targetChatId || targetChatId === '0' || !env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN.includes('dummy')) {
    return;
  }

  const text = await buildPerformanceReportText();
  const keyboard = buildPerformanceReportKeyboard();

  // Try in-place edit if not a fresh 6-hour cycle
  if (!forceNew && cachedState.performanceMessageId && cachedState.chatId === targetChatId) {
    try {
      await bot.editMessageText(text, {
        chat_id: targetChatId,
        message_id: cachedState.performanceMessageId,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: keyboard,
      });
      cachedState.lastUpdatedTimeMs = Date.now();
      await persistDashboardState();
      return;
    } catch (err: any) {
      const errMsg = err?.message || '';
      if (errMsg.includes('message is not modified')) return;
      console.warn(`⚠️ [Performance Report] Edit failed (${errMsg}). Re-posting newest performance report...`);
      cachedState.performanceMessageId = undefined;
    }
  }

  // 6-hour cycle (forceNew = true): UNPIN ALL OLD PERFORMANCE REPORTS
  const idsToUnpin = new Set<number>();
  if (cachedState.performanceMessageId) {
    idsToUnpin.add(cachedState.performanceMessageId);
  }
  if (cachedState.pastPerformanceMessageIds && Array.isArray(cachedState.pastPerformanceMessageIds)) {
    for (const pid of cachedState.pastPerformanceMessageIds) {
      if (pid && pid !== cachedState.guideMessageId) {
        idsToUnpin.add(pid);
      }
    }
  }

  for (const oldId of idsToUnpin) {
    try {
      await bot.unpinChatMessage(targetChatId, { message_id: oldId } as any);
      console.log(`📌 [Performance Report] Unpinned old performance report #${oldId}`);
    } catch (unpinErr: any) {
      // Ignore if already unpinned or deleted
    }
  }

  // Send the new performance report and pin it
  try {
    const sentMsg = await bot.sendMessage(targetChatId, text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: keyboard,
    });

    if (cachedState.performanceMessageId && cachedState.performanceMessageId !== sentMsg.message_id) {
      if (!cachedState.pastPerformanceMessageIds) cachedState.pastPerformanceMessageIds = [];
      if (!cachedState.pastPerformanceMessageIds.includes(cachedState.performanceMessageId)) {
        cachedState.pastPerformanceMessageIds.push(cachedState.performanceMessageId);
      }
      if (cachedState.pastPerformanceMessageIds.length > 10) {
        cachedState.pastPerformanceMessageIds = cachedState.pastPerformanceMessageIds.slice(-10);
      }
    }

    cachedState.chatId = targetChatId;
    cachedState.performanceMessageId = sentMsg.message_id;
    cachedState.lastCycleTimeMs = Date.now();
    cachedState.lastUpdatedTimeMs = Date.now();
    await persistDashboardState();

    await bot.pinChatMessage(targetChatId, sentMsg.message_id, { disable_notification: true }).catch((pinErr: any) => {
      console.warn('⚠️ [Performance Report] Could not pin message:', pinErr.message);
    });

    console.log(`📌 [Performance Report] Posted and pinned newest performance report #${sentMsg.message_id} in ${targetChatId} (old reports unpinned)`);
  } catch (sendErr: any) {
    console.error('❌ [Performance Report] Failed to send report to group:', sendErr.message);
  }
}

/**
 * Master method: ensures constant guide is pinned and updates performance report.
 */
export async function postOrUpdateGroupPinnedDashboard(forceNew: boolean = false): Promise<void> {
  await ensureConstantBotGuidePinned();
  await postOrUpdatePerformanceReport(forceNew);
}

// Debounce timer for live updates
let debounceTimer: NodeJS.Timeout | null = null;

/**
 * Triggers a live dashboard update whenever new trade or milestone data is available.
 * Debounced by 15 seconds to prevent exceeding Telegram rate limits.
 */
export function triggerGroupDashboardUpdate(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    postOrUpdatePerformanceReport(false).catch((err) => {
      console.warn('⚠️ [Group Pinned Dashboard] Live update error:', err.message);
    });
  }, 15000);
}

/**
 * Handles user clicking the "📬 Send Copy to My DM" button
 */
export async function handleSendDashboardToDm(query: any): Promise<void> {
  const userId = query.from.id;
  const botUsername = env.TELEGRAM_BOT_USERNAME || 'MySolanaSBot';

  try {
    const text = await buildPerformanceReportText(String(userId));
    const keyboard = buildPrivateDashboardKeyboard();

    await safeSendTelegramMessage(userId, text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: keyboard,
    });

    await bot.answerCallbackQuery(query.id, {
      text: '📬 Performance report & PnL sent to your private DM!',
      show_alert: false,
    });
  } catch (err: any) {
    const errMsg = err?.message || '';
    if (errMsg.includes('403') || errMsg.includes('blocked') || errMsg.includes('chat not found')) {
      await bot.answerCallbackQuery(query.id, {
        text: `⚠️ Please open @${botUsername} and tap START first so the bot can DM you!`,
        show_alert: true,
      });
    } else {
      await bot.answerCallbackQuery(query.id, {
        text: `⚠️ Could not deliver to DM: ${errMsg}`,
        show_alert: true,
      });
    }
  }
}

/**
 * Initializes the 6-hour interval scheduler:
 * - Constant Bot Guide stays permanently pinned
 * - Community Performance Report is updated every 6 hours (old report unpinned, newest report pinned)
 */
export function initGroupPinnedDashboardScheduler(): void {
  const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

  // Run initial check / post on startup after a short warm-up delay (5 seconds)
  setTimeout(async () => {
    try {
      await loadPersistedDashboardState();
      await ensureConstantBotGuidePinned();

      const now = Date.now();
      const lastCycle = cachedState.lastCycleTimeMs || 0;
      const isDueForCycle = now - lastCycle >= SIX_HOURS_MS;

      if (!cachedState.performanceMessageId || isDueForCycle) {
        await postOrUpdatePerformanceReport(true);
      } else {
        await postOrUpdatePerformanceReport(false);
      }
    } catch (err: any) {
      console.warn('⚠️ [Group Pinned Dashboard] Startup check error:', err.message);
    }
  }, 5000);

  // Recurring 6-hour scheduler: unpins old report, posts newest report and pins it
  setInterval(async () => {
    console.log('⏰ [Group Pinned Dashboard] 6-hour cycle reached. Posting newest performance report and unpinning old one...');
    try {
      await postOrUpdatePerformanceReport(true);
    } catch (err: any) {
      console.warn('⚠️ [Group Pinned Dashboard] 6-hour cycle error:', err.message);
    }
  }, SIX_HOURS_MS);

  // Gentle 15-minute health check: auto-heals guide ONLY if chat was cleared or message was deleted (never re-pins existing)
  setInterval(async () => {
    try {
      await ensureConstantBotGuidePinned();
    } catch {}
  }, 15 * 60 * 1000);

  console.log('📌 [Group Pinned Dashboard] Scheduler initialized (Operating Guide pinned once + 6h Rotating Performance Pin with old unpinned).');
}
