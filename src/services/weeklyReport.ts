import { prisma } from './db.js';
import { env } from '../config/env.js';
import { getTokensForPastDays, getActiveTrackedTokens } from './earlyTokenStore.js';

export interface DayHighlight {
  date: string;
  dayLabel: string;
  signalsCount: number;
  winsCount: number;
  flopsCount: number;
  peakMultiplier: number;
  drawdownPercent: number;
}

export interface DailyBreakdownItem extends DayHighlight {}

export interface WeeklyStats {
  weekLabel: string;
  startDateStr: string;
  endDateStr: string;
  totalSignals: number;
  winsCount: number;
  flopsCount: number;
  winRatePercent: number;
  totalWinMultiplier: number;
  totalDrawdownMultiplier: number;
  totalDrawdownPercent: number;
  netMultiplier: number;
  bestDay: DayHighlight | null;
  worstDay: DayHighlight | null;
  dailyBreakdown: DailyBreakdownItem[];
  bestToken: {
    symbol: string;
    name: string;
    mint: string;
    multiplier: number;
    entryMc: number;
    peakMc: number;
  } | null;
  worstToken: {
    symbol: string;
    name: string;
    mint: string;
    dropPct: number;
  } | null;
  multiplierBreakdown: {
    x50plus: number;
    x20to50: number;
    x10to20: number;
    x5to10: number;
    x2to5: number;
  };
  aiInsights?: string[];
}

/** Formats YYYY-MM-DD into a human-readable day label. */
export function formatWeeklyDayLabel(isoDateStr: string): string {
  try {
    const [year, month, day] = isoDateStr.split('-').map(Number);
    const d = new Date(Date.UTC(year, month - 1, day));
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${dayNames[d.getUTCDay()]}, ${monthNames[d.getUTCMonth()]} ${d.getUTCDate()}`;
  } catch {
    return isoDateStr;
  }
}

/** Returns UTC date strings for a Monday-starting week. */
export function getWeekDates(weekOffset = 0, referenceDate = new Date()): { dates: string[]; start: Date; end: Date; label: string } {
  const d = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate()));
  const day = d.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() + diffToMonday + weekOffset * 7);
  monday.setUTCHours(0, 0, 0, 0);
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  sunday.setUTCHours(23, 59, 59, 999);

  const dates = Array.from({ length: 7 }, (_, i) => {
    const curr = new Date(monday);
    curr.setUTCDate(monday.getUTCDate() + i);
    return curr.toISOString().slice(0, 10);
  });
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const startMonth = monthNames[monday.getUTCMonth()];
  const endMonth = monthNames[sunday.getUTCMonth()];
  const label = startMonth === endMonth
    ? `${startMonth} ${monday.getUTCDate()} – ${sunday.getUTCDate()}, ${sunday.getUTCFullYear()}`
    : `${startMonth} ${monday.getUTCDate()} – ${endMonth} ${sunday.getUTCDate()}, ${sunday.getUTCFullYear()}`;
  return { dates, start: monday, end: sunday, label };
}

/**
 * Summarizes observed token price movement only.
 * It does not estimate trade sizes, simulated balances, PnL, or execution returns.
 */
export async function calculateWeeklyStats(weekOffset = 0): Promise<WeeklyStats> {
  const { dates, label } = getWeekDates(weekOffset);
  const startDateStr = dates[0];
  const endDateStr = dates[dates.length - 1];
  let tokens: any[] = [];
  try {
    tokens = await prisma.earlyTrendingToken.findMany({
      where: { alertDate: { in: dates } },
      orderBy: { createdAt: 'desc' },
    });
  } catch {}
  if (!tokens || tokens.length === 0) {
    const allTokens = await getActiveTrackedTokens();
    const dateSet = new Set(dates);
    tokens = allTokens.filter((t) => dateSet.has(t.alertDate));
  }

  let winsCount = 0;
  let flopsCount = 0;
  let totalWinMultiplier = 0;
  let totalDrawdownMultiplier = 0;
  let totalDrawdownPercent = 0;
  let bestToken: WeeklyStats['bestToken'] = null;
  let bestMult = 1;
  let worstToken: WeeklyStats['worstToken'] = null;
  let worstDrop = 0;
  const breakdown = { x50plus: 0, x20to50: 0, x10to20: 0, x5to10: 0, x2to5: 0 };

  const dailyMap = new Map<string, DayHighlight>();
  for (const date of dates) {
    dailyMap.set(date, {
      date,
      dayLabel: formatWeeklyDayLabel(date),
      signalsCount: 0,
      winsCount: 0,
      flopsCount: 0,
      peakMultiplier: 0,
      drawdownPercent: 0,
    });
  }

  for (const token of tokens) {
    const multiplier = token.peakPriceUsd && token.entryPriceUsd > 0
      ? token.peakPriceUsd / token.entryPriceUsd
      : 1 + (token.lastMilestonePct || 0) / 100;
    const dropFromEntryPct = token.entryPriceUsd > 0
      ? ((token.lastAlertedPriceUsd - token.entryPriceUsd) / token.entryPriceUsd) * 100
      : 0;
    const dropFromPeakPct = token.peakPriceUsd > 0
      ? ((token.lastAlertedPriceUsd - token.peakPriceUsd) / token.peakPriceUsd) * 100
      : dropFromEntryPct;
    const isWin = multiplier >= 1.5;
    const isFlop = dropFromEntryPct <= -20 ||
      (dropFromPeakPct <= -45 && dropFromEntryPct <= 10) ||
      (token.lastDipMilestonePct === -50 && dropFromEntryPct <= -30);

    const date = token.alertDate;
    if (!dailyMap.has(date)) {
      dailyMap.set(date, {
        date,
        dayLabel: formatWeeklyDayLabel(date),
        signalsCount: 0,
        winsCount: 0,
        flopsCount: 0,
        peakMultiplier: 0,
        drawdownPercent: 0,
      });
    }
    const daily = dailyMap.get(date)!;
    daily.signalsCount++;
    daily.peakMultiplier = Math.max(daily.peakMultiplier, multiplier);

    if (isWin) {
      winsCount++;
      daily.winsCount++;
      totalWinMultiplier += multiplier;
      if (multiplier >= 50) breakdown.x50plus++;
      else if (multiplier >= 20) breakdown.x20to50++;
      else if (multiplier >= 10) breakdown.x10to20++;
      else if (multiplier >= 5) breakdown.x5to10++;
      else if (multiplier >= 2) breakdown.x2to5++;

      if (multiplier > bestMult) {
        bestMult = multiplier;
        bestToken = {
          symbol: token.tokenSymbol,
          name: token.tokenName,
          mint: token.tokenMint,
          multiplier: Number(multiplier.toFixed(1)),
          entryMc: Math.round(token.entryMarketCap),
          peakMc: Math.round(token.entryMarketCap * multiplier),
        };
      }
    }

    if (isFlop) {
      flopsCount++;
      daily.flopsCount++;
      const absDrop = Math.abs(dropFromEntryPct);
      daily.drawdownPercent += absDrop;
      totalDrawdownPercent += absDrop;
      totalDrawdownMultiplier += absDrop / 100;
      if (dropFromEntryPct < worstDrop) {
        worstDrop = dropFromEntryPct;
        worstToken = {
          symbol: token.tokenSymbol,
          name: token.tokenName,
          mint: token.tokenMint,
          dropPct: Number(dropFromEntryPct.toFixed(1)),
        };
      }
    }
  }

  const dailyBreakdown = Array.from(dailyMap.values()).map((day) => ({
    ...day,
    peakMultiplier: Number(day.peakMultiplier.toFixed(1)),
    drawdownPercent: Number(day.drawdownPercent.toFixed(1)),
  }));
  const bestDay = dailyBreakdown
    .filter((day) => day.winsCount > 0)
    .sort((a, b) => b.winsCount - a.winsCount || b.peakMultiplier - a.peakMultiplier)[0] || null;
  const worstDay = dailyBreakdown
    .filter((day) => day.flopsCount > 0)
    .sort((a, b) => b.flopsCount - a.flopsCount || b.drawdownPercent - a.drawdownPercent)[0] || null;
  const winRatePercent = tokens.length > 0 ? Math.round((winsCount / tokens.length) * 100) : 0;
  const roundedWinMultiplier = Number(totalWinMultiplier.toFixed(1));
  const roundedDrawdownMultiplier = Number(totalDrawdownMultiplier.toFixed(1));
  const netMultiplier = Number((roundedWinMultiplier - roundedDrawdownMultiplier).toFixed(1));

  let aiInsights: string[] = [];
  try {
    const { analyzeWeeklyCorrelations } = await import('./aiIntelligence.js');
    aiInsights = await analyzeWeeklyCorrelations(tokens, label);
  } catch (error: any) {
    console.warn(`[Weekly AI Correlation Note]: ${error.message}`);
  }

  return {
    weekLabel: label,
    startDateStr,
    endDateStr,
    totalSignals: tokens.length,
    winsCount,
    flopsCount,
    winRatePercent,
    totalWinMultiplier: roundedWinMultiplier,
    totalDrawdownMultiplier: roundedDrawdownMultiplier,
    totalDrawdownPercent: Math.round(totalDrawdownPercent),
    netMultiplier,
    bestDay,
    worstDay,
    dailyBreakdown,
    bestToken,
    worstToken,
    multiplierBreakdown: breakdown,
    aiInsights,
  };
}

/** Formats weekly observed token-price movement as a monitoring report, not trade PnL. */
export function renderWeeklyReportText(stats: WeeklyStats): string {
  const botUsername = env.TELEGRAM_BOT_USERNAME || 'MySolanaSBot';
  const headerLink = `https://t.me/${botUsername}`;
  if (!stats || stats.totalSignals === 0) {
    return `🗓️ <a href="${headerLink}"><b>WEEKLY TOKEN MONITORING REPORT</b></a> 📊\n📅 <b>Period:</b> <code>${stats?.weekLabel || 'Current Week'}</code>\n\n⚠️ <b>No report found.</b>\n<i>No token alerts or price-tracking records were found for this week.</i>`;
  }

  const sign = stats.netMultiplier >= 0 ? '+' : '';
  let report = `🗓️ <a href="${headerLink}"><b>WEEKLY TOKEN MONITORING REPORT</b></a> 📊\n`;
  report += `📅 <b>Period:</b> <code>${stats.weekLabel}</code>\n`;
  report += `📡 <b>Tokens Tracked:</b> <code>${stats.totalSignals}</code>\n`;
  report += `🎯 <b>Price Trend Classification:</b> <code>${stats.winRatePercent}%</code> (${stats.winsCount} upward runners / ${stats.flopsCount} drawdown alerts)\n\n`;
  report += `━━━━━━━━━━━━━━━━━━━━━\n📈 <b>OBSERVED PRICE UPSIDE:</b>\n`;
  report += `🚀 <b>Combined Peak Multipliers:</b> <code>+${stats.totalWinMultiplier}X</code> across tracked upward runners\n`;
  report += `🏆 <b>Multiplier Counts:</b> 50X+ ${stats.multiplierBreakdown.x50plus} | 20X–50X ${stats.multiplierBreakdown.x20to50} | 10X–20X ${stats.multiplierBreakdown.x10to20} | 5X–10X ${stats.multiplierBreakdown.x5to10} | 2X–5X ${stats.multiplierBreakdown.x2to5}\n\n`;
  report += `━━━━━━━━━━━━━━━━━━━━━\n📉 <b>OBSERVED DRAWDOWNS:</b>\n`;
  report += `• <b>Aggregate drawdown indicator:</b> <code>${stats.totalDrawdownMultiplier}X</code>\n`;
  report += `• <b>Sum of observed declines:</b> <code>${stats.totalDrawdownPercent}%</code> across flagged tokens\n\n`;
  report += `━━━━━━━━━━━━━━━━━━━━━\n📊 <b>WEEKLY MONITORING SCORE:</b>\n`;
  report += `• <b>Price-movement index:</b> <code>${sign}${stats.netMultiplier}X</code> (peak-multiple sum minus drawdown indicator; not a portfolio return)\n\n`;
  report += `📆 <b>Day-by-Day Monitoring:</b>\n`;
  for (const day of stats.dailyBreakdown.filter((d) => d.signalsCount > 0)) {
    report += `• <b>${day.dayLabel}:</b> ${day.signalsCount} tracked | ${day.winsCount} upward runners | ${day.flopsCount} drawdown alerts | peak ${day.peakMultiplier}X\n`;
  }
  report += `\n`;
  if (stats.bestDay) report += `🌟 <b>Most Upward Runners:</b> ${stats.bestDay.dayLabel} (${stats.bestDay.winsCount} runner(s), peak ${stats.bestDay.peakMultiplier}X)\n\n`;
  if (stats.worstDay) report += `🩸 <b>Most Drawdown Alerts:</b> ${stats.worstDay.dayLabel} (${stats.worstDay.flopsCount} flagged, decline sum ${stats.worstDay.drawdownPercent}%)\n\n`;
  if (stats.bestToken) {
    const dex = `https://dexscreener.com/solana/${stats.bestToken.mint}`;
    report += `🥇 <b>Highest Tracked Peak:</b> <a href="${dex}"><b>$${stats.bestToken.symbol}</b></a> • <code>${stats.bestToken.multiplier}X</code> peak multiple\n\n`;
  }
  if (stats.worstToken) {
    const dex = `https://dexscreener.com/solana/${stats.worstToken.mint}`;
    report += `💀 <b>Largest Tracked Decline:</b> <a href="${dex}"><b>$${stats.worstToken.symbol}</b></a> • <code>${stats.worstToken.dropPct}%</code> from entry\n\n`;
  }
  if (stats.aiInsights?.length) {
    report += `━━━━━━━━━━━━━━━━━━━━━\n🧠 <b>AI MONITORING INSIGHTS:</b>\n`;
    for (const insight of stats.aiInsights) report += `• ${insight}\n`;
    report += `\n`;
  }
  report += `🛡️ <i>Price history and risk signals only. No paper trades, simulated balances, or financial PnL are calculated.</i>`;
  return report.trim();
}
